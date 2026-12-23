"""API·로컬 모델 실행기. 모델이 도구를 부르면 실행해서 돌려주기를 답이 나올 때까지 반복한다."""
import json
from abc import abstractmethod
from collections.abc import Callable
from dataclasses import dataclass, field

import httpx

from ..domain.korean import lines_with, stray_words
from .base import Job, Outcome, Provider
from .mcp_client import McpSessions
from .toolbox import Toolbox

DOCUMENTS = (".md", ".txt")
# 처음부터 "한국어로만 쓰라" 고 하면 Qwen 이 오래 고민해 네 배쯤 느려진다. 그래서 다 쓴 뒤 섞인 줄만 고친다
FIX_LINES = """아래 JSON 배열은 한국어 글의 줄들인데 중국어 낱말({words})이 잘못 섞였다.
그 낱말만 문맥에 맞는 한국어로 바꾸고 나머지 글자, 기호, 띄어쓰기는 그대로 둔다. 같은 길이의 JSON 배열만 답한다.
{lines}"""
FIXED_THINKING = ("claude-haiku-4-5", "claude-opus-4-5")   # 생각하는 양을 토큰 수로 정하는 이전 모델. 이후 모델은 이 방식을 거절한다
THINKING_BUDGET = {"low": 2048, "medium": 8192, "high": 16000}


@dataclass
class ToolCall:
    id: str
    name: str
    args: dict


@dataclass
class Turn:
    text: str
    calls: list[ToolCall]
    message: dict                # 대화 이력에 그대로 다시 넣을 원본
    tokens_in: int = 0
    tokens_out: int = 0


@dataclass
class ApiConfig:
    model: str = ""
    base_url: str = ""
    key_name: str = ""
    key: str = ""
    effort: str = ""
    price_in: float | None = None    # 100만 토큰당 USD
    price_out: float | None = None
    timeout: int = 900
    local: bool = False              # PC 안에서만 도는 모델이면 필터와 키가 필요 없다
    secret: Callable[[str], str] = field(default=lambda _: "", repr=False)
    transport: httpx.AsyncBaseTransport | None = None   # 시험에서 가짜 서버를 끼우는 자리


