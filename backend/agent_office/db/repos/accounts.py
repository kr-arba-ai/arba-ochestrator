"""사용자 계정, 로그인, 감사 기록."""
from __future__ import annotations

from ..database import Database

PUBLIC = "id, login, name, role, active, created_at"


class AccountRepo:
    def __init__(self, db: Database):
        self.db = db

    async def list(self) -> list[dict]:
        return await self.db.fetch(f"SELECT {PUBLIC} FROM office.users ORDER BY id")

    async def count_admins(self) -> int:
        return await self.db.value("SELECT count(*) FROM office.users WHERE role='admin' AND active")

    async def by_login(self, login: str) -> dict | None:
        return await self.db.row("SELECT * FROM office.users WHERE login=$1", login)

    async def create(self, login: str, name: str, role: str, password_hash: str) -> dict | None:
        """이미 있는 아이디면 None."""
        return await self.db.row(
            f"INSERT INTO office.users(login, name, role, password_hash) VALUES ($1,$2,$3,$4) ON CONFLICT (login) DO NOTHING RETURNING {PUBLIC}",
            login, name, role, password_hash)

    async def update(self, user_id: int, *, name=None, role=None, active=None, password_hash=None) -> dict | None:
        """바꾼 뒤에도 관리자가 한 명은 남아야 한다. 어기면 LookupError."""
        async with self.db.transaction() as c:
            await c.execute("LOCK TABLE office.users IN SHARE ROW EXCLUSIVE MODE")
            row = await c.fetchrow(
                f"""UPDATE office.users SET name=COALESCE($2,name), role=COALESCE($3,role), active=COALESCE($4,active),
                       password_hash=COALESCE($5,password_hash) WHERE id=$1 RETURNING {PUBLIC}""", user_id, name, role, active, password_hash)
            if row and not await c.fetchval("SELECT count(*) FROM office.users WHERE role='admin' AND active"):
                raise LookupError("관리자가 한 명은 있어야 합니다")
            if row and (password_hash or active is False):   # 비밀번호를 바꾸거나 막으면 기존 로그인을 모두 끊는다
                await c.execute("DELETE FROM office.logins WHERE user_id=$1", user_id)
            return dict(row) if row else None

    async def add_login(self, token_hash: str, user_id: int, hours: int) -> None:
        await self.db.execute("DELETE FROM office.logins WHERE expires_at < now()")
        await self.db.execute("INSERT INTO office.logins VALUES ($1,$2, now() + make_interval(hours => $3))", token_hash, user_id, hours)

    async def user_of_token(self, token_hash: str) -> dict | None:
        return await self.db.row(
            """SELECT u.id, u.login, u.name, u.role FROM office.logins l JOIN office.users u ON u.id = l.user_id
               WHERE l.token_hash=$1 AND l.expires_at > now() AND u.active""", token_hash)

    async def remove_login(self, token_hash: str) -> None:
        await self.db.execute("DELETE FROM office.logins WHERE token_hash=$1", token_hash)


class AuditRepo:
    def __init__(self, db: Database):
        self.db = db

    async def add(self, actor: str, action: str, target: str = "", detail: dict | None = None) -> None:
        await self.db.execute("INSERT INTO office.audit(actor, action, target, detail) VALUES ($1,$2,$3,$4)", actor, action, target, detail or {})

    async def since(self, days: int) -> list[dict]:
        return await self.db.fetch("SELECT * FROM office.audit WHERE ts >= current_date - ($1::int - 1) ORDER BY id", days)

    async def list(self, before: int = 0, action: str = "", limit: int = 100) -> list[dict]:
        return await self.db.fetch(
            "SELECT * FROM office.audit WHERE ($1 = 0 OR id < $1) AND ($2 = '' OR action LIKE $2 || '%') ORDER BY id DESC LIMIT $3", before, action, limit)
