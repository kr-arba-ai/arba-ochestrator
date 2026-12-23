"""업무: 목록, 시작, 진행 상황, 중지·재개, 결과 파일, 계획 제안, 캔버스 초안."""
import asyncio
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from ..container import Container
from .approvals import with_scope
from .security import Operator, Viewer, office

router = APIRouter(tags=["업무"], dependencies=[Viewer])


class VerifyBody(BaseModel):
    argv: list[str]
    regex: str = ""
    timeout: int = Field(60, ge=1, le=600)


class StepBody(BaseModel):
    id: str = Field(pattern=r"^[A-Za-z0-9_-]{1,40}$")
    agent: str
    instruction: str = Field("", max_length=20_000)
    after: list[str] = []
    touches: list[str] = []
    readonly: bool = False
    approval: bool = False
    max_retries: int = Field(2, ge=0, le=10)
    verify: VerifyBody | None = None


class RunBody(BaseModel):
    goal: str = Field(min_length=1, max_length=20_000)
    steps: list[StepBody] = Field(min_length=1, max_length=100)
    continue_from: str | None = None


@router.get("/runs")
async def list_runs(status: str = "", q: str = "", before: str = "", limit: int = Query(50, ge=1, le=200), o: Container = Depends(office)):
    return await o.runs.list(status, q, before, limit)


@router.post("/runs", status_code=201)
async def start_run(body: RunBody, user: dict = Operator, o: Container = Depends(office)):
    task_id = await o.service.start(body.goal, [s.model_dump() for s in body.steps], user, body.continue_from)
    await o.audit.add(user["login"], "run.start", task_id, {"steps": len(body.steps), "continue_from": body.continue_from})
    return {"id": task_id}


async def _run(task_id: str, o: Container) -> dict:
    run = await o.runs.get(task_id)
    if not run:
        raise HTTPException(404, "없는 업무입니다")
    return run


@router.get("/runs/{task_id}")
async def get_run(task_id: str, o: Container = Depends(office)):
    """업무 하나의 전부: 단계별 상태와 결과, 결재, 호출 기록. 이전 버전 업무는 이벤트에서 되살린다."""
    run = await _run(task_id, o)
    steps = await o.runs.steps(task_id) if run["managed"] else await o.runs.legacy_steps(run, await o.events.of_task(task_id))
    calls = [{k: v for k, v in c.items() if k not in ("prompt", "answer")} for c in await o.calls.of_task(task_id)]
    return {**run, "steps": steps, "approvals": with_scope(await o.approvals.list(task_id=task_id)), "calls": calls}


@router.get("/runs/{task_id}/events")
async def run_events(task_id: str, o: Container = Depends(office)):
    return await o.events.of_task(task_id)


@router.get("/runs/{task_id}/calls/{call_id}")
async def run_call(task_id: str, call_id: int, o: Container = Depends(office)):
    """모델에 실제로 보낸 지시문과 받은 답(가림 처리된 것)."""
    call = next((c for c in await o.calls.of_task(task_id) if c["id"] == call_id), None)
    if not call:
        raise HTTPException(404, "없는 호출 기록입니다")
    return call


@router.post("/runs/{task_id}/cancel")
async def cancel_run(task_id: str, user: dict = Operator, o: Container = Depends(office)):
    await o.service.cancel(task_id)
    await o.audit.add(user["login"], "run.cancel", task_id)
    return {"ok": True}


@router.post("/runs/{task_id}/resume")
async def resume_run(task_id: str, user: dict = Operator, o: Container = Depends(office)):
    await o.service.resume(task_id)
    await o.audit.add(user["login"], "run.resume", task_id)
    return {"ok": True}


@router.get("/runs/{task_id}/files")
async def run_files(task_id: str, o: Container = Depends(office)):
    folder = o.workspaces.find(task_id)
    return await asyncio.to_thread(o.workspaces.files, folder) if folder else []


@router.get("/runs/{task_id}/file")
async def run_file(task_id: str, path: str, o: Container = Depends(office)):
    folder = o.workspaces.find(task_id)
    if not folder:
        raise HTTPException(404, "업무 폴더가 없습니다")
    return await asyncio.to_thread(o.workspaces.read, folder, path)


# ---- 계획 ----
class PlanBody(BaseModel):
    goal: str = Field(min_length=1, max_length=20_000)
    only: list[str] = []
    lead: str | None = None


@router.post("/plans")
async def propose_plan(body: PlanBody, user: dict = Operator, o: Container = Depends(office)):
    """감독이 단계와 담당을 제안한다. 실행하지 않는다."""
    if o.service.halted:
        raise HTTPException(409, "전체 멈춤 상태라 계획을 받을 수 없습니다")
    plan = await o.service.plan(o.planner.propose(body.goal, body.only, body.lead))
    await o.audit.add(user["login"], "plan.propose", plan["by"], {"steps": len(plan["steps"])})
    return plan


# ---- 캔버스 초안 ----
class DraftBody(BaseModel):
    title: str = Field(min_length=1, max_length=100)
    goal: str = Field("", max_length=20_000)
    steps: list[dict] = Field([], max_length=100)
    layout: dict = {}


@router.get("/drafts")
async def list_drafts(o: Container = Depends(office)):
    return await o.drafts.list()


@router.get("/drafts/{draft_id}")
async def get_draft(draft_id: str, o: Container = Depends(office)):
    draft = await o.drafts.get(draft_id)
    if not draft:
        raise HTTPException(404, "없는 초안입니다")
    return draft


@router.post("/drafts", status_code=201)
async def create_draft(body: DraftBody, user: dict = Operator, o: Container = Depends(office)):
    draft_id = uuid.uuid4().hex[:12]
    await o.drafts.save({"id": draft_id, **await o.guard.clean_value(body.model_dump()), "updated_by": user["login"]})
    return {"id": draft_id}


@router.put("/drafts/{draft_id}")
async def save_draft(draft_id: str, body: DraftBody, user: dict = Operator, o: Container = Depends(office)):
    if not await o.drafts.get(draft_id):
        raise HTTPException(404, "없는 초안입니다")
    await o.drafts.save({"id": draft_id, **await o.guard.clean_value(body.model_dump()), "updated_by": user["login"]})
    return {"id": draft_id}


@router.delete("/drafts/{draft_id}")
async def delete_draft(draft_id: str, user: dict = Operator, o: Container = Depends(office)):
    if not await o.drafts.delete(draft_id):
        raise HTTPException(404, "없는 초안입니다")
    return {"ok": True}
