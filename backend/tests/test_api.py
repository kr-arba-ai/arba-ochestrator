import asyncio
import json

import httpx
import pytest

from agent_office.app import create_app
from agent_office.config import Settings
from agent_office.domain.policy import Policy
from agent_office.engine.workspace import Workspaces
from agent_office.providers.base import Job

from .helpers import finished, pending

STEP = {"id": "a", "agent": "worker-a", "readonly": True}


async def test_run_lifecycle_over_http(client):
    created = await client.post("/api/runs", json={"goal": "안녕", "steps": [STEP]})
    assert created.status_code == 201
    task = created.json()["id"]
    await finished(client.office, task)
    detail = (await client.get(f"/api/runs/{task}")).json()
    assert detail["status"] == "done" and detail["steps"][0]["result"] and "prompt" not in detail["calls"][0]
    call = (await client.get(f"/api/runs/{task}/calls/{detail['calls'][0]['id']}")).json()
    assert "[전체 목표]\n안녕" in call["prompt"]
    assert [r["id"] for r in (await client.get("/api/runs", params={"q": "안녕"})).json()] == [task]
    actions = [a["action"] for a in (await client.get("/api/admin/audit")).json()]
    assert actions == ["run.start"]


async def test_personal_data_is_never_stored(client):
    task = (await client.post("/api/runs", json={"goal": "010-9876-1234 로 연락", "steps": [{**STEP, "instruction": "a@b.co 에게"}]})).json()["id"]
    await finished(client.office, task)
    dump = json.dumps([await client.office.db.fetch(f"SELECT * FROM {t}") for t in ("tasks", "events", "calls", "office.run_steps")], default=str, ensure_ascii=False)
    assert "010-9876" not in dump and "a@b.co" not in dump and "<<KR_PHONE:" in dump


async def test_requests_from_other_sites_are_refused(client):
    assert (await client.post("/api/runs", json={}, headers={"x-agent-office": ""})).status_code in (403, 422)
    async with httpx.AsyncClient(transport=client._transport, base_url="http://127.0.0.1") as plain:
        assert (await plain.post("/api/runs", content="{}")).status_code == 403
    assert (await client.get("/api/health", headers={"host": "evil.example"})).status_code == 421


async def test_files_cannot_escape_the_workspace(client):
    task = (await client.post("/api/runs", json={"goal": "파일", "steps": [STEP]})).json()["id"]
    await finished(client.office, task)
    folder = client.office.workspaces.find(task)
    (folder / ".env").write_text("X=1", encoding="utf-8")
    assert ".env" not in [f["path"] for f in (await client.get(f"/api/runs/{task}/files")).json()]
    for path in ("../../x", ".env", "C:/Windows/win.ini"):
        assert (await client.get(f"/api/runs/{task}/file", params={"path": path})).status_code == 400
    assert "업무 노트" in (await client.get(f"/api/runs/{task}/file", params={"path": "NOTES.md"})).json()["text"]


async def test_legacy_runs_are_readable_but_not_controllable(client):
    db = client.office.db
    await db.execute("INSERT INTO tasks(id, goal, status, created_at) VALUES ('old1', '옛 업무', 'running', now() - interval '1 day')")
    await client.office.events.add("old1", "supervisor", "handoff", {"to": "worker-a", "instruction": "일"})
    await client.office.events.add("old1", "worker-a", "message", {"text": "옛 답"})
    await db.execute("UPDATE events SET ts = now() - interval '1 day'")
    detail = (await client.get("/api/runs/old1")).json()
    assert detail["status"] == "interrupted" and detail["steps"][0]["result"] == "옛 답"
    assert (await client.post("/api/runs/old1/resume")).status_code == 409
    assert await db.value("SELECT status FROM tasks WHERE id='old1'") == "running"


async def test_approval_inbox(client):
    task = (await client.post("/api/runs", json={"goal": "결재", "steps": [{**STEP, "approval": True}]})).json()["id"]
    [row] = await pending(client.office)
    assert (await client.get("/api/office")).json()["pending_approvals"] == 1
    assert (await client.post(f"/api/approvals/{row['id']}/decision", json={"approved": True, "comment": "좋습니다"})).status_code == 200
    assert (await client.post(f"/api/approvals/{row['id']}/decision", json={"approved": False})).status_code == 409
    assert (await finished(client.office, task))["status"] == "done"
    assert (await client.get("/api/approvals")).json()[0]["comment"] == "좋습니다"


async def test_event_order_and_relay(client):
    queue = client.office.relay.subscribe()
    await asyncio.sleep(0.1)
    task = (await client.post("/api/runs", json={"goal": "중계", "steps": [STEP, {**STEP, "id": "b", "agent": "worker-b"}]})).json()["id"]
    await finished(client.office, task)
    got = []
    while not got or got[-1]["kind"] != "done":
        got.append(await asyncio.wait_for(queue.get(), 5))
    stored = (await client.get(f"/api/runs/{task}/events")).json()
    assert [e["id"] for e in got] == [e["id"] for e in stored]


