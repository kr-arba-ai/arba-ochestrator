"""결재 기록(office.approvals). 서버를 껐다 켜도 남는다."""
from __future__ import annotations

from ..database import Database

SELECT = """SELECT a.*, t.goal FROM office.approvals a LEFT JOIN tasks t ON t.id = a.task_id"""


class ApprovalRepo:
    def __init__(self, db: Database):
        self.db = db

    async def create(self, a: dict) -> None:
        await self.db.execute(
            """INSERT INTO office.approvals(id, task_id, step_id, worker_id, kind, title, detail, requested_by)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8)""",
            a["id"], a["task_id"], a["step_id"], a["worker_id"], a["kind"], a["title"], a["detail"], a["requested_by"])

    async def list(self, status: str = "", task_id: str = "", limit: int = 100) -> list[dict]:
        return await self.db.fetch(
            f"""{SELECT} WHERE ($1 = '' OR a.status = $1) AND ($2 = '' OR a.task_id = $2)
                ORDER BY (a.status = 'pending') DESC, COALESCE(a.decided_at, a.requested_at) DESC LIMIT $3""", status, task_id, limit)

    async def get(self, approval_id: str) -> dict | None:
        return await self.db.row(f"{SELECT} WHERE a.id=$1", approval_id)

    async def latest_for_step(self, task_id: str, step_id: str) -> dict | None:
        """이 단계의 시작 결재 중 아직 유효한 것(대기 중이거나 승인됨)."""
        return await self.db.row(
            """SELECT * FROM office.approvals WHERE task_id=$1 AND step_id=$2 AND kind='step' AND status IN ('pending','approved')
               ORDER BY requested_at DESC LIMIT 1""", task_id, step_id)

    async def decide(self, approval_id: str, status: str, actor: str, comment: str) -> dict | None:
        """대기 중일 때만 바꾼다. 두 사람이 동시에 눌러도 한 번만 처리된다."""
        return await self.db.row(
            """UPDATE office.approvals SET status=$2, decided_by=$3, decided_at=now(), comment=$4
               WHERE id=$1 AND status='pending' RETURNING *""", approval_id, status, actor, comment)

    async def expire(self, task_id: str, kinds: tuple[str, ...] = ("step", "tool")) -> None:
        await self.db.execute("UPDATE office.approvals SET status='expired', decided_at=now() WHERE task_id=$1 AND status='pending' AND kind = ANY($2)",
                              task_id, list(kinds))
