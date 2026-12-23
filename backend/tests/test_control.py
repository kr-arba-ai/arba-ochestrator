"""통제 기능: 전체 멈춤, 자동 정지, 한도, 반복 업무, 내려받기."""
import asyncio
import csv
import datetime as dt
import io

import pytest

from agent_office.container import Container
from agent_office.domain.plan import PlanError
from agent_office.domain.schedule import already_passed, is_due
from agent_office.engine.errors import Conflict

from .helpers import ACTOR, finished, pending, statuses, until

SLOW = {"id": "a", "agent": "worker-a", "instruction": "[느림:30]"}
FAIL = {"id": "a", "agent": "worker-a", "instruction": "[실패]"}
MONDAY = dt.datetime(2026, 12, 21, 9, 5)


async def is_running(office, task):
    return (await statuses(office, task))["a"] == "running"


async def test_halt_stops_work_blocks_new_work_and_survives_restart(config, office):
    working = await office.service.start("작업", [SLOW], ACTOR)
    waiting = await office.service.start("결재 대기", [{"id": "a", "agent": "worker-b", "approval": True}], ACTOR)
    await until(lambda: is_running(office, working))
    await pending(office)
    assert await office.service.halt("김", "점검") == 2
    for task in (working, waiting):
        run = await office.runs.get(task)
        assert run["status"] == "paused" and "전체 멈춤" in run["error"]
    with pytest.raises(Conflict):
        await office.service.start("새 일", [SLOW], ACTOR)
    with pytest.raises(Conflict):
        await office.service.resume(working)
    await office.close()

    again = Container(config)
    await again.open()
    try:
        assert again.service.halted["reason"] == "점검" and not again.service.executors
        await again.service.release()
        await again.service.resume(waiting)
        [request] = await pending(again)
        await until(lambda: asyncio.sleep(0, request["id"] in again.desk.waiting))
        await again.desk.decide(request["id"], True, ACTOR)
        assert (await finished(again, waiting))["status"] == "done"
    finally:
        await again.close()
        await office.db.open()


async def test_halt_during_start_does_not_leave_work_running(office):
    starting = asyncio.create_task(office.service.start("동시에", [SLOW], ACTOR))
    await asyncio.sleep(0.005)
    await office.service.halt("김", "")
    try:
        task = await starting
    except Conflict:
        return
    assert (await office.runs.get(task))["status"] == "paused" and not office.service.executors


async def test_agent_is_held_after_repeated_failures(office):
    await office.settings.set_own("safety", {"hold_after": 2})
    for _ in range(2):
        await finished(office, await office.service.start("실패", [FAIL], ACTOR))
    worker = await office.workers.get("worker-a")
    assert "2번 연달아" in worker["hold_reason"] and not (await office.registry.health(worker))["ok"]
    with pytest.raises(PlanError):
        await office.service.start("또", [FAIL], ACTOR)
    assert await office.workers.release("worker-a") and not await office.workers.release("worker-a")
    # 풀어 준 뒤의 첫 실패는 예전 실패와 합쳐 세지 않는다
    await finished(office, await office.service.start("한 번", [FAIL], ACTOR))
    assert not (await office.workers.get("worker-a"))["hold_reason"]


async def test_agent_monthly_limit(office):
    worker = await office.workers.get("worker-a")
    await office.workers.save({**worker, "monthly_usd": 0.001})
    step = {"id": "a", "agent": "worker-a"}
    assert (await finished(office, await office.service.start("첫 일", [step], ACTOR)))["status"] == "done"
    blocked = await finished(office, await office.service.start("둘째 일", [step], ACTOR))
    assert blocked["status"] == "failed" and "한도" in blocked["error"]
    assert (await finished(office, await office.service.start("다른 사람", [{"id": "a", "agent": "worker-b"}], ACTOR)))["status"] == "done"


def test_schedule_times():
    s = {"enabled": True, "days": [0], "at_time": "09:00", "last_date": None}
    assert is_due(s, MONDAY)
    assert not is_due(s, MONDAY.replace(hour=8)) and not is_due(s, MONDAY.replace(hour=10)) and not is_due(s, MONDAY + dt.timedelta(days=1))
    assert not is_due({**s, "last_date": MONDAY.date()}, MONDAY) and not is_due({**s, "enabled": False}, MONDAY)
    assert already_passed("09:00", MONDAY) == MONDAY.date() and already_passed("09:30", MONDAY) is None


