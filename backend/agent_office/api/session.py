"""로그인 상태, 첫 관리자 만들기."""
import asyncio

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field

from ..container import Container
from .security import COOKIE, LOGIN_HOURS, LoginGate, from_outside, hash_password, local_user, office, token_hash

router = APIRouter(prefix="/session", tags=["로그인"])
gate = LoginGate()


class LoginBody(BaseModel):
    login: str = Field(max_length=50)
    password: str = Field(max_length=200)


class FirstAdminBody(BaseModel):
    login: str = Field(pattern=r"^[A-Za-z0-9._-]{2,50}$")
    name: str = Field(min_length=1, max_length=50)
    password: str = Field(min_length=10, max_length=200)


def _set_cookie(request: Request, response: Response, token: str) -> None:
    response.set_cookie(COOKIE, token, max_age=LOGIN_HOURS * 3600, httponly=True, samesite="strict", secure=request.url.scheme == "https")


@router.get("")
async def who(request: Request, o: Container = Depends(office)):
    if o.config.auth_mode == "local":
        return {"mode": "local", "user": local_user(request, o), "needs_setup": False}
    token = request.cookies.get(COOKIE)
    user = await o.accounts.user_of_token(token_hash(token)) if token else None
    return {"mode": "password", "user": user, "needs_setup": not user and await o.accounts.count_admins() == 0}


@router.post("")
async def login(body: LoginBody, request: Request, response: Response, o: Container = Depends(office)):
    user, token = await gate.login(o, body.login, body.password)
    _set_cookie(request, response, token)
    await o.audit.add(user["login"], "session.login")
    return user


@router.post("/setup")
async def first_admin(body: FirstAdminBody, request: Request, response: Response, o: Container = Depends(office)):
    """관리자가 한 명도 없을 때만. 다른 PC 에서 먼저 차지하지 못하게 서버가 있는 PC 에서만 받는다."""
    if o.config.auth_mode != "password" or await o.accounts.count_admins():
        raise HTTPException(409, "이미 설정이 끝났습니다")
    if request.client.host not in ("127.0.0.1", "::1") or from_outside(request, o):
        raise HTTPException(403, "첫 관리자는 서버가 켜진 PC 에서 만들어야 합니다")
    await o.accounts.create(body.login, body.name, "admin", await asyncio.to_thread(hash_password, body.password))
    user, token = await gate.login(o, body.login, body.password)
    _set_cookie(request, response, token)
    await o.audit.add(user["login"], "session.setup")
    return user


@router.delete("")
async def logout(request: Request, response: Response, o: Container = Depends(office)):
    if token := request.cookies.get(COOKIE):
        await o.accounts.remove_login(token_hash(token))
    response.delete_cookie(COOKIE)
    return {"ok": True}
