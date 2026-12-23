"""설정값, CLI 세션, 캔버스 초안."""
from __future__ import annotations

from ...domain.policy import DEFAULTS, Policy, clean
from ..database import Database


class SettingsRepo:
    """shared = 이전 버전과 함께 쓰는 public.settings, own = 새 버전 전용 office.settings."""

    def __init__(self, db: Database):
        self.db = db

    async def shared(self, key: str, default=None):
        value = await self.db.value("SELECT value FROM settings WHERE key=$1", key)
        return default if value is None else value

    async def set_shared(self, key: str, value) -> None:
        await self.db.execute("INSERT INTO settings(key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=$2", key, value)

    async def own(self, key: str, default=None):
        value = await self.db.value("SELECT value FROM office.settings WHERE key=$1", key)
        return default if value is None else value

    async def set_own(self, key: str, value) -> None:
        await self.db.execute("INSERT INTO office.settings(key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=$2", key, value)

    async def policy(self) -> Policy:
        return Policy(await self.shared("policy"))

    async def save_policy(self, changes: dict) -> Policy:
        merged = {**DEFAULTS, **(await self.shared("policy", {})), **clean(changes)}
        await self.set_shared("policy", merged)
        return Policy(merged)

    async def cli_session(self, task_id: str, agent: str) -> str | None:
        return await self.db.value("SELECT session_id FROM cli_sessions WHERE task_id=$1 AND agent=$2", task_id, agent)

    async def save_cli_session(self, task_id: str, agent: str, session_id: str) -> None:
        await self.db.execute("INSERT INTO cli_sessions VALUES ($1,$2,$3) ON CONFLICT (task_id, agent) DO UPDATE SET session_id=$3",
                              task_id, agent, session_id)


class DraftRepo:
    def __init__(self, db: Database):
        self.db = db

    async def list(self) -> list[dict]:
        return await self.db.fetch("SELECT id, title, goal, jsonb_array_length(steps) AS steps, updated_by, updated_at FROM office.drafts ORDER BY updated_at DESC")

    async def get(self, draft_id: str) -> dict | None:
        return await self.db.row("SELECT * FROM office.drafts WHERE id=$1", draft_id)

    async def save(self, d: dict) -> None:
        await self.db.execute(
            """INSERT INTO office.drafts(id, title, goal, steps, layout, updated_by) VALUES ($1,$2,$3,$4,$5,$6)
               ON CONFLICT (id) DO UPDATE SET title=$2, goal=$3, steps=$4, layout=$5, updated_by=$6, updated_at=now()""",
            d["id"], d["title"], d["goal"], d["steps"], d["layout"], d["updated_by"])

    async def delete(self, draft_id: str) -> bool:
        return await self.db.execute("DELETE FROM office.drafts WHERE id=$1", draft_id) > 0