async def test_schedule_starts_once_a_day(client):
    body = {"name": "아침 점검", "goal": "점검", "steps": [{"id": "a", "agent": "worker-a"}], "days": [0], "at_time": "09:00"}
    made = await client.post("/api/schedules", json=body)
    assert made.status_code == 201
    office, schedule_id = client.office, made.json()["id"]
    await office.db.execute("UPDATE office.schedules SET last_date=NULL")
    await office.scheduler.tick(MONDAY)
    await office.scheduler.tick(MONDAY)
    schedule = await office.schedules.get(schedule_id)
    assert (await finished(office, schedule["last_task_id"]))["requested_by"] == "local"
    assert len(await office.runs.list()) == 1
    await office.service.halt("김", "")
    await office.scheduler.tick(MONDAY + dt.timedelta(days=7))
    assert "전체 멈춤" in (await office.schedules.get(schedule_id))["last_error"]
    assert (await client.post("/api/schedules", json={**body, "days": [7]})).status_code == 400
    assert (await client.delete(f"/api/schedules/{schedule_id}")).status_code == 200


async def test_exports(client):
    await client.put("/api/agents/worker-a", json={"name": "=1+1", "owner": "박 팀장", "monthly_usd": 3})
    task = await client.office.service.start("도구", [{"id": "a", "agent": "worker-a", "instruction": "[도구:run_command]"}], ACTOR)
    [request] = await pending(client.office)
    await client.post(f"/api/approvals/{request['id']}/decision", json={"approved": True})
    await finished(client.office, task)

    async def rows(name):
        response = await client.get(f"/api/export/{name}")
        assert response.status_code == 200 and "attachment" in response.headers["content-disposition"]
        return list(csv.reader(io.StringIO(response.content.decode("utf-8-sig"))))
    agents = await rows("agents")
    first = next(r for r in agents if r[0] == "worker-a")
    assert first[1] == "'=1+1" and "박 팀장" in first and "3.0" in first
    tools = await rows("tools")
    assert {"사용", "결재 요청", "결재 결과"} <= {r[6] for r in tools} and all(r[1] == "kim" for r in tools[1:])
    assert "export.agents" in {r[2] for r in await rows("audit")}
    assert (await client.get("/api/export/agents", params={"format": "json"})).json()[0]["id"]


async def test_control_api_and_insights(client):
    assert (await client.get("/api/control")).json() == {"halt": None}
    assert (await client.post("/api/control/halt", json={"reason": "점검"})).json()["halt"]["reason"] == "점검"
    assert (await client.post("/api/runs", json={"goal": "x", "steps": [{"id": "a", "agent": "worker-a"}]})).status_code == 409
    assert (await client.post("/api/plans", json={"goal": "x"})).status_code == 409
    assert (await client.post("/api/control/release")).status_code == 200
    created = await client.post("/api/runs", json={"goal": "x", "steps": [{"id": "a", "agent": "worker-a"}]})
    await finished(client.office, created.json()["id"])
    data = (await client.get("/api/insights")).json()
    assert data["teams"][0]["calls"] == 1 and data["approvals"]["approved"] == 0
    assert (await client.put("/api/admin/rules", json={"hold_after": 3})).json()["hold_after"] == 3


async def test_planning_is_recorded_limited_and_stopped_by_halt(client, monkeypatch):
    office = client.office
    await office.settings.set_shared("planner_worker", "worker-a")
    await client.post("/api/plans", json={"goal": "계획"})
    [call] = await office.calls.of_task("plan")
    assert call["worker_id"] == "worker-a" and call["cost_usd"]
    await office.workers.save({**await office.workers.get("worker-a"), "monthly_usd": 0.0001})
    blocked = await client.post("/api/plans", json={"goal": "계획"})
    assert blocked.status_code == 400 and "한도" in blocked.json()["detail"]

    async def slow(*_):
        await asyncio.sleep(30)
    monkeypatch.setattr(office.planner, "propose", slow)
    request = asyncio.create_task(client.post("/api/plans", json={"goal": "계획"}))
    await until(lambda: asyncio.sleep(0, office.service.planning))
    await client.post("/api/control/halt", json={})
    assert (await asyncio.wait_for(request, 3)).status_code == 409
