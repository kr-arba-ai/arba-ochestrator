"""MCP 서버(stdio) 연결. 단계를 실행할 때마다 열었다 닫는다. 도구 이름은 mcp__<서버>__<도구>."""
import asyncio
import re
from collections.abc import Callable
from contextlib import AsyncExitStack

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

SERVER_ID = re.compile(r"^[a-z0-9][a-z0-9-]{0,20}$")
OPEN_TIMEOUT = 30
_screen_lock = asyncio.Lock()   # exclusive 서버(화면·마우스를 쓰는 것)는 한 번에 한 명만 쓴다


def clean_servers(servers: list[dict]) -> list[dict]:
    out = []
    for s in servers:
        if not SERVER_ID.match(str(s.get("id", ""))) or not str(s.get("command", "")).strip():
            raise ValueError("서버 id(영문 소문자·숫자·-)와 실행 명령이 필요합니다")
        out.append({"id": s["id"], "command": str(s["command"]).strip(), "args": [str(a) for a in s.get("args") or []],
                    "env_keys": [str(k) for k in s.get("env_keys") or []], "env": {str(k): str(v) for k, v in (s.get("env") or {}).items()},
                    "enabled": bool(s.get("enabled")), "exclusive": bool(s.get("exclusive"))})
    if len({s["id"] for s in out}) != len(out):
        raise ValueError("서버 id 가 겹칩니다")
    return out


class McpSessions:
    """async with 로 쓴다. 서버 하나가 실패해도 나머지는 쓸 수 있고, 실패 사유는 errors 에 남는다."""

    def __init__(self, servers: list[dict], secret: Callable[[str], str]):
        self.servers, self.secret = [s for s in servers if s.get("enabled")], secret
        self.stack, self.sessions = AsyncExitStack(), {}
        self.specs: list[dict] = []
        self.errors: dict[str, str] = {}
        self.locked = False

    async def __aenter__(self):
        try:
            if any(s.get("exclusive") for s in self.servers):
                await _screen_lock.acquire()
                self.locked = True
            for s in self.servers:
                try:
                    await self._open(s)
                except Exception as e:
                    self.errors[s["id"]] = str(e)[:300] or type(e).__name__
        except BaseException:
            await self.__aexit__()
            raise
        return self

    async def _open(self, s: dict) -> None:
        env = {**s.get("env", {}), **{k: v for k in s.get("env_keys", []) if (v := self.secret(k))}}
        read, write = await self.stack.enter_async_context(stdio_client(StdioServerParameters(command=s["command"], args=s["args"], env=env or None)))
        session = await self.stack.enter_async_context(ClientSession(read, write))
        await asyncio.wait_for(session.initialize(), OPEN_TIMEOUT)
        for tool in (await session.list_tools()).tools:
            self.specs.append({"name": f"mcp__{s['id']}__{tool.name}", "description": tool.description or "",
                               "parameters": tool.inputSchema or {"type": "object", "properties": {}}})
        self.sessions[s["id"]] = session

    async def call(self, full_name: str, args: dict) -> str:
        _, server, tool = full_name.split("__", 2)
        result = await self.sessions[server].call_tool(tool, args)
        return ("error: " if result.isError else "") + "\n".join(getattr(c, "text", "") for c in result.content)

    async def __aexit__(self, *_):
        try:
            await self.stack.aclose()
        finally:
            if self.locked:
                self.locked = False
                _screen_lock.release()