class ApiProvider(Provider):
    def __init__(self, config: ApiConfig):
        self.c = config

    @abstractmethod
    def first_message(self, prompt: str) -> dict: ...

    @abstractmethod
    async def send(self, client: httpx.AsyncClient, history: list[dict], tools: list[dict]) -> Turn: ...

    @abstractmethod
    def tool_messages(self, results: list[tuple[ToolCall, str]]) -> list[dict]: ...

    async def health(self):
        return (True, f"{self.c.key_name} 설정됨") if self.c.key else (False, f"{self.c.key_name} 가 .env 에 없습니다")

    async def run(self, job: Job) -> Outcome:
        if not self.c.local and not self.c.key:
            return Outcome(False, error=f"{self.c.key_name} 가 .env 에 없습니다")
        tokens = [0, 0]
        try:
            async with McpSessions(job.mcp_servers, self.c.secret) as mcp, httpx.AsyncClient(timeout=self.c.timeout, transport=self.c.transport) as client:
                for server, reason in mcp.errors.items():
                    await job.emit("warning", {"text": f"MCP 서버 {server} 연결 실패: {reason}"})
                text = await self._converse(job, client, Toolbox(job, mcp), tokens)
            return Outcome(True, text, "", None, *tokens, self._cost(*tokens))
        except Exception as e:
            return Outcome(False, "", self._explain(e), None, *tokens, self._cost(*tokens))

    async def _converse(self, job: Job, client: httpx.AsyncClient, toolbox: Toolbox, tokens: list[int]) -> str:
        history = [self.first_message(job.prompt)]
        source = job.prompt   # 모델이 본 글. 여기 있던 한자는 인용으로 본다
        limit = job.policy["max_tool_calls_per_step"]
        for round_no in range(limit + 1):
            tools = toolbox.specs() if round_no < limit else []   # 마지막에는 도구 없이 답만 받는다
            turn = await self.send(client, history, tools)
            tokens[0] += turn.tokens_in
            tokens[1] += turn.tokens_out
            final = not turn.calls or not tools
            if final and self.c.local:
                turn.text = await self._without_stray_words(client, turn.text, source, tokens)
            if turn.text.strip():
                await job.emit("message", {"text": turn.text[:4000]})
            if final:
                if not turn.text.strip():
                    raise RuntimeError("모델이 빈 답을 보냈습니다")
                return turn.text
            results = []
            for call in turn.calls:
                await job.emit("tool", {"name": call.name, "input": json.dumps(call.args, ensure_ascii=False)[:300]})
                if self.c.local and call.name == "write_file" and str(call.args.get("path", "")).lower().endswith(DOCUMENTS):
                    call.args["content"] = await self._without_stray_words(client, str(call.args.get("content", "")), source, tokens)
                output = await toolbox.call(call.name, call.args)
                source += f"\n{output}"
                results.append((call, output if self.c.local else await job.filter_out(output)))
            history += [turn.message, *self.tool_messages(results)]
        raise RuntimeError("답을 받지 못했습니다")

    async def _without_stray_words(self, client: httpx.AsyncClient, text: str, source: str, tokens: list[int]) -> str:
        """중국어가 섞인 줄만 한 번 다시 쓰게 한다. 결과가 미덥지 않으면 원래 글을 그대로 둔다."""
        words = stray_words(text, source)
        if not words:
            return text
        lines = text.split("\n")
        places = lines_with(text, words)
        ask = FIX_LINES.format(words=", ".join(words), lines=json.dumps([lines[i] for i in places], ensure_ascii=False))
        try:
            turn = await self.send(client, [self.first_message(ask)], [])
            tokens[0] += turn.tokens_in
            tokens[1] += turn.tokens_out
            fixed = json.loads(turn.text[turn.text.index("["):turn.text.rindex("]") + 1])
        except (ValueError, httpx.HTTPError):
            return text
        if len(fixed) != len(places) or not all(isinstance(f, str) and _similar_length(f, lines[i]) for f, i in zip(fixed, places)):
            return text
        for i, line in zip(places, fixed):
            lines[i] = line
        return "\n".join(lines)

    def _cost(self, tokens_in: int, tokens_out: int) -> float | None:
        if self.c.price_in is None or self.c.price_out is None:
            return None
        return (tokens_in * self.c.price_in + tokens_out * self.c.price_out) / 1_000_000

    def _explain(self, e: Exception) -> str:
        if isinstance(e, httpx.ConnectError):
            return f"모델 서버({self.c.base_url})에 연결할 수 없습니다. 서버가 켜져 있는지 확인하세요"
        if isinstance(e, httpx.TimeoutException):
            return "모델 응답이 제한 시간 안에 오지 않았습니다"
        text = f"{e.response.status_code} {e.response.text[:500]}" if isinstance(e, httpx.HTTPStatusError) else f"{e}" or type(e).__name__
        return text.replace(self.c.key, "***") if self.c.key else text


def _similar_length(new: str, old: str) -> bool:
    """낱말 몇 개만 바꿨다면 길이가 크게 달라지지 않는다."""
    return "\n" not in new and len(old) * 0.6 <= len(new) <= len(old) * 1.6 + 10


def _json_args(raw) -> dict:
    try:
        value = json.loads(raw or "{}") if isinstance(raw, str) else raw
    except ValueError:
        value = None
    return value if isinstance(value, dict) else {}


