"""관리: 실행 규칙, 예산, 외부 도구(MCP), 사용자, 감사 기록."""
import asyncio

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from ..container import Container
from ..engine.step import HOLD_AFTER
from ..providers.mcp_client import McpSessions, clean_servers
from .security import Admin, Viewer, hash_password, office

router = APIRouter(prefix="/admin", tags=["관리"])


class RulesBody(BaseModel):
    policy: dict = {}
    monthly_usd: float | None = Field(None, ge=0, le=1_000_000)
    forbid_self: bool | None = None
    planner: str | None = None
    hold_after: int | None = Field(None, ge=0, le=100)


async def _rules(o: Container) -> dict:
    return {"policy": (await o.settings.policy()).data,
            "monthly_usd": (await o.settings.own("budget", {})).get("monthly_usd") or 0,
            "forbid_self": bool((await o.settings.own("approval_rules", {})).get("forbid_self")),
            "hold_after": (await o.settings.own("safety", {})).get("hold_after", HOLD_AFTER),
            "planner": await o.settings.shared("planner_worker", "claude"), "auth_mode": o.config.auth_mode}


@router.get("/rules", dependencies=[Viewer])
async def get_rules(o: Container = Depends(office)):
    return await _rules(o)


@router.put("/rules")
async def put_rules(body: RulesBody, user: dict = Admin, o: Container = Depends(office)):
    if body.planner is not None and not await o.workers.get(body.planner):
        raise HTTPException(400, "감독으로 고른 구성원이 없습니다")
    if body.policy:
        await o.settings.save_policy(body.policy)
    if body.monthly_usd is not None:
        await o.settings.set_own("budget", {"monthly_usd": body.monthly_usd})
    if body.forbid_self is not None:
        await o.settings.set_own("approval_rules", {"forbid_self": body.forbid_self})
    if body.hold_after is not None:
        await o.settings.set_own("safety", {"hold_after": body.hold_after})
    if body.planner is not None:
        await o.settings.set_shared("planner_worker", body.planner)
    await o.audit.add(user["login"], "rules.update", "", body.model_dump(exclude_none=True))
    return await _rules(o)


# ---- 외부 도구(MCP) ----
@router.get("/tools")
async def get_tools(user: dict = Admin, o: Container = Depends(office)):
    return await o.settings.shared("mcp_servers", [])


@router.put("/tools")
async def put_tools(body: list[dict], user: dict = Admin, o: Container = Depends(office)):
    servers = clean_servers(body)
    await o.settings.set_shared("mcp_servers", servers)
    await o.audit.add(user["login"], "tools.update", "", {"servers": [{"id": s["id"], "enabled": s["enabled"]} for s in servers]})
    return servers


@router.post("/tools/check")
async def check_tool(body: dict, user: dict = Admin, o: Container = Depends(office)):
    """서버를 한 번 띄워 도구 목록만 확인한다."""
    server = {**clean_servers([body])[0], "enabled": True}
    async with McpSessions([server], o.config.secret) as sessions:
        return {"ok": not sessions.errors, "tools": [s["name"].split("__", 2)[2] for s in sessions.specs], "error": "; ".join(sessions.errors.values())}


# ---- 사용자 ----
class UserBody(BaseModel):
    login: str = Field(pattern=r"^[A-Za-z0-9._-]{2,50}$")
    name: str = Field(min_length=1, max_length=50)
    role: str = Field(pattern="^(viewer|operator|admin)$")
    password: str = Field(min_length=10, max_length=200)


class UserPatch(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=50)
    role: str | None = Field(None, pattern="^(viewer|operator|admin)$")
    active: bool | None = None
    password: str | None = Field(None, min_length=10, max_length=200)


@router.get("/users")
async def list_users(user: dict = Admin, o: Container = Depends(office)):
    return await o.accounts.list()


@router.post("/users", status_code=201)
async def create_user(body: UserBody, user: dict = Admin, o: Container = Depends(office)):
    if o.config.auth_mode != "password":
        raise HTTPException(409, "계정은 로그인 방식(AUTH_MODE=password)에서 씁니다")
    created = await o.accounts.create(body.login, body.name, body.role, await asyncio.to_thread(hash_password, body.password))
    if not created:
        raise HTTPException(409, "이미 있는 아이디입니다")
    await o.audit.add(user["login"], "user.create", body.login, {"role": body.role})
    return created


@router.patch("/users/{user_id}")
async def update_user(user_id: int, body: UserPatch, user: dict = Admin, o: Container = Depends(office)):
    password_hash = await asyncio.to_thread(hash_password, body.password) if body.password else None
    try:
        updated = await o.accounts.update(user_id, name=body.name, role=body.role, active=body.active, password_hash=password_hash)
    except LookupError as e:
        raise HTTPException(409, str(e))
    if not updated:
        raise HTTPException(404, "없는 사용자입니다")
    detail = {**body.model_dump(exclude_none=True, exclude={"password"}), **({"password": "바꿈"} if body.password else {})}
    await o.audit.add(user["login"], "user.update", updated["login"], detail)
    return updated


# ---- 감사 기록 ----
@router.get("/audit")
async def audit(before: int = 0, action: str = "", limit: int = Query(100, ge=1, le=500), user: dict = Admin, o: Container = Depends(office)):
    return await o.audit.list(before, action, limit)
