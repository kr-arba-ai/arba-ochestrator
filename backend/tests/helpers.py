import asyncio

ACTOR = {"login": "kim", "name": "김", "role": "operator"}


async def until(check, timeout: float = 8):
    """check() 가 참 같은 값을 돌려줄 때까지 기다린다."""
    async with asyncio.timeout(timeout):
        while not (value := await check()):
            await asyncio.sleep(0.02)
    return value


async def finished(office, task_id: str, timeout: float = 15) -> dict:
    async def check():
        run = await office.runs.get(task_id)
        return run if run["status"] not in ("running", "waiting_approval") and task_id not in office.service.executors else None
    return await until(check, timeout)


async def statuses(office, task_id: str) -> dict[str, str]:
    return {s["id"]: s["status"] for s in await office.runs.steps(task_id)}


async def pending(office, count: int = 1) -> list[dict]:
    async def check():
        rows = await office.approvals.list("pending")
        return rows if len(rows) >= count else None
    return await until(check)
