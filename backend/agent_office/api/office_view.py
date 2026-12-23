"""사무실 화면: 첫 상태(스냅숏)와 실시간 이벤트(SSE)."""
import asyncio
import json

from fastapi import APIRouter, Depends, Request
from fastapi.responses import StreamingResponse

from ..container import Container
from .security import Viewer, office

router = APIRouter(tags=["사무실"], dependencies=[Viewer])
KEEPALIVE_SEC = 15


async def _workers_with_health(o: Container) -> list[dict]:
    workers = await o.workers.list()
    health = await asyncio.gather(*(o.registry.health(w) for w in workers))
    return [{**w, "health": h} for w, h in zip(workers, health)]


@router.get("/office")
async def snapshot(o: Container = Depends(office)):
    """구성원, 진행 중인 업무와 그 이벤트. cursor 다음 번호부터 /stream 으로 이어 받는다."""
    cursor = await o.events.last_id()
    active = await o.runs.active()
    recent = await o.runs.list(limit=1)
    shown = {r["id"]: r for r in [*active, *recent]}
    events = await o.events.recent_of_tasks(list(shown))
    return {"cursor": cursor, "workers": await _workers_with_health(o), "active": active, "latest": recent[0] if recent else None,
            "events": [e for e in events if e["id"] <= cursor], "pending_approvals": len(await o.approvals.list("pending"))}


@router.get("/stream")
async def stream(request: Request, after: int = 0, o: Container = Depends(office)):
    """끊겼다 다시 붙으면 브라우저가 보내는 Last-Event-ID 부터 이어 준다."""
    last = int(request.headers.get("last-event-id") or after or await o.events.last_id())

    async def feed():
        nonlocal last
        queue = o.relay.subscribe()
        try:
            yield "retry: 2000\n\n"
            sent = set()
            while missed := await o.events.after(last):
                for e in missed:
                    sent.add(e["id"])
                    last = e["id"]
                    yield _frame(e)
            while True:
                try:
                    event = await asyncio.wait_for(queue.get(), KEEPALIVE_SEC)
                except asyncio.TimeoutError:
                    yield ": 연결 유지\n\n"
                    continue
                if event is None:
                    return
                if event["id"] not in sent:
                    yield _frame(event)
        finally:
            o.relay.unsubscribe(queue)

    return StreamingResponse(feed(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


def _frame(event: dict) -> str:
    return f"id: {event['id']}\ndata: {json.dumps({**event, 'ts': event['ts'].isoformat()}, ensure_ascii=False)}\n\n"
