"""모델 호출 기록과 통계(public.calls)."""
from __future__ import annotations

from ..database import Database


class CallRepo:
    def __init__(self, db: Database):
        self.db = db

    async def add(self, c: dict) -> None:
        await self.db.execute(
            """INSERT INTO calls(task_id, worker_id, kind, model, prompt, answer, tokens_in, tokens_out, cost_usd, duration_ms, ok, error)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)""",
            c["task_id"], c["worker_id"], c["kind"], c["model"], c["prompt"], c["answer"], c["tokens_in"], c["tokens_out"],
            c["cost_usd"], c["duration_ms"], c["ok"], c["error"])

    async def of_task(self, task_id: str) -> list[dict]:
        return await self.db.fetch("SELECT * FROM calls WHERE task_id=$1 ORDER BY id", task_id)

    async def of_worker(self, worker_id: str, limit: int = 10) -> list[dict]:
        return await self.db.fetch(
            """SELECT c.id, c.task_id, t.goal, c.model, c.answer, c.duration_ms, c.ok, c.error, c.cost_usd, c.ts
                 FROM calls c LEFT JOIN tasks t ON t.id = c.task_id WHERE c.worker_id=$1 ORDER BY c.id DESC LIMIT $2""", worker_id, limit)

    async def task_cost(self, task_id: str) -> float:
        return float(await self.db.value("SELECT COALESCE(SUM(cost_usd),0) FROM calls WHERE task_id=$1", task_id))

    async def month_cost(self) -> float:
        return float(await self.db.value("SELECT COALESCE(SUM(cost_usd),0) FROM calls WHERE ts >= date_trunc('month', now())"))

    async def month_cost_by_worker(self) -> dict[str, float]:
        rows = await self.db.fetch("SELECT worker_id, COALESCE(SUM(cost_usd),0) AS cost FROM calls WHERE ts >= date_trunc('month', now()) GROUP BY worker_id")
        return {r["worker_id"]: float(r["cost"]) for r in rows}

    async def keeps_failing(self, worker_id: str, times: int, since) -> bool:
        """최근 한 시간 안의 마지막 times 번이 모두 실패했는가. since(정지를 푼 시각) 이전 기록은 세지 않는다."""
        return await self.db.value(
            """SELECT count(*) = $2 AND bool_and(NOT ok) FROM (SELECT ok FROM calls WHERE worker_id=$1 AND ts > now() - interval '1 hour'
                 AND ($3::timestamptz IS NULL OR ts > $3) ORDER BY id DESC LIMIT $2) recent""", worker_id, times, since) or False

    async def by_day(self, days: int) -> list[dict]:
        return await self.db.fetch(
            """SELECT to_char(d, 'YYYY-MM-DD') AS day, count(c.id) AS calls, count(c.id) FILTER (WHERE NOT c.ok) AS failed,
                      COALESCE(SUM(c.cost_usd),0) AS cost_usd, COALESCE(SUM(c.tokens_in),0) AS tokens_in, COALESCE(SUM(c.tokens_out),0) AS tokens_out
                 FROM generate_series(current_date - ($1::int - 1), current_date, interval '1 day') d
                 LEFT JOIN calls c ON c.ts >= d AND c.ts < d + interval '1 day' GROUP BY d ORDER BY d""", days)

    async def by_worker(self, days: int) -> list[dict]:
        return await self.db.fetch(
            """SELECT worker_id, count(*) AS calls, count(*) FILTER (WHERE ok) AS ok, COALESCE(SUM(cost_usd),0) AS cost_usd,
                      COALESCE(SUM(tokens_in),0) AS tokens_in, COALESCE(SUM(tokens_out),0) AS tokens_out,
                      percentile_cont(0.5) WITHIN GROUP (ORDER BY duration_ms) AS median_ms, max(ts) AS last_at
                 FROM calls WHERE ts >= current_date - ($1::int - 1) GROUP BY worker_id ORDER BY calls DESC""", days)

    async def task_outcomes(self, days: int) -> list[dict]:
        return await self.db.fetch(
            """SELECT status, count(*) AS count FROM tasks WHERE created_at >= current_date - ($1::int - 1) GROUP BY status""", days)

    async def approval_stats(self, days: int) -> dict:
        return await self.db.row(
            """SELECT count(*) FILTER (WHERE status='approved') AS approved, count(*) FILTER (WHERE status='rejected') AS rejected,
                      count(*) FILTER (WHERE status='expired') AS expired,
                      percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM decided_at - requested_at) * 1000)
                        FILTER (WHERE status IN ('approved','rejected')) AS median_ms
                 FROM office.approvals WHERE requested_at >= current_date - ($1::int - 1)""", days)

    async def evals(self) -> list[dict]:
        return await self.db.fetch(
            """SELECT r.id, r.label, r.mock, r.baseline, r.summary, r.ts,
                      COALESCE(jsonb_agg(jsonb_build_object('case_id', e.case_id, 'score', e.score, 'passed', e.passed, 'duration_ms', e.duration_ms))
                               FILTER (WHERE e.id IS NOT NULL), '[]'::jsonb) AS results
                 FROM eval_runs r LEFT JOIN eval_results e ON e.run_id = r.id GROUP BY r.id ORDER BY r.id DESC LIMIT 30""")
