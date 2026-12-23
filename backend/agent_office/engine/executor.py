"""업무 하나를 진행한다. 앞 단계가 끝나는 대로 다음 단계를 시작하고, 진행 상태는 단계마다 DB 에 남긴다."""
import asyncio
import logging

from ..db.repos.approvals import ApprovalRepo
from ..db.repos.runs import RunRepo
from ..db.repos.settings import SettingsRepo
from ..domain.plan import overlap, startable
from .reporter import SUPERVISOR, Reporter
from .step import StepResult, StepRunner
from .workspace import Workspaces

log = logging.getLogger(__name__)
PAUSED = "서버가 꺼져 멈췄습니다. '이어서 실행'을 누르면 멈춘 단계부터 다시 합니다"
HALTED = "전체 멈춤으로 멈췄습니다. 멈춤을 푼 뒤 '이어서 하기'를 누르면 멈춘 단계부터 다시 합니다"


class RunExecutor:
    def __init__(self, task_id: str, runs: RunRepo, approvals: ApprovalRepo, settings: SettingsRepo, steps: StepRunner,
                 reporter: Reporter, workspaces: Workspaces):
        self.task_id, self.runs, self.approvals, self.settings = task_id, runs, approvals, settings
        self.steps, self.reporter, self.workspaces = steps, reporter, workspaces
        self.stop_reason = ""          # cancelled(사용자가 멈춤) | paused(서버가 꺼짐) | halted(전체 멈춤)
        self.task: asyncio.Task | None = None

    def start(self) -> asyncio.Task:
        self.task = asyncio.create_task(self._drive(), name=f"run-{self.task_id}")
        return self.task

    async def stop(self, reason: str) -> None:
        if not self.stop_reason:
            self.stop_reason = reason
            self.task.cancel()
        await asyncio.gather(self.task, return_exceptions=True)

    async def _drive(self) -> None:
        try:
            error = await self._run_steps()
            status = "failed" if error else "done"
        except asyncio.CancelledError:
            status = {"halted": "paused"}.get(self.stop_reason, self.stop_reason or "paused")
            error = {"cancelled": "사용자가 멈췄습니다", "halted": HALTED}.get(self.stop_reason, PAUSED)
        except Exception as e:
            log.exception("업무 %s 진행 오류", self.task_id)
            status, error = "failed", f"{type(e).__name__}: {e}"
        await self._finish(status, error)

    async def _finish(self, status: str, error: str) -> None:
        if status == "paused":
            interrupted = await self.runs.close_steps(self.task_id, ("running",), "interrupted")
            await self.runs.close_steps(self.task_id, ("queued", "waiting_approval"), "pending")
            await self.approvals.expire(self.task_id, ("tool",))
            if not interrupted and self.stop_reason != "halted":   # 결재나 차례만 기다리던 업무: 진행 중으로 남겨 두면 다시 켰을 때 그대로 이어진다
                return
        else:
            await self.runs.close_steps(self.task_id, ("running",), "cancelled")
            await self.runs.close_steps(self.task_id, ("pending", "queued", "waiting_approval"), "skipped")
            await self.approvals.expire(self.task_id)
        await self.runs.set_status(self.task_id, status, error)
        await self.reporter.emit(self.task_id, SUPERVISOR, "done", {"status": status, "error": error[:500]})

    async def _run_steps(self) -> str:
        """단계들을 돌리고 실패 사유를 모아 돌려준다(없으면 빈 문자열). 한 단계가 실패하면 새 단계는 시작하지 않는다."""
        run = await self.runs.get(self.task_id)
        steps = await self.runs.steps(self.task_id)
        workspace = self.workspaces.open(self.task_id)
        done = {s["id"]: s for s in steps if s["status"] == "done"}
        declared = [t for s in steps for t in s["touches"]]
        errors: list[str] = []
        active: dict[asyncio.Task, dict] = {}
        try:
            while True:
                if not errors:
                    limit = (await self.settings.policy())["max_parallel"]
                    for step in startable(steps, set(done), {s["id"] for s in active.values()}, limit):
                        upstream = [done[a] for a in step["after"]]
                        active[asyncio.create_task(self._one(run, step, workspace, upstream, declared))] = step
                if not active:
                    return "; ".join(errors)
                finished, _ = await asyncio.wait(active, return_when=asyncio.FIRST_COMPLETED)
                for task in finished:
                    step, result = active.pop(task), task.result()
                    if result.ok:
                        done[step["id"]] = {**step, "result": result.text}
                    else:
                        errors.append(f"{step['agent']}: {result.error}")
        finally:
            for task in active:
                task.cancel()
            await asyncio.gather(*active, return_exceptions=True)

    async def _one(self, run, step, workspace, upstream, declared) -> StepResult:
        """단계를 실행하고, 계획에 없던 파일이 바뀌었으면 알린다."""
        before = Workspaces.snapshot(workspace)
        result = await self.steps.run(run, step, workspace, upstream)
        changed = [p for p, stamp in Workspaces.snapshot(workspace).items() if before.get(p) != stamp]
        outside = [p for p in changed if not any(overlap(p, t) for t in declared)]
        if step["touches"] and outside:
            await self.reporter.emit(self.task_id, step["agent"], "warning",
                                     {"text": f"계획에 없던 파일이 바뀌었습니다: {', '.join(outside[:8])}"}, step["id"])
        return result