async def test_agents_crud(client):
    bad = await client.post("/api/agents", json={"name": "x", "kind": "openai_api", "config": {"env_key": "DATABASE_URL"}})
    assert bad.status_code == 400
    made = (await client.post("/api/agents", json={"name": "검토자", "kind": "mock", "team": "품질팀", "look": {"hair": 2}})).json()
    assert made["team"] == "품질팀" and made["look"] == {"hair": 2}
    changed = (await client.put(f"/api/agents/{made['id']}", json={**made, "name": "새 이름"})).json()
    assert changed["name"] == "새 이름" and changed["kind"] == "mock"
    assert (await client.delete(f"/api/agents/{made['id']}")).status_code == 200
    assert (await client.get(f"/api/agents/{made['id']}")).status_code == 404


async def test_rules_and_insights(client):
    assert (await client.put("/api/admin/rules", json={"policy": {"max_parallel": 99}})).status_code == 400
    rules = (await client.put("/api/admin/rules", json={"policy": {"max_parallel": 2}, "monthly_usd": 12.5, "planner": "worker-b"})).json()
    assert (rules["policy"]["max_parallel"], rules["monthly_usd"], rules["planner"]) == (2, 12.5, "worker-b")
    task = (await client.post("/api/runs", json={"goal": "통계", "steps": [STEP]})).json()["id"]
    await finished(client.office, task)
    data = (await client.get("/api/insights?days=7")).json()
    assert len(data["days"]) == 7 and data["days"][-1]["calls"] == 1 and data["workers"][0]["name"] == "가" and data["outcomes"] == {"done": 1}


async def test_drafts(client):
    body = {"title": "초안", "goal": "목표", "steps": [STEP], "layout": {"a": [1, 2]}}
    draft = (await client.post("/api/drafts", json=body)).json()["id"]
    await client.put(f"/api/drafts/{draft}", json={**body, "title": "고침"})
    assert (await client.get(f"/api/drafts/{draft}")).json()["title"] == "고침"
    assert [d["steps"] for d in (await client.get("/api/drafts")).json()] == [1]
    assert (await client.delete(f"/api/drafts/{draft}")).status_code == 200


async def test_knowledge_search_filters_unrelated(client):
    text = "제1조(연차휴가) 1년간 80퍼센트 이상 출근한 직원에게 연차 15일을 준다.\n제2조(반차) 연차는 반일 단위로 쓸 수 있다."
    assert (await client.post("/api/knowledge/docs", json={"title": "휴가규정", "text": text})).json()["chunks"] == 2
    assert not (await client.post("/api/knowledge/docs", json={"title": "휴가규정", "text": text})).json()["changed"]
    library = client.office.library
    assert (await library.search("연차 며칠 받아?", 5, relevant_only=True))[0]["title"] == "휴가규정"
    assert (await library.search("우리 회사 연차 휴가가 며칠인지 규정을 찾아 짧게 답해줘", 5, relevant_only=True))[0]["title"] == "휴가규정"
    assert await library.search("사칙연산 파이썬 프로그램", 5, relevant_only=True) == []
    folder = client.office.config.workspaces_dir / "refs"
    folder.mkdir()
    assert [d["title"] for d in await library.copy_references(folder, "연차휴가 알려줘")] == ["휴가규정"]
    assert "연차 15일" in (folder / "references" / "휴가규정.md").read_text(encoding="utf-8")


# ---- 로그인 방식 ----
@pytest.fixture
async def locked(config):
    config.auth_mode = "password"
    app = create_app(config)
    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app, client=("127.0.0.1", 5000))
        async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1", headers={"x-agent-office": "1"}) as c:
            c.app = app
            yield c


async def test_password_mode_roles(locked):
    assert (await locked.get("/api/runs")).status_code == 401
    assert (await locked.get("/api/session")).json()["needs_setup"] is True
    admin = {"login": "boss", "name": "대표", "password": "test-password-1"}
    assert (await locked.post("/api/session/setup", json=admin)).status_code == 200
    assert (await locked.post("/api/session/setup", json={**admin, "login": "thief"})).status_code == 409
    made = await locked.post("/api/admin/users", json={"login": "guest", "name": "손님", "role": "viewer", "password": "test-password-2"})
    assert made.status_code == 201 and "password_hash" not in made.json()
    me = (await locked.get("/api/admin/users")).json()[0]["id"]
    assert (await locked.patch(f"/api/admin/users/{me}", json={"role": "viewer"})).status_code == 409

    async with httpx.AsyncClient(transport=locked._transport, base_url="http://127.0.0.1", headers={"x-agent-office": "1"}) as guest:
        assert (await guest.post("/api/session", json={"login": "guest", "password": "test-password-2"})).status_code == 200
        assert (await guest.get("/api/runs")).status_code == 200
        assert (await guest.post("/api/runs", json={"goal": "x", "steps": [STEP]})).status_code == 403
        assert (await guest.get("/api/admin/audit")).status_code == 403
        await locked.patch(f"/api/admin/users/{made.json()['id']}", json={"active": False})
        assert (await guest.get("/api/runs")).status_code == 401
    assert "test-password" not in json.dumps((await locked.get("/api/admin/audit")).json())


