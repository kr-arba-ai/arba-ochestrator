import asyncio

import pytest

from agent_office.container import Container
from agent_office.domain.plan import PlanError
from agent_office.engine.errors import Conflict

from .helpers import ACTOR, finished, pending, statuses, until


async def kinds_of(office, task_id):
    return [e["kind"] for e in await office.events.of_task(task_id)]


async def test_steps_run_in_order_and_results_are_kept(office):
    task = await office.service.start("보고서", [
        {"id": "a", "agent": "worker-a", "instruction": "[파일:a.py]", "touches": ["a.py"]},
        {"id": "b", "agent": "worker-b", "instruction": "검토", "readonly": True}], ACTOR)
    run = await finished(office, task)
    assert run["status"] == "done" and run["cost_usd"] == pytest.approx(0.002)
    steps = await office.runs.steps(task)
    assert [s["status"] for s in steps] == ["done", "done"] and "맡은 일을 마쳤습니다" in steps[0]["result"]
    assert steps[0]["finished_at"] <= steps[1]["started_at"]
    second_prompt = (await office.calls.of_task(task))[1]["prompt"]
    assert "worker-a 의 결과" in second_prompt and "맡은 일을 마쳤습니다" in second_prompt
    assert await office.db.value("SELECT status FROM tasks WHERE id=$1", task) == "done"


async def test_independent_steps_overlap_and_join_waits(office):
    task = await office.service.start("동시", [
        {"id": "a", "agent": "worker-a", "after": [], "readonly": True, "instruction": "[느림:0.6]"},
        {"id": "b", "agent": "worker-b", "after": [], "readonly": True, "instruction": "[느림:0.6]"},
        {"id": "c", "agent": "worker-c", "after": ["a", "b"], "readonly": True}], ACTOR)
    await finished(office, task)
    a, b, c = await office.runs.steps(task)
    assert a["started_at"] < b["finished_at"] and b["started_at"] < a["finished_at"]
    assert c["started_at"] >= max(a["finished_at"], b["finished_at"])


async def test_same_agent_in_two_runs_queues(office):
    step = [{"id": "a", "agent": "worker-a", "readonly": True, "instruction": "[느림:0.5]"}]
    first = await office.service.start("하나", step, ACTOR)
    await until(lambda: running(office, first))
    second = await office.service.start("둘", step, ACTOR)
    await finished(office, first)
    await finished(office, second)
    assert "queued" in await kinds_of(office, second)
    assert (await office.runs.steps(first))[0]["finished_at"] <= (await office.runs.steps(second))[0]["started_at"]


async def has_status(office, task_id, status):
    return (await office.runs.get(task_id))["status"] == status


async def running(office, task_id):
    return "running" in (await statuses(office, task_id)).values()


async def test_failure_skips_the_rest_and_resume_continues(office):
    task = await office.service.start("실패", [
        {"id": "a", "agent": "worker-a", "readonly": True}, {"id": "b", "agent": "worker-b", "instruction": "[실패]", "readonly": True},
        {"id": "c", "agent": "worker-c", "readonly": True}], ACTOR)
    assert (await finished(office, task))["status"] == "failed"
    assert await statuses(office, task) == {"a": "done", "b": "failed", "c": "skipped"}
    await office.db.execute("UPDATE office.run_steps SET spec = spec || '{\"instruction\": \"\"}' WHERE step_id='b'")
    first_done = (await office.runs.steps(task))[0]["finished_at"]
    await office.service.resume(task)
    assert (await finished(office, task))["status"] == "done"
    assert (await office.runs.steps(task))[0]["finished_at"] == first_done


async def test_missing_file_is_retried_then_fails(office):
    retry = await office.service.start("재시도", [{"id": "a", "agent": "worker-a", "instruction": "[파일:x.py] [한번실패]", "touches": ["x.py"]}], ACTOR)
    assert (await finished(office, retry))["status"] == "done"
    assert (await office.runs.steps(retry))[0]["attempt"] == 2
    never = await office.service.start("안 만듦", [{"id": "a", "agent": "worker-a", "touches": ["y.py"], "max_retries": 1}], ACTOR)
    assert "y.py" in (await finished(office, never))["error"]


async def test_verify_command_decides(office):
    def plan(code):
        return [{"id": "a", "agent": "worker-a", "touches": ["ok.py"], "instruction": "[파일:ok.py]", "max_retries": 0,
                 "verify": {"argv": ["python", "-c", code]}}]
    good = await office.service.start("통과", plan("import ok"), ACTOR)
    bad = await office.service.start("불통과", plan("raise SystemExit(3)"), ACTOR)
    assert (await finished(office, good))["status"] == "done"
    assert "종료 코드 3" in (await finished(office, bad))["error"]


async def test_tool_approval_waits_and_updates_status(office):
    task = await office.service.start("도구", [{"id": "a", "agent": "worker-a", "readonly": True, "instruction": "[도구:run_command]"}], ACTOR)
    [request] = await pending(office)
    assert request["detail"] == "python main.py"
    await until(lambda: has_status(office, task, "waiting_approval"))
    results = await asyncio.gather(*(office.desk.decide(request["id"], True, ACTOR) for _ in range(2)), return_exceptions=True)
    assert sum(isinstance(r, Conflict) for r in results) == 1
    assert (await finished(office, task))["status"] == "done"


