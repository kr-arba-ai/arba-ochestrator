"""결재함."""
from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field

from ..container import Container
from ..domain.repeat import repeat_scope
from .security import Operator, Viewer, office

router = APIRouter(prefix="/approvals", tags=["결재"], dependencies=[Viewer])


class DecisionBody(BaseModel):
    approved: bool
    comment: str = Field("", max_length=1000)
    remember: bool = False



def with_scope(approvals: list[dict]) -> list[dict]:
    """화면이 '다시 묻지 않기' 의 범위를 그대로 보여 줄 수 있게 덧붙인다."""
    return [{**a, "repeat": repeat_scope(a["title"], a["detail"]) if a["kind"] == "tool" else ""} for a in approvals]


@router.get("")
async def list_approvals(status: str = "", limit: int = Query(100, ge=1, le=500), o: Container = Depends(office)):
    return with_scope(await o.approvals.list(status, limit=limit))


@router.post("/{approval_id}/decision")
async def decide(approval_id: str, body: DecisionBody, user: dict = Operator, o: Container = Depends(office)):
    row = await o.desk.decide(approval_id, body.approved, user, body.comment.strip(), body.remember)
    await o.audit.add(user["login"], "approval.approve" if body.approved else "approval.reject", approval_id,
                      {"task_id": row["task_id"], "title": row["title"], "comment": body.comment.strip(), **({"remember": True} if body.remember else {})})
    return {"ok": True}