async def test_login_is_throttled(locked):
    codes = [(await locked.post("/api/session", json={"login": "nobody", "password": "x"})).status_code for _ in range(6)]
    assert codes == [401] * 5 + [429]


def test_local_mode_cannot_be_exposed():
    with pytest.raises(RuntimeError):
        Settings(database_url="x", host="0.0.0.0").validate()


def test_settings_only_hand_out_api_keys():
    s = Settings(database_url="x", secrets={"OPENAI_API_KEY": "k", "DATABASE_URL": "leak"})
    assert s.secret("OPENAI_API_KEY") == "k" and s.secret("DATABASE_URL") == ""


def test_continue_from_old_version_leaves_it_untouched(tmp_path):
    old = tmp_path / "old" / "t1"
    old.mkdir(parents=True)
    (old / "NOTES.md").write_text("옛 기록", encoding="utf-8")
    (old / ".env").write_text("X=1", encoding="utf-8")
    new = Workspaces(tmp_path / "work", tmp_path / "old").create("t2", "새 목표", "t1")
    assert "옛 기록" in (new / "NOTES.md").read_text(encoding="utf-8") and not (new / ".env").exists()
    assert (old / "NOTES.md").read_text(encoding="utf-8") == "옛 기록"


async def test_move_team_keeps_shared_row(client):
    shared = "SELECT to_jsonb(w) FROM workers w WHERE id='worker-a'"
    before = await client.office.workers.db.value(shared)
    moved = (await client.put("/api/agents/worker-a/team", json={"team": "품질팀"})).json()
    assert moved["team"] == "품질팀" and moved["job"] == ""
    assert await client.office.workers.db.value(shared) == before


async def test_every_preset_is_recognized_as_its_job():
    from agent_office.domain.roles import PRESETS, job_of
    assert [job_of({"role": p["role"]}) for p in PRESETS] == [p["id"] for p in PRESETS]
    assert job_of({"role": "번역 담당"}) == "custom" and job_of({"role": " "}) == ""


async def test_cli_agents_search_knowledge_only_while_working(client, tmp_path):
    await client.office.library.add("doc", "경비.md", "경비규정", "제5조(접대비) 접대비는 1인당 5만 원 이하로 한다.")

    async def ask(tool, args): return True
    async def emit(kind, data): pass
    async def same(text): return text
    job = Job("t", tmp_path, "", Policy(), True, emit, ask, client.office.library.search, same)

    async def send(key, method, **params):
        body = {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}
        return await client.post("/api/agent-tools/mcp", json=body, headers={"Authorization": f"Bearer {key}"})

    assert (await send("", "tools/list")).status_code == 401 and (await client.get("/api/agent-tools/mcp")).status_code == 405
    with client.office.door.opened(job):
        key = job.knowledge.key
        assert (await send(key, "initialize", protocolVersion="2025-03-26")).json()["result"]["protocolVersion"] == "2025-03-26"
        assert [t["name"] for t in (await send(key, "tools/list")).json()["result"]["tools"]] == ["search_knowledge"]
        found = (await send(key, "tools/call", name="search_knowledge", arguments={"query": "접대비"})).json()["result"]
        assert "5만 원" in found["content"][0]["text"] and not found["isError"]
        assert "error" in (await send(key, "tools/call", name="write_file", arguments={})).json()
    assert (await send(key, "tools/list")).status_code == 401
    blocked = Job("t", tmp_path, "", Policy({"deny_tools": ["search_knowledge"]}), True, emit, ask, client.office.library.search, same)
    with client.office.door.opened(blocked):
        assert blocked.knowledge is None


async def test_tailscale_lets_in_only_listed_accounts(client):
    config = client.office.config
    config.tailscale_host, config.tailscale_users = "pc.ts.net", ("me@x.kr",)
    for path in ("/api/session", "/api/office", "/api/runs"):
        assert (await client.get(path)).status_code == 200
        for headers in ({}, {"tailscale-user-login": "other@x.kr"}):   # 주소를 127.0.0.1 로 속여도 넘겨받은 요청이면 확인한다
            assert (await client.get(path, headers={"x-forwarded-for": "100.1.1.1", **headers})).status_code == 403
        assert (await client.get(path, headers={"x-forwarded-for": "100.1.1.1", "tailscale-user-login": "Me@x.kr"})).status_code == 200