async def test_rejected_step_fails(office):
    task = await office.service.start("반려", [{"id": "a", "agent": "worker-a", "approval": True}], ACTOR)
    [request] = await pending(office)
    await office.desk.decide(request["id"], False, ACTOR, "다시 검토")
    assert "반려" in (await finished(office, task))["error"]


async def test_self_approval_can_be_forbidden(office):
    await office.settings.set_own("approval_rules", {"forbid_self": True})
    task = await office.service.start("규칙", [{"id": "a", "agent": "worker-a", "approval": True}], ACTOR)
    [request] = await pending(office)
    with pytest.raises(Conflict):
        await office.desk.decide(request["id"], True, ACTOR)
    await office.desk.decide(request["id"], True, {"login": "lee", "name": "이"})
    assert (await finished(office, task))["status"] == "done"


async def test_cancel_stops_everything(office):
    task = await office.service.start("취소", [{"id": "a", "agent": "worker-a", "instruction": "[느림:30]"}, {"id": "b", "agent": "worker-b"}], ACTOR)
    await until(lambda: running(office, task))
    await office.service.cancel(task)
    assert (await office.runs.get(task))["status"] == "cancelled"
    assert await statuses(office, task) == {"a": "cancelled", "b": "skipped"}


async def test_restart_keeps_approvals_and_pauses_running_work(config, office):
    waiting = await office.service.start("결재 대기", [{"id": "a", "agent": "worker-a", "approval": True}], ACTOR)
    [request] = await pending(office)
    working = await office.service.start("작업 중", [{"id": "a", "agent": "worker-b", "instruction": "[느림:1]", "readonly": True}], ACTOR)
    await until(lambda: running(office, working))
    await office.close()

    again = Container(config)
    await again.open()
    try:
        assert (await again.runs.get(working))["status"] == "paused"
        assert [a["id"] for a in await again.approvals.list("pending")] == [request["id"]]
        await until(lambda: ready(again, request["id"]))
        await again.desk.decide(request["id"], True, ACTOR)
        assert (await finished(again, waiting))["status"] == "done"
        await again.service.resume(working)
        assert (await finished(again, working))["status"] == "done"
    finally:
        await again.close()
        await office.db.open()   # 뒷정리에서 다시 닫을 수 있게


async def ready(office, approval_id):
    return approval_id in office.desk.waiting


async def test_second_server_is_refused(config, office):
    other = Container(config)
    with pytest.raises(RuntimeError, match="이미 켜져"):
        await other.open()


async def test_bad_requests_create_nothing(office):
    await office.workers.save({**await office.workers.get("worker-c"), "enabled": False})
    for steps in ([{"agent": "nobody"}], [{"agent": "worker-c"}], []):
        with pytest.raises(PlanError):
            await office.service.start("목표", steps, ACTOR)
    assert await office.runs.list() == []


async def test_monthly_budget_blocks(office):
    await office.settings.set_own("budget", {"monthly_usd": 0.0015})
    task = await office.service.start("예산", [{"id": "a", "agent": "worker-a"}, {"id": "b", "agent": "worker-b"}, {"id": "c", "agent": "worker-c"}], ACTOR)
    assert "이번 달 예산" in (await finished(office, task))["error"]
    assert (await statuses(office, task))["b"] == "done"


async def test_continue_copies_the_folder(office):
    first = await office.service.start("처음", [{"id": "a", "agent": "worker-a", "instruction": "[파일:a.py]", "touches": ["a.py"]}], ACTOR)
    await finished(office, first)
    second = await office.service.start("이어서", [{"id": "a", "agent": "worker-a"}], ACTOR, continue_from=first)
    await finished(office, second)
    assert "a.py" in [f["path"] for f in office.workspaces.files(office.workspaces.find(second))]
    assert "사용자 추가 지시" not in (office.workspaces.find(first) / "NOTES.md").read_text(encoding="utf-8")


async def test_same_tool_request_is_remembered_only_when_chosen(office):
    run, step = {"id": "none", "requested_by": "kim"}, {"id": "a", "agent": "worker-a"}
    task = await office.service.start("기억", [{"id": "a", "agent": "worker-a"}], ACTOR)
    await finished(office, task)
    run["id"], args = task, {"argv": ["python", "x.py"]}
    for remember in (False, True):
        asking = asyncio.create_task(office.desk.ask_tool(run, step, "run_command", args, 5))
        [request] = await pending(office)
        await office.desk.decide(request["id"], True, ACTOR, remember=remember)
        assert await asking
    again = {"argv": ["python", "x.py", "다른 값"]}
    assert await office.desk.ask_tool(run, step, "run_command", again, 5) and not await office.approvals.list("pending")
    other = asyncio.create_task(office.desk.ask_tool(run, step, "run_command", {"argv": ["python", "y.py"]}, 5))
    [request] = await pending(office)
    await office.desk.decide(request["id"], False, ACTOR, remember=True)
    assert not await other


async def test_prompt_explains_masks_and_verify(office):
    task = await office.service.start("010-9876-1234 로 연락", [{"id": "a", "agent": "worker-a", "verify": {"argv": ["python", "--version"], "regex": "Python 3"}}], ACTOR)
    await finished(office, task)
    prompt = (await office.calls.of_task(task))[0]["prompt"]
    assert "가린 자리" in prompt and "`python --version` 로 자동 확인" in prompt and "`Python 3`" in prompt
    assert "guard" in await kinds_of(office, task)
