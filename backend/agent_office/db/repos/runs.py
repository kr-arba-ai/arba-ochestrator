"""업무(실행) 저장소. public.tasks 는 이전 버전과 함께 쓰고, 단계별 진행은 office.run_steps 에 둔다."""
from __future__ import annotations

from ...domain.projection import steps_from_events
from ..database import Database

# 이전 버전이 꺼져서 '진행 중'으로 남은 업무는 중단된 것으로 보여 준다(기록 자체는 고치지 않는다)
STATUS = """CASE WHEN r.task_id IS NULL AND t.status IN ('running', 'waiting_approval')
                  AND GREATEST(t.created_at, (SELECT max(e.ts) FROM events e WHERE e.task_id = t.id)) < now() - interval '10 minutes'
             THEN 'interrupted' ELSE t.status END"""
SUMMARY = f"""SELECT t.id, t.goal, {STATUS} AS status, t.created_at, r.finished_at, r.requested_by, r.continue_from,
       COALESCE(r.error, '') AS error, (r.task_id IS NOT NULL) AS managed,
       COALESCE((SELECT jsonb_agg(DISTINCT s.spec->>'agent') FROM office.run_steps s WHERE s.task_id = t.id),
                (SELECT jsonb_agg(DISTINCT c.worker_id) FROM calls c WHERE c.task_id = t.id), '[]'::jsonb) AS agents,
       (SELECT SUM(c.cost_usd) FROM calls c WHERE c.task_id = t.id) AS cost_usd,
       (SELECT count(*) FROM office.run_steps s WHERE s.task_id = t.id) AS steps_total,
       (SELECT count(*) FROM office.run_steps s WHERE s.task_id = t.id AND s.status = 'done') AS steps_done
  FROM tasks t LEFT JOIN office.runs r ON r.task_id = t.id"""
FINAL = ("done", "failed", "cancelled", "paused")


class RunRepo:
    def __init__(self, db: Database):
        self.db = db

    async def create(self, task_id: str, goal: str, steps: list[dict], requested_by: str, continue_from: str | None) -> None:
        async with self.db.transaction() as c:
            await c.execute("INSERT INTO tasks(id, goal, steps) VALUES ($1,$2,$3)", task_id, goal, steps)
            await c.execute("INSERT INTO office.runs(task_id, status, requested_by, continue_from) VALUES ($1,'running',$2,$3)",
                            task_id, requested_by, continue_from)
            await c.executemany("INSERT INTO office.run_steps(task_id, step_id, seq, spec) VALUES ($1,$2,$3,$4)",
                                [(task_id, s["id"], i, s) for i, s in enumerate(steps)])

    async def list(self, status: str = "", query: str = "", before: str = "", limit: int = 50) -> list[dict]:
        return await self.db.fetch(
            f"""SELECT * FROM ({SUMMARY}) x
                WHERE ($1 = '' OR x.status = ANY(string_to_array($1, ',')))
                  AND ($2 = '' OR strpos(lower(x.goal), lower($2)) > 0 OR x.id = $2)
                  AND ($3 = '' OR (x.created_at, x.id) < (SELECT b.created_at, b.id FROM tasks b WHERE b.id = $3))
                ORDER BY x.created_at DESC, x.id DESC LIMIT $4""", status, query, before, limit)

    async def get(self, task_id: str) -> dict | None:
        return await self.db.row(f"SELECT * FROM ({SUMMARY}) x WHERE x.id = $1", task_id)

    async def active(self) -> list[dict]:
        """지금 진행 중인 업무(이전 버전에서 돌고 있는 것 포함)."""
        return await self.list(status="running,waiting_approval", limit=50)

    async def steps(self, task_id: str) -> list[dict]:
        rows = await self.db.fetch("SELECT * FROM office.run_steps WHERE task_id=$1 ORDER BY seq", task_id)
        return [{**r["spec"], **{k: r[k] for k in ("status", "attempt", "result", "error", "started_at", "finished_at")}} for r in rows]

    async def legacy_steps(self, task: dict, events: list[dict]) -> list[dict]:
        plan = await self.db.value("SELECT steps FROM tasks WHERE id=$1", task["id"])
        return steps_from_events(events, plan, task["status"])

    async def set_status(self, task_id: str, status: str, error: str = "") -> None:
        async with self.db.transaction() as c:
            await c.execute("UPDATE tasks SET status=$2 WHERE id=$1", task_id, status)
            await c.execute("UPDATE office.runs SET status=$2, error=$3, finished_at = CASE WHEN $4 THEN now() END WHERE task_id=$1",
                            task_id, status, error, status in FINAL)

    async def update_step(self, task_id: str, step_id: str, status: str, *, attempt: int | None = None,
                          result: str | None = None, error: str | None = None) -> None:
        await self.db.execute(
            """UPDATE office.run_steps SET status=$3, attempt=COALESCE($4, attempt), result=COALESCE($5, result), error=COALESCE($6, error),
                 started_at = CASE WHEN $3 = 'running' THEN COALESCE(started_at, now()) WHEN $3 = 'pending' THEN NULL ELSE started_at END,
                 finished_at = CASE WHEN $3 IN ('done','failed','cancelled','skipped','interrupted') THEN now() END
               WHERE task_id=$1 AND step_id=$2""", task_id, step_id, status, attempt, result, error)

    async def close_steps(self, task_id: str, from_status: tuple[str, ...], to_status: str) -> int:
        return await self.db.execute(
            "UPDATE office.run_steps SET status=$3, finished_at = CASE WHEN $3 = 'pending' THEN NULL ELSE now() END WHERE task_id=$1 AND status = ANY($2)",
            task_id, list(from_status), to_status)

    async def unfinished(self) -> list[str]:
        """서버가 꺼질 때 끝나지 않았던 업무."""
        rows = await self.db.fetch("SELECT task_id FROM office.runs WHERE status IN ('running', 'waiting_approval') ORDER BY created_at")
        return [r["task_id"] for r in rows]
