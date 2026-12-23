"""시험은 이름이 _test 로 끝나는 별도 DB 에서만 돈다. 시험마다 표를 비우고 다시 만든다."""
import os
from pathlib import Path

import asyncpg
import httpx
import pytest

from agent_office.app import create_app
from agent_office.config import Settings
from agent_office.container import Container

URL = os.getenv("TEST_DATABASE_URL", "postgresql://postgres@127.0.0.1:55432/office_test")
MOCKS = [("worker-a", "가"), ("worker-b", "나"), ("worker-c", "다")]


@pytest.fixture
async def config(tmp_path: Path) -> Settings:
    if not URL.rsplit("/", 1)[-1].endswith("_test"):
        raise RuntimeError("시험용 DB 이름은 _test 로 끝나야 합니다")
    conn = await asyncpg.connect(URL)
    await conn.execute("DROP SCHEMA IF EXISTS office CASCADE; DROP SCHEMA public CASCADE; CREATE SCHEMA public")
    await conn.close()
    return Settings(database_url=URL, workspaces_dir=tmp_path / "work", legacy_workspaces_dir=tmp_path / "old", enable_mock=True,
                    frontend_dist=tmp_path / "dist")


async def hire(office: Container) -> None:
    for worker_id, name in MOCKS:
        await office.workers.save({"id": worker_id, "kind": "mock", "name": name, "role": "", "enabled": True, "config": {}})


@pytest.fixture
async def office(config):
    o = Container(config)
    await o.open()
    await hire(o)
    yield o
    await o.close()


@pytest.fixture
async def client(config):
    app = create_app(config)
    async with app.router.lifespan_context(app):
        await hire(app.state.office)
        transport = httpx.ASGITransport(app=app, client=("127.0.0.1", 5000))
        async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1", headers={"x-agent-office": "1"}) as c:
            c.office = app.state.office
            yield c
