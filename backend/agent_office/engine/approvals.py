"""결재대. 요청은 DB 에 남고, 기다리는 쪽은 Future 로 답을 받는다.
서버가 꺼져도 단계 시작 결재는 그대로 남아 다시 켰을 때 이어진다. 도구 결재는 실행이 끊겼으므로 만료된다."""
import asyncio
import uuid
from collections.abc import Awaitable, Callable

from ..db.repos.approvals import ApprovalRepo
from ..db.repos.settings import SettingsRepo
from ..domain.repeat import repeat_scope
from .errors import Conflict, NotFound
from .reporter import Reporter


class ApprovalDesk:
    def __init__(self, repo: ApprovalRepo, settings: SettingsRepo, reporter: Reporter):
        self.repo, self.settings, self.reporter = repo, settings, reporter
        self.waiting: dict[str, asyncio.Future] = {}
        self.asked: dict[str, tuple] = {}       # 대기 중인 도구 결재가 무엇을 하려는 것인지
        self.remembered: set[tuple] = set()     # "이 업무에서는 계속 허용"을 누른 것. 서버를 껐다 켜면 다시 묻는다
        self.on_change: Callable[[str], Awaitable[None]] | None = None   # 결재 대기가 생기거나 풀릴 때 업무 상태를 맞춘다

    async def ask_step(self, run: dict, step: dict) -> bool:
        """단계를 시작해도 되는지. 이미 승인된 적이 있으면 다시 묻지 않는다."""
        found = await self.repo.latest_for_step(run["id"], step["id"])
        if found and found["status"] == "approved":
            return True
        approval_id = found["id"] if found else await self._request(run, step, "step", "단계 시작", step["instruction"] or run["goal"])
        return await self._wait(run, step, approval_id, timeout=None)

    async def ask_tool(self, run: dict, step: dict, tool: str, args: dict, timeout: int) -> bool:
        same = (run["id"], step["agent"], tool, repeat_scope(tool, _readable(args)))
        if same in self.remembered:
            return True
        approval_id = await self._request(run, step, "tool", tool, _readable(args), same)
        try:
            return await self._wait(run, step, approval_id, timeout)
        finally:
            self.asked.pop(approval_id, None)

    async def _request(self, run, step, kind, title, detail, same: tuple | None = None) -> str:
        approval_id = uuid.uuid4().hex[:12]
        if same:
            self.asked[approval_id] = same   # DB 에 보이는 순간 결정될 수 있어 먼저 적어 둔다
        detail = (await self.reporter.guard.clean(detail))[:4000]
        await self.repo.create({"id": approval_id, "task_id": run["id"], "step_id": step["id"], "worker_id": step["agent"],
                                "kind": kind, "title": title, "detail": detail, "requested_by": run["requested_by"] or ""})
        shown = {"tool": title, "args": detail[:500]} if kind == "tool" else {"instruction": detail[:500]}
        await self.reporter.emit(run["id"], step["agent"], "approval", {"approval_id": approval_id, "kind": kind, **shown}, step["id"])
        return approval_id

    async def _wait(self, run, step, approval_id: str, timeout: int | None) -> bool:
        future = self.waiting[approval_id] = asyncio.get_running_loop().create_future()
        try:
            await self._changed(run["id"])
            current = await self.repo.get(approval_id)   # 기다릴 준비를 하는 사이에 결정됐을 수 있다
            if current["status"] != "pending":
                return current["status"] == "approved"
            return await asyncio.wait_for(future, timeout)
        except asyncio.TimeoutError:
            if await self.repo.decide(approval_id, "expired", "시스템", "시간 초과"):
                await self.reporter.emit(run["id"], step["agent"], "approval_result", {"approval_id": approval_id, "approved": False, "expired": True}, step["id"])
                return False
            return (await self.repo.get(approval_id))["status"] == "approved"
        finally:
            self.waiting.pop(approval_id, None)
            await self._changed(run["id"])

    async def decide(self, approval_id: str, approved: bool, actor: dict, comment: str = "", remember: bool = False) -> dict:
        """remember: 같은 구성원이 이 업무에서 같은 일(repeat_scope)을 다시 할 때 묻지 않는다."""
        found = await self.repo.get(approval_id)
        if not found:
            raise NotFound("없는 결재 요청입니다")
        rules = await self.settings.own("approval_rules", {})
        if approved and rules.get("forbid_self") and found["requested_by"] == actor["login"]:
            raise Conflict("본인이 시작한 업무는 다른 사람이 승인해야 합니다(결재 규칙)")
        row = await self.repo.decide(approval_id, "approved" if approved else "rejected", actor["login"], comment)
        if not row:
            raise Conflict("이미 처리된 결재입니다")
        await self.reporter.emit(row["task_id"], row["worker_id"], "approval_result",
                                 {"approval_id": approval_id, "approved": approved, "by": actor["name"], "comment": comment}, row["step_id"])
        if approved and remember and approval_id in self.asked:
            self.remembered.add(self.asked[approval_id])
        future = self.waiting.get(approval_id)
        if future and not future.done():
            future.set_result(approved)
        return row

    async def _changed(self, task_id: str) -> None:
        if self.on_change:
            await self.on_change(task_id)


def _readable(args: dict) -> str:
    """결재자가 읽기 쉬운 모양. 명령은 한 줄로, 나머지는 '이름: 값' 으로."""
    if isinstance(args.get("argv"), list):
        return " ".join(f'"{a}"' if " " in str(a) else str(a) for a in args["argv"])
    return "\n".join(f"{k}: {v}" for k, v in args.items())
