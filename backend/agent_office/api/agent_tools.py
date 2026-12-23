"""일하는 중인 CLI 에이전트에게 지식 검색을 도구로 내주는 작은 MCP 서버(HTTP, 상태 없음).
사람 로그인 대신 실행마다 새로 만든 열쇠로 확인한다."""
from fastapi import APIRouter, Depends, HTTPException, Request, Response

from ..container import Container
from ..engine.knowledge_door import KnowledgeDoor
from ..providers.toolbox import READ_TOOLS
from .security import office

router = APIRouter(prefix="/agent-tools", include_in_schema=False)
PROTOCOL = "2025-06-18"
METHOD_NOT_FOUND = -32601


@router.get("/mcp")
async def no_stream():
    return Response(status_code=405)   # 서버가 먼저 보내는 알림은 없다


@router.post("/mcp")
async def mcp(request: Request, o: Container = Depends(office)):
    job = o.door.job_of(request.headers.get("authorization", "").removeprefix("Bearer "))
    if not job:
        raise HTTPException(401, "일하는 중인 에이전트만 쓸 수 있습니다")
    message = await request.json()
    if not isinstance(message, dict):
        raise HTTPException(400, "요청은 한 번에 하나씩 보내야 합니다")
    if "id" not in message:   # 알림은 답하지 않는다
        return Response(status_code=202)
    method, params = message.get("method"), message.get("params") or {}
    answer = {"jsonrpc": "2.0", "id": message["id"]}
    if method == "initialize":
        return {**answer, "result": {"protocolVersion": params.get("protocolVersion") or PROTOCOL, "capabilities": {"tools": {}},
                                     "serverInfo": {"name": "agent-office", "version": "1"}}}
    if method == "ping":
        return {**answer, "result": {}}
    if method == "tools/list":
        spec = next(t for t in READ_TOOLS if t["name"] == "search_knowledge")
        return {**answer, "result": {"tools": [{"name": spec["name"], "description": spec["description"], "inputSchema": spec["parameters"]}]}}
    if method == "tools/call" and params.get("name") == "search_knowledge":
        text = await KnowledgeDoor.search(job, params.get("arguments") or {})
        return {**answer, "result": {"content": [{"type": "text", "text": text}], "isError": text.startswith("error:")}}
    return {**answer, "error": {"code": METHOD_NOT_FOUND, "message": "지원하지 않는 요청입니다"}}
