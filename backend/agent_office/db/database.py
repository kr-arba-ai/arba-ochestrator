"""Postgres 연결. asyncpg 를 쓰는 이유: 윈도우에서 CLI 하위 프로세스가 필요로 하는 이벤트 루프(Proactor)와 함께 쓸 수 있다."""
import json
from pathlib import Path

import asyncpg

MIGRATIONS = Path(__file__).parent / "migrations"
MIGRATION_LOCK = 742_001
ENGINE_LOCK = 742_002


async def _init_connection(conn: asyncpg.Connection) -> None:
    dumps = lambda v: json.dumps(v, ensure_ascii=False, default=str)
    await conn.set_type_codec("jsonb", encoder=dumps, decoder=json.loads, schema="pg_catalog")


class Database:
    def __init__(self, url: str):
        self.url = url
        self.pool: asyncpg.Pool | None = None
        self._engine_conn: asyncpg.Connection | None = None

    async def open(self) -> None:
        self.pool = await asyncpg.create_pool(self.url, min_size=1, max_size=8, init=_init_connection,
                                              server_settings={"application_name": "agent-office"})
        await self._migrate()

    async def close(self) -> None:
        if self._engine_conn:
            await self._engine_conn.close()
            self._engine_conn = None
        if self.pool:
            await self.pool.close()

    async def claim_engine(self) -> bool:
        """실행 엔진은 DB 하나에 한 서버만 돌린다. 둘이 같은 업무를 이어받아 두 번 실행하는 일을 막는다."""
        self._engine_conn = await asyncpg.connect(self.url, server_settings={"application_name": "agent-office-engine"})
        return await self._engine_conn.fetchval("SELECT pg_try_advisory_lock($1)", ENGINE_LOCK)

    async def fetch(self, sql: str, *args) -> list[dict]:
        return [dict(r) for r in await self.pool.fetch(sql, *args)]

    async def row(self, sql: str, *args) -> dict | None:
        r = await self.pool.fetchrow(sql, *args)
        return dict(r) if r else None

    async def value(self, sql: str, *args):
        return await self.pool.fetchval(sql, *args)

    async def execute(self, sql: str, *args) -> int:
        """실행하고 영향받은 행 수를 돌려준다."""
        tail = (await self.pool.execute(sql, *args)).split()[-1]
        return int(tail) if tail.isdigit() else 0

    def transaction(self):
        return _Transaction(self.pool)

    async def _migrate(self) -> None:
        async with self.pool.acquire() as conn, conn.transaction():
            await conn.execute("SELECT pg_advisory_xact_lock($1)", MIGRATION_LOCK)
            await conn.execute("CREATE SCHEMA IF NOT EXISTS office")
            await conn.execute("CREATE TABLE IF NOT EXISTS office.migrations (name TEXT PRIMARY KEY, ts TIMESTAMPTZ NOT NULL DEFAULT now())")
            done = {r["name"] for r in await conn.fetch("SELECT name FROM office.migrations")}
            for f in sorted(MIGRATIONS.glob("*.sql")):
                if f.name not in done:
                    await conn.execute(f.read_text(encoding="utf-8"))
                    await conn.execute("INSERT INTO office.migrations(name) VALUES ($1)", f.name)


class _Transaction:
    """async with db.transaction() as conn: ... 한 연결·한 트랜잭션."""

    def __init__(self, pool: asyncpg.Pool):
        self.pool = pool

    async def __aenter__(self) -> asyncpg.Connection:
        self.conn = await self.pool.acquire()
        self.tx = self.conn.transaction()
        await self.tx.start()
        return self.conn

    async def __aexit__(self, exc_type, *_):
        try:
            await (self.tx.rollback() if exc_type else self.tx.commit())
        finally:
            await self.pool.release(self.conn)
