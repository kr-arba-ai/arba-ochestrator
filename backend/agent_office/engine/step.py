"""단계 하나를 끝까지 책임진다: 결재 → 자리(담당) 확보 → 실행 → 통과 확인 → 필요하면 다시."""
import asyncio
import re
import time
from contextlib import nullcontext
from dataclasses import dataclass
from pathlib import Path

from .budget import monthly_block
from ..db.repos.calls import CallRepo
from ..db.repos.runs import RunRepo
from ..db.repos.settings import SettingsRepo
from ..db.repos.workers import WorkerRepo
from ..domain.plan import missing_outputs
from ..domain.policy import Policy
from ..guard.filter import Guard
from ..knowledge.library import Library
from ..providers.base import Job, Outcome
from ..providers.process import run_text
from ..providers.registry import Registry
from .approvals import ApprovalDesk
from .knowledge_door import KnowledgeDoor
from .prompt import build_prompt
from .reporter import SUPERVISOR, Reporter
from .workspace import Workspaces

HOLD_AFTER = 5   # 연달아 이만큼 실패하면 구성원을 멈춘다(관리 화면에서 바꿀 수 있다)


@dataclass
class StepResult:
    ok: bool
    text: str = ""
    error: str = ""


@dataclass
class StepRunner:
    runs: RunRepo
    workers: WorkerRepo
    calls: CallRepo
    settings: SettingsRepo
    registry: Registry
    library: Library
    guard: Guard
    desk: ApprovalDesk
    reporter: Reporter
    door: KnowledgeDoor

    def __post_init__(self):
        self.seats: dict[str, asyncio.Lock] = {}   # 한 사람은 한 번에 한 가지 일만 한다(업무가 달라도)

    async def run(self, run: dict, step: dict, workspace: Path, upstream: list[dict]) -> StepResult:
        """실패는 예외가 아니라 StepResult 로 돌려준다."""
        try:
            result = await self._attempt_all(run, step, workspace, upstream)
        except Exception as e:
            result = StepResult(False, error=f"{type(e).__name__}: {e}")
        result.error = await self.guard.clean(result.error)
        await self.runs.update_step(run["id"], step["id"], "done" if result.ok else "failed", result=result.text or None, error=result.error)
        state = {"state": "idle"} if result.ok else {"state": "error", "message": result.error[:500]}
        await self.reporter.emit(run["id"], step["agent"], "status", state, step["id"])
        await self.reporter.emit(run["id"], step["agent"], "step", {"state": "done" if result.ok else "failed", "error": result.error[:500]}, step["id"])
        return result

    async def _attempt_all(self, run, step, workspace, upstream) -> StepResult:
        task_id, agent = run["id"], step["agent"]
        policy = await self.settings.policy()
        if step["approval"] or agent in policy["approve_steps"]:
            await self.runs.update_step(task_id, step["id"], "waiting_approval")
            if not await self.desk.ask_step(run, step):
                return StepResult(False, error="결재에서 반려됐습니다")
        seat = self.seats.setdefault(agent, asyncio.Lock())
        if seat.locked():
            await self.runs.update_step(task_id, step["id"], "queued")
            await self.reporter.emit(task_id, agent, "queued", {}, step["id"])
        async with seat:
            feedback, last = "", StepResult(False)
            for attempt in range(1, min(step["max_retries"], policy["max_step_retries"]) + 2):
                worker = await self.workers.get(agent)
                if not worker or not worker["enabled"]:
                    return StepResult(False, error=f"담당 '{agent}' 이(가) {'꺼져 있습니다' if worker else '없습니다'}")
                if worker["hold_reason"]:
                    return StepResult(False, error=f"'{worker['name']}' 이(가) 자동으로 멈춰 있습니다. {worker['hold_reason']}")
                if reason := await self._over_budget(task_id, policy, worker):
                    return StepResult(False, error=reason)
                await self.runs.update_step(task_id, step["id"], "running", attempt=attempt)
                await self.reporter.emit(task_id, SUPERVISOR, "handoff", {"to": agent, "instruction": step["instruction"], "attempt": attempt}, step["id"])
                await self.reporter.emit(task_id, agent, "status", {"state": "working"}, step["id"])
                outcome = await self._call(run, step, worker, workspace, policy, upstream, feedback)
                text = await self.guard.clean(outcome.text)
                if not outcome.ok:
                    Workspaces.note(workspace, agent, f"(실패) {await self.guard.clean(outcome.error)}")
                    return StepResult(False, text, outcome.error)
                Workspaces.note(workspace, agent, text)
                problem = await self._verify(step, workspace)
                if step["verify"] or problem:
                    await self.reporter.emit(task_id, agent, "verify", {"passed": not problem, "attempt": attempt, "output": problem[-600:]}, step["id"])
                if not problem:
                    return StepResult(True, text)
                last = StepResult(False, text, f"통과 확인에 실패했습니다({attempt}번 시도): {problem[-300:]}")
                feedback = f"{attempt}번째 시도가 자동 확인을 통과하지 못했다. 원인을 찾아 파일을 실제로 고쳐라.\n{problem}"
            return last

    async def _over_budget(self, task_id: str, policy: Policy, worker: dict) -> str:
        limit = policy["max_cost_usd_per_task"]
        if limit and (cost := await self.calls.task_cost(task_id)) >= limit:
            return f"이 업무의 비용 상한에 닿았습니다(${cost:.2f} / ${limit:.2f})"
        return await monthly_block(self.calls, self.settings, worker)

    async def _call(self, run, step, worker, workspace, policy, upstream, feedback) -> Outcome:
        task_id, agent = run["id"], step["agent"]
        provider, external = self.registry.build(worker), self.registry.is_external(worker["kind"])
        prompt = build_prompt(run["goal"], step, worker, upstream, await self._knowledge(run, step), feedback)
        record = {"task_id": task_id, "worker_id": agent, "kind": worker["kind"], "model": self.registry.config(worker).get("model") or ""}
        mask_pii, mask_secrets = policy["guard_pii"] == "mask", policy["guard_secrets"] != "off"

        async def filter_out(text: str) -> str:
            return (await self.guard.check(text, mask_pii, mask_secrets)).text if policy["guard_enabled"] else text

        if external and policy["guard_enabled"]:
            checked = await self.guard.check(prompt, mask_pii, mask_secrets)
            if checked.found:
                await self.reporter.emit(task_id, agent, "guard", {"masked": dict(checked.found)}, step["id"])
            if checked.has_secret and policy["guard_secrets"] == "block":
                reason = "지시문에 비밀값이 들어 있어 외부로 보내지 않았습니다"
                await self._record(record, prompt, Outcome(False, error=reason), 0)
                return Outcome(False, error=reason)
            prompt = checked.text

        async def ask(tool: str, args: dict) -> bool:
            # 통과 확인 명령은 계획에서 사람이 이미 봤고, 단계가 끝나면 어차피 그대로 실행된다
            if tool == "run_command" and step["verify"] and args.get("argv") == step["verify"]["argv"]:
                return True
            return await self.desk.ask_tool(run, step, tool, args, policy["approval_timeout_sec"])

        is_cli = worker["kind"].endswith("_cli")
        job = Job(task_id=task_id, workspace=workspace, prompt=prompt, policy=policy, readonly=step["readonly"],
                  emit=lambda kind, data: self.reporter.emit(task_id, agent, kind, data, step["id"]),
                  ask=ask,
                  search=self.library.search, filter_out=filter_out,
                  mcp_servers=[] if is_cli else await self.settings.shared("mcp_servers", []),
                  session_id=await self.settings.cli_session(task_id, agent) if is_cli else None)
        started = time.monotonic()
        with self.door.opened(job) if is_cli else nullcontext():
            outcome = await provider.run(job)
        if outcome.session_id:
            await self.settings.save_cli_session(task_id, agent, outcome.session_id)
        await self._record(record, prompt, outcome, int((time.monotonic() - started) * 1000))
        if not outcome.ok:
            await self._hold_if_failing(task_id, step, worker)
        return outcome

    async def _hold_if_failing(self, task_id: str, step: dict, worker: dict) -> None:
        """연달아 실패하면 비용이 새지 않게 멈추고, 사람이 확인한 뒤 풀게 한다."""
        times = (await self.settings.own("safety", {})).get("hold_after", HOLD_AFTER)
        if times and await self.calls.keeps_failing(worker["id"], times, worker["released_at"]):
            reason = f"한 시간 안에 {times}번 연달아 실패해 멈췄습니다. 원인을 확인한 뒤 풀어 주세요"
            await self.workers.hold(worker["id"], reason)
            await self.reporter.emit(task_id, worker["id"], "warning", {"text": reason}, step["id"])

    async def _record(self, record: dict, prompt: str, outcome: Outcome, duration_ms: int) -> None:
        await self.calls.add({**record, "prompt": await self.guard.clean(prompt), "answer": await self.guard.clean(outcome.text),
                              "tokens_in": outcome.tokens_in, "tokens_out": outcome.tokens_out, "cost_usd": outcome.cost_usd,
                              "duration_ms": duration_ms, "ok": outcome.ok, "error": await self.guard.clean(outcome.error)})

    async def _knowledge(self, run, step) -> list[dict]:
        """목표와 지시문으로 찾은 관련 자료 조각. 관련이 뚜렷한 것만 붙인다."""
        options = await self.settings.shared("rag", {})
        if not options.get("inject", True):
            return []
        hits = await self.library.search(f"{run['goal']} {step['instruction']}", options.get("k", 4), relevant_only=True)
        if hits:
            await self.reporter.emit(run["id"], step["agent"], "rag", {"hits": [f"{h['source']}:{h['path']}" for h in hits]}, step["id"])
        return hits

    async def _verify(self, step, workspace) -> str:
        """문제가 있으면 설명을, 없으면 빈 문자열을 돌려준다."""
        existing = {f["path"] for f in Workspaces.files(workspace)}
        if missing := missing_outputs(step, existing):
            return f"만들기로 한 파일이 없습니다: {', '.join(missing)}"
        check = step["verify"]
        if not check:
            return ""
        command = " ".join(check["argv"])
        try:
            code, out = await run_text(check["argv"], workspace, check["timeout"])
        except TimeoutError:
            return f"`{command}` 이(가) {check['timeout']}초 안에 끝나지 않았습니다"
        if code != 0:
            return f"`{command}` 종료 코드 {code}\n{out[-1500:]}"
        if check["regex"] and not re.search(check["regex"], out, re.S):
            return f"`{command}` 출력에 기대한 내용(정규식 {check['regex']})이 없습니다\n{out[-1500:]}"
        return ""
