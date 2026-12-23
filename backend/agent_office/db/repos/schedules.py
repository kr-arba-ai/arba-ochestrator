"""반복 업무(office.schedules)."""
from __future__ import annotations

import datetime as dt

from ..database import Database


class ScheduleRepo:
    def __init__(self, db: Database):
        self.db = db

    async def list(self) -> list[dict]:
        return await self.db.fetch("SELECT * FROM office.schedules ORDER BY at_time, name")

    async def get(self, schedule_id: str) -> dict | None:
        return await self.db.row("SELECT * FROM office.schedules WHERE id=$1", schedule_id)

    async def create(self, s: dict) -> None:
        await self.db.execute(
            """INSERT INTO office.schedules(id, name, goal, steps, days, at_time, created_by, last_date) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)""",
            s["id"], s["name"], s["goal"], s["steps"], s["days"], s["at_time"], s["created_by"], s["last_date"])

    async def enable(self, schedule_id: str, enabled: bool, last_date: dt.date | None) -> None:
        await self.db.execute("UPDATE office.schedules SET enabled=$2, last_date=COALESCE($3, last_date) WHERE id=$1", schedule_id, enabled, last_date)

    async def claim(self, schedule_id: str, today: dt.date) -> bool:
        """오늘 몫을 먼저 차지한다. 하루에 두 번 시작하지 않게 한다."""
        return await self.db.execute(
            "UPDATE office.schedules SET last_date=$2 WHERE id=$1 AND enabled AND (last_date IS NULL OR last_date < $2)", schedule_id, today) > 0

    async def record(self, schedule_id: str, task_id: str, error: str) -> None:
        await self.db.execute("UPDATE office.schedules SET last_task_id=CASE WHEN $2 = '' THEN last_task_id ELSE $2 END, last_error=$3 WHERE id=$1",
                              schedule_id, task_id, error[:500])

    async def delete(self, schedule_id: str) -> bool:
        return await self.db.execute("DELETE FROM office.schedules WHERE id=$1", schedule_id) > 0
