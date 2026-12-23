"""구성원(에이전트) 저장소. 본체는 public.workers, 팀·외모는 office.agent_profiles."""
from __future__ import annotations

from ...domain.roles import guess_team, job_of
from ..database import Database

SELECT = """SELECT w.id, w.kind, w.name, w.role, w.enabled, w.config, w.pos, COALESCE(p.team, '') AS team, COALESCE(p.look, '{}'::jsonb) AS look,
              COALESCE(p.owner, '') AS owner, COALESCE(p.monthly_usd, 0) AS monthly_usd, COALESCE(p.hold_reason, '') AS hold_reason, p.released_at
              FROM workers w LEFT JOIN office.agent_profiles p ON p.worker_id = w.id"""


def _with_team(w: dict) -> dict:
    return {**w, "team": w["team"] or guess_team(w), "job": job_of(w)}


class WorkerRepo:
    def __init__(self, db: Database):
        self.db = db

    async def list(self) -> list[dict]:
        return [_with_team(w) for w in await self.db.fetch(f"{SELECT} ORDER BY w.pos, w.id")]

    async def get(self, worker_id: str) -> dict | None:
        w = await self.db.row(f"{SELECT} WHERE w.id=$1", worker_id)
        return _with_team(w) if w else None

    async def save(self, w: dict) -> None:
        async with self.db.transaction() as c:
            await c.execute(
                """INSERT INTO workers(id, kind, name, role, enabled, config, pos)
                   VALUES ($1,$2,$3,$4,$5,$6,(SELECT COALESCE(MAX(pos),0)+1 FROM workers))
                   ON CONFLICT (id) DO UPDATE SET name=$3, role=$4, enabled=$5, config=$6""",
                w["id"], w["kind"], w["name"], w["role"], w["enabled"], w["config"])
            await c.execute("""INSERT INTO office.agent_profiles(worker_id, team, look, owner, monthly_usd) VALUES ($1,$2,$3,$4,$5)
                               ON CONFLICT (worker_id) DO UPDATE SET team=$2, look=$3, owner=$4, monthly_usd=$5""",
                            w["id"], w.get("team") or "", w.get("look") or {}, w.get("owner") or "", float(w.get("monthly_usd") or 0))

    async def move(self, worker_id: str, team: str) -> None:
        """소속 팀만 바꾼다. 이전 버전과 함께 쓰는 workers 표는 건드리지 않는다."""
        await self.db.execute("""INSERT INTO office.agent_profiles(worker_id, team) VALUES ($1,$2)
                                 ON CONFLICT (worker_id) DO UPDATE SET team=$2""", worker_id, team)

    async def hold(self, worker_id: str, reason: str) -> None:
        """사람이 풀어 줄 때까지 새 일을 맡지 못하게 한다."""
        await self.db.execute("""INSERT INTO office.agent_profiles(worker_id, hold_reason) VALUES ($1,$2)
                                 ON CONFLICT (worker_id) DO UPDATE SET hold_reason=$2""", worker_id, reason)

    async def release(self, worker_id: str) -> bool:
        return await self.db.execute(
            "UPDATE office.agent_profiles SET hold_reason='', released_at=now() WHERE worker_id=$1 AND hold_reason <> ''", worker_id) > 0

    async def delete(self, worker_id: str) -> None:
        async with self.db.transaction() as c:
            await c.execute("DELETE FROM workers WHERE id=$1", worker_id)
            await c.execute("DELETE FROM office.agent_profiles WHERE worker_id=$1", worker_id)
