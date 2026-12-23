"""이벤트 기록(public.events)과 실시간 중계. 화면은 이 표에 쌓이는 순서 그대로 받는다.
이전 버전이 남긴 이벤트도 같은 표에 들어오므로 새 사무실에서 함께 보인다."""
from __future__ import annotations

import asyncio
import logging

from ..database import Database

log = logging.getLogger(__name__)
COLUMNS = "id, task_id, agent, kind, data, ts"
IDLE_POLL_SEC = 1.0
OVERLAP = 50   # 동시에 넣은 행은 번호 순서와 다르게 보일 수 있어 조금 겹쳐 읽는다


class EventRepo:
    def __init__(self, db: Database):
        self.db = db
        self.wake = asyncio.Event()

    async def add(self, task_id: str, agent: str, kind: str, data: dict) -> None:
        await self.db.execute("INSERT INTO events(task_id, agent, kind, data) VALUES ($1,$2,$3,$4)", task_id, agent, kind, data)
        self.wake.set()

    async def of_task(self, task_id: str, limit: int = 5000) -> list[dict]:
        return await self.db.fetch(f"SELECT {COLUMNS} FROM events WHERE task_id=$1 ORDER BY id LIMIT $2", task_id, limit)

    async def recent_of_tasks(self, task_ids: list[str], limit: int = 600) -> list[dict]:
        rows = await self.db.fetch(f"SELECT {COLUMNS} FROM events WHERE task_id = ANY($1) ORDER BY id DESC LIMIT $2", task_ids, limit)
        return rows[::-1]

    async def after(self, event_id: int, limit: int = 500) -> list[dict]:
        return await self.db.fetch(f"SELECT {COLUMNS} FROM events WHERE id > $1 ORDER BY id LIMIT $2", event_id, limit)

    async def tool_log(self, days: int) -> list[dict]:
        """도구 사용과 결재 이벤트. 이전 버전 업무는 지시한 사람이 남아 있지 않아 비어 있다."""
        return await self.db.fetch(
            """SELECT e.ts, e.task_id, e.agent, e.kind, e.data, COALESCE(r.requested_by, '') AS requested_by FROM events e
                 LEFT JOIN office.runs r ON r.task_id = e.task_id
                WHERE e.kind IN ('tool','tool_denied','approval','approval_result') AND e.ts >= current_date - ($1::int - 1) ORDER BY e.id""", days)

    async def last_id(self) -> int:
        return await self.db.value("SELECT COALESCE(MAX(id), 0) FROM events")


class EventRelay:
    """events 표의 새 행을 읽어 접속한 화면들에 나눠 준다. 보는 화면이 없으면 쉬면서 위치만 옮긴다."""

    def __init__(self, repo: EventRepo):
        self.repo = repo
        self.queues: set[asyncio.Queue] = set()
        self.task: asyncio.Task | None = None

    def start(self) -> None:
        self.task = asyncio.create_task(self._loop())

    async def stop(self) -> None:
        if self.task:
            self.task.cancel()
            await asyncio.gather(self.task, return_exceptions=True)
        for q in list(self.queues):
            self._push(q, None)

    def subscribe(self) -> asyncio.Queue:
        q: asyncio.Queue = asyncio.Queue(maxsize=2000)
        self.queues.add(q)
        return q

    def unsubscribe(self, q: asyncio.Queue) -> None:
        self.queues.discard(q)

    def _push(self, q: asyncio.Queue, item) -> None:
        try:
            q.put_nowait(item)
        except asyncio.QueueFull:   # 너무 느린 화면은 끊는다. 다시 붙으면 마지막 번호부터 이어 받는다
            self.queues.discard(q)
            while not q.empty():
                q.get_nowait()
            q.put_nowait(None)

    async def _loop(self) -> None:
        cursor, seen = None, set()
        while True:
            try:
                if cursor is None:
                    cursor = await self.repo.last_id()
                    seen = {e["id"] for e in await self.repo.after(cursor - OVERLAP)}
                rows = [e for e in await self.repo.after(cursor - OVERLAP) if e["id"] not in seen]
                for e in rows:
                    seen.add(e["id"])
                    for q in list(self.queues):
                        self._push(q, e)
                if rows:
                    cursor = max(cursor, rows[-1]["id"])
                    seen = {i for i in seen if i > cursor - 2 * OVERLAP}
            except Exception:
                log.exception("이벤트 중계 오류. 잠시 뒤 다시 시도합니다")
                await asyncio.sleep(3)
            try:
                await asyncio.wait_for(self.repo.wake.wait(), IDLE_POLL_SEC)
            except asyncio.TimeoutError:
                pass
            self.repo.wake.clear()
