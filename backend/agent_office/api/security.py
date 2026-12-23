"""로그인과 권한. 역할: viewer(보기) < operator(업무 지시·결재) < admin(구성원·정책·계정)."""
import asyncio
import hashlib
import hmac
import os
import secrets
import time
from collections import defaultdict

from fastapi import Depends, HTTPException, Request

from ..container import Container

COOKIE = "agent_office_login"
LOGIN_HOURS = 12
RANK = {"viewer": 0, "operator": 1, "admin": 2}
LOCAL_USER = {"id": 0, "login": "local", "name": "이 PC 사용자", "role": "admin"}
MAX_FAILURES, FAILURE_WINDOW = 5, 300


def office(request: Request) -> Container:
    return request.app.state.office


def hash_password(password: str) -> str:
    salt = os.urandom(16)
    return f"{salt.hex()}${hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1).hex()}"


def check_password(password: str, stored: str) -> bool:
    salt, digest = stored.split("$")
    return hmac.compare_digest(hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), n=2**14, r=8, p=1).hex(), digest)


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def from_outside(request: Request, o: Container) -> bool:
    """tailscale serve 는 이 PC 안에서 요청을 넘겨주므로 접속 주소만으로는 구별되지 않는다. 넘겨받은 요청에 붙는 머리말로 가린다."""
    return "x-forwarded-for" in request.headers or request.url.hostname == o.config.tailscale_host


def local_user(request: Request, o: Container) -> dict:
    """로그인 없는 모드의 사용자. 테일스케일로 온 요청은 테일스케일이 확인해 준 계정이 허용 목록에 있어야 한다."""
    if not from_outside(request, o):
        return LOCAL_USER
    if request.headers.get("tailscale-user-login", "").lower() not in o.config.tailscale_users:
        raise HTTPException(403, "이 테일스케일 계정은 들어올 수 없습니다 (.env 의 TAILSCALE_USERS)")
    return {**LOCAL_USER, "name": "테일스케일 사용자"}


async def current_user(request: Request, o: Container = Depends(office)) -> dict:
    if o.config.auth_mode == "local":
        return local_user(request, o)
    token = request.cookies.get(COOKIE)
    user = await o.accounts.user_of_token(token_hash(token)) if token else None
    if not user:
        raise HTTPException(401, "로그인이 필요합니다")
    return user


def _at_least(role: str):
    async def check(user: dict = Depends(current_user)) -> dict:
        if RANK[user["role"]] < RANK[role]:
            raise HTTPException(403, "이 일을 할 권한이 없습니다")
        return user
    return check


Viewer, Operator, Admin = Depends(current_user), Depends(_at_least("operator")), Depends(_at_least("admin"))


class LoginGate:
    """비밀번호 대입을 늦춘다: 같은 아이디로 5분 안에 5번 틀리면 잠시 막는다."""

    def __init__(self):
        self.failures: dict[str, list[float]] = defaultdict(list)
        self.dummy = hash_password(secrets.token_hex(8))

    async def login(self, o: Container, login: str, password: str) -> tuple[dict, str]:
        recent = self.failures[login] = [t for t in self.failures[login] if time.monotonic() - t < FAILURE_WINDOW]
        if len(recent) >= MAX_FAILURES:
            raise HTTPException(429, "로그인을 너무 많이 시도했습니다. 5분 뒤에 다시 해 주세요")
        user = await o.accounts.by_login(login)
        # 없는 아이디도 같은 시간이 걸리게 해서 아이디가 있는지 알 수 없게 한다
        good = await asyncio.to_thread(check_password, password, user["password_hash"] if user else self.dummy)
        if not (user and good and user["active"]):
            recent.append(time.monotonic())
            raise HTTPException(401, "아이디나 비밀번호가 맞지 않습니다")
        self.failures.pop(login, None)
        token = secrets.token_urlsafe(32)
        await o.accounts.add_login(token_hash(token), user["id"], LOGIN_HOURS)
        return {k: user[k] for k in ("id", "login", "name", "role")}, token
