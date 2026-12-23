"""구성원(에이전트) 관리."""
import re
import uuid

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from ..container import Container
from ..domain.roles import PRESETS, TEAM_NOTES, TEAMS
from .security import Admin, Viewer, office

router = APIRouter(tags=["구성원"], dependencies=[Viewer])


class AgentBody(BaseModel):
    name: str = Field(min_length=1, max_length=40)
    kind: str = ""
    role: str = Field("", max_length=8000)
    team: str = Field("", max_length=20)
    enabled: bool = True
    config: dict[str, str] = {}
    look: dict = {}
    owner: str = Field("", max_length=60)
    monthly_usd: float = Field(0, ge=0, le=1_000_000)


async def _agent(agent_id: str, o: Container) -> dict:
    worker = await o.workers.get(agent_id)
    if not worker:
        raise HTTPException(404, "없는 구성원입니다")
    return worker


@router.get("/agent-kinds")
async def kinds(o: Container = Depends(office)):
    return {"kinds": o.registry.kinds, "presets": PRESETS, "teams": TEAMS, "team_notes": TEAM_NOTES}


@router.get("/agent-kinds/{kind}/options")
async def options(kind: str, o: Container = Depends(office)):
    if kind not in o.registry.kinds:
        raise HTTPException(404, "없는 종류입니다")
    return await o.registry.options(kind)


@router.get("/agents")
async def list_agents(o: Container = Depends(office)):
    return await o.workers.list()


@router.get("/agents/{agent_id}")
async def get_agent(agent_id: str, o: Container = Depends(office)):
    worker = await _agent(agent_id, o)
    stats = next((s for s in await o.calls.by_worker(30) if s["worker_id"] == agent_id), None)
    return {**worker, "health": await o.registry.health(worker), "stats": stats, "recent": await o.calls.of_worker(agent_id)}


@router.post("/agents", status_code=201)
async def create_agent(body: AgentBody, user: dict = Admin, o: Container = Depends(office)):
    if body.kind not in o.registry.kinds:
        raise HTTPException(400, "종류를 골라 주세요")
    preset = next((p["id"] for p in PRESETS if p["role"] == body.role), re.sub(r"[^a-z]", "", body.kind.split("_")[0]))
    worker = {**body.model_dump(), "id": f"{preset}-{uuid.uuid4().hex[:4]}", "config": o.registry.clean_config(body.kind, body.config)}
    await o.workers.save(worker)
    await o.audit.add(user["login"], "agent.create", worker["id"], {"name": body.name, "kind": body.kind})
    return await _agent(worker["id"], o)


@router.put("/agents/{agent_id}")
async def update_agent(agent_id: str, body: AgentBody, user: dict = Admin, o: Container = Depends(office)):
    before = await _agent(agent_id, o)
    if before["kind"] not in o.registry.kinds:
        raise HTTPException(400, "지원하지 않는 종류라 고칠 수 없습니다")
    after = {**body.model_dump(), "id": agent_id, "kind": before["kind"], "config": o.registry.clean_config(before["kind"], body.config)}
    await o.workers.save(after)
    changed = [k for k in ("name", "role", "team", "enabled", "config", "look", "owner", "monthly_usd") if before[k] != after[k]]
    await o.audit.add(user["login"], "agent.update", agent_id, {"changed": changed})
    return await _agent(agent_id, o)


class TeamBody(BaseModel):
    team: str = Field(min_length=1, max_length=20)


@router.put("/agents/{agent_id}/team")
async def move_agent(agent_id: str, body: TeamBody, user: dict = Admin, o: Container = Depends(office)):
    before = await _agent(agent_id, o)
    await o.workers.move(agent_id, body.team)
    await o.audit.add(user["login"], "agent.move", agent_id, {"from": before["team"], "to": body.team})
    return await _agent(agent_id, o)


@router.delete("/agents/{agent_id}")
async def delete_agent(agent_id: str, user: dict = Admin, o: Container = Depends(office)):
    worker = await _agent(agent_id, o)
    busy = [r["goal"] for r in await o.runs.active() if agent_id in r["agents"]]
    if busy:
        raise HTTPException(409, f"진행 중인 업무에 참여하고 있어 지울 수 없습니다: {busy[0][:40]}")
    await o.workers.delete(agent_id)
    await o.audit.add(user["login"], "agent.delete", agent_id, {"name": worker["name"]})
    return {"ok": True}


@router.post("/agents/{agent_id}/check")
async def check_agent(agent_id: str, o: Container = Depends(office)):
    return await o.registry.health(await _agent(agent_id, o), fresh=True)
