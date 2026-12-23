"""업무 시작·중지·재개. API 는 이 클래스만 부른다."""
import asyncio
import json
import uuid
from collections.abc import Coroutine
from datetime import datetime

from ..db.repos.approvals import ApprovalRepo
from ..db.repos.runs import RunRepo
from ..db.repos.settings import SettingsRepo
from ..db.repos.workers import WorkerRepo
from ..domain.plan import PlanError, normalize
from ..guard.filter import Guard
from ..knowledge.library import Library
from .approvals import ApprovalDesk
from .errors import Conflict, NotFound
from .executor import PAUSED, RunExecutor
from .reporter import SUPERVISOR, Reporter
from .step import StepRunner
from .workspace import Workspaces

RESUMABLE = ("paused", "failed", "cancelled")


class RunService:
    def __init__(self, runs: RunRepo, workers: WorkerRepo, approvals: ApprovalRepo, settings: SettingsRepo, steps: StepRunner,
                 desk: ApprovalDesk, reporter: Reporter, guard: Guard, library: Library, workspaces: Workspaces):
        self.runs, self.workers, self.approvals, self.settings, self.steps = runs, workers, approvals, settings, steps
        self.reporter, self.guard, self.library, self.workspaces = reporter, guard, library, workspaces
        self.executors: dict[str, RunExecutor] = {}
        self.planning: set[asyncio.Task] = set()   # 지금 세우고 있는 계획. 전체 멈춤이 함께 멈춘다
        self.halted: dict | None = None   # 전체 멈춤 {by, reason, at}. 풀 때까지 새 일을 시작하지 않는다
        desk.on_change = self._sync_status

    async def start(self, goal: str, steps: list[dict], actor: dict, continue_from: str | None = None) -> str:
        self._refuse_when_halted()
        goal, masked = goal.strip(), (await self.guard.check(f"{goal}\n{json.dumps(steps, ensure_ascii=False)}")).found
        goal = await self.guard.clean(goal)
        if not goal:
            raise PlanError("목표를 적어 주세요")
        plan = await self.check(await self.guard.clean_value(steps))
        if continue_from:
            previous = await self.runs.get(continue_from)
            if not previous:
                raise NotFound("이어서 할 업무가 없습니다")
            if previous["status"] in ("running", "waiting_approval"):
                raise Conflict("그 업무가 아직 진행 중입니다. 끝난 뒤에 이어서 지시하세요")
        task_id = uuid.uuid4().hex[:12]
        workspace = await asyncio.to_thread(self.workspaces.create, task_id, goal, continue_from)
        docs = await self.library.copy_references(workspace, goal)
        await self.runs.create(task_id, goal, plan, actor["login"], continue_from)
        await self.reporter.emit(task_id, SUPERVISOR, "run", {"status": "started", "goal": goal[:200], "agents": sorted({s["agent"] for s in plan})})
        if masked:
            await self.reporter.emit(task_id, SUPERVISOR, "guard", {"masked": dict(masked)})
        if docs:
            await self.reporter.emit(task_id, SUPERVISOR, "rag", {"text": f"참고 자료 {len(docs)}건을 작업 폴더에 넣음: {', '.join(d['title'] for d in docs)}"})
        await self._launch(task_id)
        return task_id

    async def check(self, steps: list[dict]) -> list[dict]:
        """시작할 수 있는 계획인지 보고, 빠진 값을 채워 돌려준다."""
        plan = normalize(steps)
        await self._check_plan(plan)
        return plan

    async def plan(self, proposal: Coroutine) -> dict:
        """계획을 세우는 동안 전체 멈춤이 눌리면 그 자리에서 그만둔다."""
        task = asyncio.create_task(proposal)
        self.planning.add(task)
        try:
            return await task
        except asyncio.CancelledError:
            if self.halted:
                raise Conflict("전체 멈춤으로 계획 세우기를 멈췄습니다") from None
            task.cancel()
            raise
        finally:
            self.planning.discard(task)

    def _refuse_when_halted(self) -> None:
        if self.halted:
            raise Conflict("전체 멈춤 상태라 새 일을 시작할 수 없습니다. 관리자가 멈춤을 풀어야 합니다")

    async def halt(self, by: str, reason: str) -> int:
        """새 일을 막은 다음, 돌고 있는 업무를 모두 멈춘다. 멈춘 업무 수를 돌려준다."""
        self.halted = {"by": by, "reason": reason, "at": datetime.now().astimezone().isoformat()}
        await self.settings.set_own("halt", self.halted)
        for task in self.planning:
            task.cancel()
        running = list(self.executors.values())
        await asyncio.gather(*(e.stop("halted") for e in running))
        return len(running)

    async def release(self) -> None:
        """새 일을 다시 받는다. 멈춘 업무는 사람이 하나씩 이어서 하게 둔다."""
        self.halted = None
        await self.settings.set_own("halt", {})

    async def _check_plan(self, plan: list[dict]) -> None:
        limit = (await self.settings.policy())["max_workflow_steps"]
        if len(plan) > limit:
            raise PlanError(f"단계가 너무 많습니다({len(plan)}개, 상한 {limit}개)")
        workers = {w["id"]: w for w in await self.workers.list()}
        for step in plan:
            if step["agent"] not in workers:
                raise PlanError(f"단계 {step['id']} 의 담당 '{step['agent']}' 이(가) 없습니다")
            if not workers[step["agent"]]["enabled"]:
                raise PlanError(f"'{workers[step['agent']]['name']}' 은(는) 꺼져 있어 일을 맡을 수 없습니다")
            if reason := workers[step["agent"]]["hold_reason"]:
                raise PlanError(f"'{workers[step['agent']]['name']}' 은(는) 자동으로 멈춰 있습니다. {reason}")

    async def cancel(self, task_id: str) -> None:
        if executor := self.executors.get(task_id):
            await executor.stop("cancelled")
            return
        run = await self._managed(task_id)
        raise Conflict(f"진행 중인 업무가 아닙니다(상태: {run['status']})")

    async def resume(self, task_id: str) -> None:
        """끝난 단계는 그대로 두고, 멈추거나 실패한 단계부터 다시 한다."""
        self._refuse_when_halted()
        run = await self._managed(task_id)
        if task_id in self.executors or run["status"] not in RESUMABLE:
            raise Conflict("이어서 실행할 수 있는 상태가 아닙니다")
        self.workspaces.open(task_id)
        await self.runs.close_steps(task_id, ("interrupted", "failed", "cancelled", "skipped"), "pending")
        await self.runs.set_status(task_id, "running")
        await self.reporter.emit(task_id, SUPERVISOR, "run", {"status": "resumed", "goal": run["goal"][:200], "agents": run["agents"]})
        await self._launch(task_id)

    async def recover(self) -> None:
        """서버를 다시 켰을 때: 결재만 기다리던 업무는 그대로 잇고, 실행 중이던 업무는 멈춘 채 사람의 확인을 기다린다.
        (모르는 사이에 구독 한도나 비용을 쓰지 않게 자동으로 다시 돌리지 않는다.)"""
        self.halted = await self.settings.own("halt") or None
        for task_id in await self.runs.unfinished():
            await self.approvals.expire(task_id, ("tool",))
            interrupted = await self.runs.close_steps(task_id, ("running",), "interrupted")
            await self.runs.close_steps(task_id, ("queued", "waiting_approval"), "pending")
            if interrupted:
                await self.runs.set_status(task_id, "paused", PAUSED)
                await self.reporter.emit(task_id, SUPERVISOR, "done", {"status": "paused", "error": PAUSED})
            else:
                await self._launch(task_id)

    async def shutdown(self) -> None:
        """실행 중인 단계만 멈춤으로 남긴다. 결재만 기다리던 업무는 다음에 켰을 때 그대로 이어진다."""
        await asyncio.gather(*(e.stop("paused") for e in list(self.executors.values())))

    async def _managed(self, task_id: str) -> dict:
        run = await self.runs.get(task_id)
        if not run:
            raise NotFound("없는 업무입니다")
        if not run["managed"]:
            raise Conflict("이전 버전에서 만든 업무라 여기서 조작할 수 없습니다. '이어서 지시'로 새 업무를 만드세요")
        return run

    async def _launch(self, task_id: str) -> None:
        if task_id in self.executors:
            raise Conflict("이미 진행 중입니다")
        executor = RunExecutor(task_id, self.runs, self.approvals, self.settings, self.steps, self.reporter, self.workspaces)
        self.executors[task_id] = executor
        executor.start().add_done_callback(lambda _: self.executors.pop(task_id, None))
        if self.halted:   # 시작하는 사이에 전체 멈춤이 눌렸다
            await asyncio.sleep(0)   # 진행이 한 번은 시작돼야 멈춤 처리까지 마친다
            await executor.stop("halted")

    async def _sync_status(self, task_id: str) -> None:
        """결재를 기다리는 동안 업무 상태를 '결재 대기'로 보여 준다."""
        executor = self.executors.get(task_id)
        if executor and not executor.stop_reason:
            pending = await self.approvals.list("pending", task_id)
            await self.runs.set_status(task_id, "waiting_approval" if pending else "running")
