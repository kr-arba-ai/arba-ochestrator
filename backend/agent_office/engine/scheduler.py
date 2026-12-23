"""반복 업무를 정해진 시각에 시작한다. 사람이 시작한 업무와 같은 규칙, 한도, 결재를 따른다."""
import asyncio
import datetime as dt
import logging

from ..db.repos.accounts import AccountRepo, AuditRepo
from ..db.repos.runs import RunRepo
from ..db.repos.schedules import ScheduleRepo
from ..domain.schedule import is_due
from .service import RunService

log = logging.getLogger(__name__)
CHECK_SEC = 20


class Scheduler:
    def __init__(self, schedules: ScheduleRepo, service: RunService, runs: RunRepo, accounts: AccountRepo, audit: AuditRepo, password_mode: bool):
        self.schedules, self.service, self.runs = schedules, service, runs
        self.accounts, self.audit, self.password_mode = accounts, audit, password_mode
        self._task: asyncio.Task | None = None

    def start(self) -> None:
        self._task = asyncio.create_task(self._loop(), name="scheduler")

    async def stop(self) -> None:
        if self._task:
            self._task.cancel()
            await asyncio.gather(self._task, return_exceptions=True)

    async def _loop(self) -> None:
        while True:
            try:
                await self.tick(dt.datetime.now())
            except Exception:
                log.exception("반복 업무를 확인하지 못했습니다")
            await asyncio.sleep(CHECK_SEC)

    async def tick(self, now: dt.datetime) -> None:
        for schedule in await self.schedules.list():
            if is_due(schedule, now) and await self.schedules.claim(schedule["id"], now.date()):
                await self._run(schedule)

    async def _run(self, s: dict) -> None:
        task_id, error = "", ""
        try:
            if reason := await self._blocked(s):
                raise RuntimeError(reason)
            task_id = await self.service.start(s["goal"], s["steps"], {"login": s["created_by"]})
        except Exception as e:
            error = str(e)
        await self.schedules.record(s["id"], task_id, error)
        await self.audit.add(s["created_by"], "schedule.run", task_id or s["id"], {"name": s["name"], **({"error": error[:300]} if error else {})})

    async def _blocked(self, s: dict) -> str:
        previous = await self.runs.get(s["last_task_id"]) if s["last_task_id"] else None
        if previous and previous["status"] in ("running", "waiting_approval"):
            return "지난번 업무가 아직 끝나지 않아 건너뛰었습니다"
        if self.password_mode:
            user = await self.accounts.by_login(s["created_by"])
            if not user or not user["active"] or user["role"] == "viewer":
                return "예약한 사람에게 업무를 지시할 권한이 없어 건너뛰었습니다"
        return ""
