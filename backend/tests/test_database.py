"""DB 가 스스로 지키는 규칙."""
import asyncpg
import pytest

from agent_office.db.database import MIGRATIONS

from .helpers import ACTOR, finished


async def test_audit_is_append_only(office):
    await office.audit.add("kim", "run.start")
    for sql in ("UPDATE office.audit SET actor='x'", "DELETE FROM office.audit", "TRUNCATE office.audit"):
        with pytest.raises(asyncpg.RaiseError, match="감사 기록"):
            await office.db.execute(sql)
    assert (await office.audit.list())[0]["actor"] == "kim"


async def test_bad_values_are_refused(office):
    task = await office.service.start("업무", [{"id": "a", "agent": "worker-a"}], ACTOR)
    await finished(office, task)
    for sql in ("UPDATE office.runs SET status='끝'", "UPDATE office.run_steps SET status='끝'"):
        with pytest.raises(asyncpg.CheckViolationError):
            await office.db.execute(sql)
    with pytest.raises(asyncpg.ForeignKeyViolationError):
        await office.db.execute("DELETE FROM tasks WHERE id=$1", task)


async def test_profile_goes_with_the_agent(office):
    """이전 버전은 workers 만 지운다."""
    await office.workers.move("worker-a", "품질팀")
    await office.db.execute("DELETE FROM workers WHERE id='worker-a'")
    assert not await office.db.value("SELECT count(*) FROM office.agent_profiles WHERE worker_id='worker-a'")


async def test_only_long_dead_old_tasks_are_closed(office):
    await office.db.execute("""INSERT INTO tasks(id, goal, status, created_at) VALUES
        ('dead', 'x', 'running', now() - interval '3 days'), ('busy', 'x', 'running', now() - interval '3 days'), ('new', 'x', 'running', now())""")
    await office.db.execute("INSERT INTO events(task_id, agent, kind, data) VALUES ('busy', 'a', 'message', '{}')")
    sql = (MIGRATIONS / "004_integrity.sql").read_text(encoding="utf-8")
    await office.db.execute(sql[sql.index("UPDATE public.tasks"):sql.index("-- 2.")])
    rows = {r["id"]: r["status"] for r in await office.db.fetch("SELECT id, status FROM tasks")}
    assert rows == {"dead": "failed", "busy": "running", "new": "running"}