class OpenAICompatible(ApiProvider):
    """/chat/completions 형식: OpenAI, DeepSeek, 로컬 서버(Strata 등)."""

    def _headers(self) -> dict:
        return {"Authorization": f"Bearer {self.c.key}"} if self.c.key else {}

    async def models(self, client: httpx.AsyncClient) -> list[str]:
        r = await client.get(f"{self.c.base_url}/models", headers=self._headers())
        r.raise_for_status()
        return [m["id"] for m in r.json()["data"]]

    async def health(self):
        if not self.c.local:
            return await super().health()
        try:
            async with httpx.AsyncClient(timeout=3, transport=self.c.transport) as client:
                names = await self.models(client)
            return True, f"연결됨: {', '.join(names[:3])}"
        except httpx.HTTPStatusError as e:
            return False, f"서버는 켜져 있지만 인증에 실패했습니다({e.response.status_code}). {self.c.key_name} 확인"
        except Exception:
            return False, f"로컬 모델 서버({self.c.base_url})가 꺼져 있습니다"

    def first_message(self, prompt):
        return {"role": "user", "content": prompt}

    async def send(self, client, history, tools):
        if not self.c.model:
            self.c.model = (await self.models(client))[0]
        body = {"model": self.c.model, "messages": history}
        if tools:
            body["tools"] = [{"type": "function", "function": t} for t in tools]
        if self.c.effort:
            body["reasoning_effort"] = self.c.effort
        r = await client.post(f"{self.c.base_url}/chat/completions", headers=self._headers(), json=body)
        r.raise_for_status()
        data = r.json()
        message, usage = data["choices"][0]["message"], data.get("usage") or {}
        calls = [ToolCall(c["id"], c["function"]["name"], _json_args(c["function"].get("arguments"))) for c in message.get("tool_calls") or []]
        return Turn(message.get("content") or "", calls, message, usage.get("prompt_tokens") or 0, usage.get("completion_tokens") or 0)

    def tool_messages(self, results):
        return [{"role": "tool", "tool_call_id": c.id, "content": out} for c, out in results]


class Anthropic(ApiProvider):
    def first_message(self, prompt):
        return {"role": "user", "content": prompt}

    async def send(self, client, history, tools):
        body = {"model": self.c.model, "max_tokens": 16000, "messages": history}
        if tools:
            body["tools"] = [{"name": t["name"], "description": t["description"], "input_schema": t["parameters"]} for t in tools]
        if self.c.model.startswith(FIXED_THINKING):
            if budget := THINKING_BUDGET.get(self.c.effort):
                body |= {"thinking": {"type": "enabled", "budget_tokens": budget}, "max_tokens": budget + 8192}
        elif self.c.effort:
            body |= {"thinking": {"type": "adaptive"}, "output_config": {"effort": self.c.effort}}
        r = await client.post("https://api.anthropic.com/v1/messages", json=body, headers={"x-api-key": self.c.key, "anthropic-version": "2023-06-01"})
        r.raise_for_status()
        data = r.json()
        blocks, usage = data["content"], data.get("usage") or {}
        return Turn("".join(b["text"] for b in blocks if b["type"] == "text"),
                    [ToolCall(b["id"], b["name"], b["input"]) for b in blocks if b["type"] == "tool_use"],
                    {"role": "assistant", "content": blocks}, usage.get("input_tokens") or 0, usage.get("output_tokens") or 0)

    def tool_messages(self, results):
        return [{"role": "user", "content": [{"type": "tool_result", "tool_use_id": c.id, "content": out} for c, out in results]}]


class Gemini(ApiProvider):
    def first_message(self, prompt):
        return {"role": "user", "parts": [{"text": prompt}]}

    async def send(self, client, history, tools):
        body: dict = {"contents": history}
        if tools:
            body["tools"] = [{"functionDeclarations": tools}]
        if self.c.effort:
            old = self.c.model.startswith("gemini-2.5")
            thinking = {"thinkingBudget": THINKING_BUDGET.get(self.c.effort, 16000)} if old else {"thinkingLevel": self.c.effort}
            body["generationConfig"] = {"thinkingConfig": thinking}
        r = await client.post(f"https://generativelanguage.googleapis.com/v1beta/models/{self.c.model}:generateContent",
                              headers={"x-goog-api-key": self.c.key}, json=body)
        r.raise_for_status()
        data = r.json()
        content, usage = data["candidates"][0]["content"], data.get("usageMetadata") or {}
        parts = content.get("parts", [])
        return Turn("".join(p.get("text", "") for p in parts if not p.get("thought")),
                    [ToolCall(p["functionCall"]["name"], p["functionCall"]["name"], p["functionCall"].get("args") or {}) for p in parts if "functionCall" in p],
                    content, usage.get("promptTokenCount") or 0, usage.get("candidatesTokenCount") or 0)

    def tool_messages(self, results):
        return [{"role": "user", "parts": [{"functionResponse": {"name": c.name, "response": {"result": out}}} for c, out in results]}]
