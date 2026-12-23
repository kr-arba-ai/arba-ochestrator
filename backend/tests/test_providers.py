"""실제 모델 없이, 가짜 서버와 기록된 출력으로 실행기를 확인한다."""
import json
import os
import sys

import httpx
import pytest

from agent_office.domain.policy import Policy
from agent_office.providers import models
from agent_office.providers.api import Anthropic, ApiConfig, Gemini, OpenAICompatible
from agent_office.providers.base import Job, KnowledgeAccess
from agent_office.providers.cli import ClaudeCode, CliProvider, Codex, Progress
from agent_office.providers.process import child_env


def make_job(tmp_path, **kw):
    events = []

    async def emit(kind, data):
        events.append((kind, data))

    async def ask(tool, args):
        return kw.get("approve", True)

    async def search(query, k):
        return []

    async def filter_out(text):
        return text.replace("비밀", "<<가림>>")

    job = Job("t", tmp_path, "프롬프트 ✓", Policy(kw.get("policy")), kw.get("readonly", False), emit, ask, search, filter_out, session_id=kw.get("session"))
    return job, events


def fake_openai(replies, seen):
    def handler(request):
        if request.url.path.endswith("/models"):
            return httpx.Response(200, json={"data": [{"id": "strata"}]})
        seen.append(json.loads(request.content))
        return httpx.Response(200, json={"choices": [{"message": replies[len(seen) - 1]}], "usage": {"prompt_tokens": 10, "completion_tokens": 2}})
    return httpx.MockTransport(handler)


def tool_call(name, **args):
    return {"role": "assistant", "content": None, "tool_calls": [{"id": "1", "type": "function", "function": {"name": name, "arguments": json.dumps(args)}}]}


async def test_openai_tool_loop(tmp_path):
    seen, replies = [], [tool_call("write_file", path="a/b.txt", content="비밀 내용"), tool_call("read_file", path="a/b.txt"), {"role": "assistant", "content": "끝"}]
    job, events = make_job(tmp_path)
    out = await OpenAICompatible(ApiConfig(base_url="http://x/v1", key="k", price_in=1, price_out=1, transport=fake_openai(replies, seen))).run(job)
    assert (out.ok, out.text, out.tokens_in) == (True, "끝", 30) and out.cost_usd == pytest.approx(36e-6)
    assert (tmp_path / "a/b.txt").read_text(encoding="utf-8") == "비밀 내용"
    assert seen[2]["messages"][-1]["content"] == "<<가림>> 내용" and seen[0]["model"] == "strata"
    assert [k for k, _ in events] == ["tool", "tool", "message"]


async def test_readonly_hides_write_tools(tmp_path):
    seen, replies = [], [tool_call("write_file", path="x", content="y"), {"role": "assistant", "content": "못 씀"}]
    job, events = make_job(tmp_path, readonly=True)
    await OpenAICompatible(ApiConfig(base_url="http://x/v1", local=True, transport=fake_openai(replies, seen))).run(job)
    assert "write_file" not in [t["function"]["name"] for t in seen[0]["tools"]] and not (tmp_path / "x").exists()
    assert ("tool_denied") in [k for k, _ in events]


async def test_unapproved_command_does_not_run(tmp_path):
    seen, replies = [], [tool_call("run_command", argv=["python", "-c", "open('ran','w')"]), {"role": "assistant", "content": "ok"}]
    job, _ = make_job(tmp_path, approve=False)
    await OpenAICompatible(ApiConfig(base_url="http://x/v1", local=True, transport=fake_openai(replies, seen))).run(job)
    assert not (tmp_path / "ran").exists() and "승인하지 않아" in seen[1]["messages"][-1]["content"]


async def test_tool_limit_ends_with_an_answer(tmp_path):
    seen, replies = [], [tool_call("list_files")] * 2 + [{"role": "assistant", "content": "정리"}]
    job, _ = make_job(tmp_path, policy={"max_tool_calls_per_step": 2})
    out = await OpenAICompatible(ApiConfig(base_url="http://x/v1", local=True, transport=fake_openai(replies, seen))).run(job)
    assert out.text == "정리" and "tools" not in seen[2]


@pytest.mark.parametrize("provider,first,last", [
    (Anthropic, {"content": [{"type": "tool_use", "id": "1", "name": "list_files", "input": {}}]}, {"content": [{"type": "text", "text": "답"}]}),
    (Gemini, {"candidates": [{"content": {"role": "model", "parts": [{"functionCall": {"name": "list_files", "args": {}}}]}}]},
     {"candidates": [{"content": {"role": "model", "parts": [{"text": "답"}]}}]}),
])
async def test_other_api_formats(tmp_path, provider, first, last):
    replies = [first, last]
    transport = httpx.MockTransport(lambda r: httpx.Response(200, json=replies.pop(0)))
    out = await provider(ApiConfig(model="m", key="k", transport=transport)).run(make_job(tmp_path)[0])
    assert (out.ok, out.text) == (True, "답")


async def test_errors_do_not_leak_the_key(tmp_path):
    transport = httpx.MockTransport(lambda r: httpx.Response(401, text="bad key sk-secret"))
    out = await OpenAICompatible(ApiConfig(model="m", base_url="http://x", key="sk-secret", transport=transport)).run(make_job(tmp_path)[0])
    assert not out.ok and "sk-secret" not in out.error and "401" in out.error


class PythonCli(CliProvider):
    """진짜 하위 프로세스를 띄우되 CLI 대신 python 스크립트를 쓴다."""

    def __init__(self, script, **kw):
        super().__init__(sys.executable, **kw)
        self.script = script

    def command(self, job):
        return [self.binary, "-c", self.script]

    def read(self, line, p):
        p.answer = line["text"]
        p.say(p.answer)


async def test_cli_process_reads_long_lines_and_stdin(tmp_path):
    script = "import sys,json; s=sys.stdin.read(); print(json.dumps({'text': s})); print('잡음'); print(json.dumps({'text': 'x'*200000}))"
    job, events = make_job(tmp_path)
    out = await PythonCli(script).run(job)
    assert out.ok and len(out.text) == 200000 and events[0][1]["text"] == "프롬프트 ✓"


async def test_cli_failure_and_timeout(tmp_path):
    job, _ = make_job(tmp_path)
    failed = await PythonCli("import sys; sys.stderr.write('로그인 필요'); sys.exit(2)").run(job)
    assert not failed.ok and "로그인 필요" in failed.error
    slow = await PythonCli("import time; time.sleep(60)", timeout=1).run(job)
    assert not slow.ok and "1초" in slow.error


def test_cli_commands_respect_readonly_and_session(tmp_path):
    claude = ClaudeCode("claude", permission_mode="acceptEdits", allowed_tools="Write Read")
    command = claude.command(make_job(tmp_path, readonly=True, session="s1")[0])
    assert command[command.index("--allowedTools") + 1] == "Read Glob Grep" and "Write" in command[command.index("--disallowedTools") + 1]
    assert command[-2:] == ["-r", "s1"]
    assert 'sandbox_mode="read-only"' in Codex("codex").command(make_job(tmp_path, readonly=True)[0])


def test_claude_output_is_parsed():
    p = Progress()
    claude = ClaudeCode("claude", permission_mode="x", allowed_tools="")
    claude.read({"type": "assistant", "session_id": "s", "message": {"content": [{"type": "text", "text": "안녕"}, {"type": "tool_use", "name": "Read", "input": {"a": 1}}]}}, p)
    claude.read({"type": "result", "result": "끝", "usage": {"input_tokens": 1, "cache_read_input_tokens": 2, "output_tokens": 3}, "total_cost_usd": 0.1}, p)
    assert [k for k, _ in p.events] == ["message", "tool"]
    assert (p.session_id, p.answer, p.tokens_in, p.tokens_out, p.cost_usd) == ("s", "끝", 3, 3, 0.1)


def test_child_processes_do_not_inherit_secrets(monkeypatch):
    for name in ("DATABASE_URL", "OPENAI_API_KEY", "GITHUB_TOKEN"):
        monkeypatch.setenv(name, "secret")
    env = child_env()
    assert "secret" not in env.values() and env["PATH"] == os.environ["PATH"]


def test_claude_gets_knowledge_search_only_with_access(tmp_path):
    claude = ClaudeCode("claude", permission_mode="acceptEdits", allowed_tools="Write")
    job = make_job(tmp_path, readonly=True)[0]
    assert "--mcp-config" not in claude.command(job)
    job.knowledge = KnowledgeAccess("http://127.0.0.1:1/mcp", "열쇠")
    command = claude.command(job)
    assert command[command.index("--allowedTools") + 1].endswith(" mcp__office__search_knowledge")
    assert "Bearer 열쇠" in json.loads(command[command.index("--mcp-config") + 1])["mcpServers"]["office"]["headers"]["Authorization"]
    assert "열쇠" not in repr(job)


async def test_local_model_rewrites_only_lines_with_stray_chinese(tmp_path):
    answer = {"role": "assistant", "content": "# 요약입니다\n생산성이更高的 수준으로 올라갑니다\n끝입니다"}

    async def run(fix, **config):
        seen = []
        job, events = make_job(tmp_path)
        out = await OpenAICompatible(ApiConfig(base_url="http://x/v1", key="k", transport=fake_openai([answer, {"role": "assistant", "content": fix}], seen), **config)).run(job)
        return out.text, len(seen), events[-1][1]["text"]

    good = "# 요약입니다\n생산성이 더 높은 수준으로 올라갑니다\n끝입니다"
    assert await run('["생산성이 더 높은 수준으로 올라갑니다"]', local=True) == (good, 2, good)
    for bad in ("모르겠습니다", '["짧음"]', '["하나", "둘"]'):
        assert (await run(bad, local=True))[0] == answer["content"]
    assert (await run("", local=False))[1] == 1


async def test_local_model_documents_are_fixed_before_writing(tmp_path):
    text, fix = "방어는双层 구조로 되어 있고 안전합니다.", {"role": "assistant", "content": '["방어는 이중 구조로 되어 있고 안전합니다."]'}
    for path, expected in (("a.md", fix["content"][2:-2]), ("a.py", text)):
        replies = [tool_call("write_file", path=path, content=text), *([fix] if path == "a.md" else []), {"role": "assistant", "content": "끝"}]
        await OpenAICompatible(ApiConfig(base_url="http://x/v1", local=True, transport=fake_openai(replies, []))).run(make_job(tmp_path)[0])
        assert (tmp_path / path).read_text(encoding="utf-8") == expected


def test_claude_models_come_from_the_newest_catalog(tmp_path):
    folder = tmp_path / "cache" / "model-catalog"
    folder.mkdir(parents=True)

    def save(name, at, *ids):
        rows = [{"id": i, "name": i.upper(), "section": section, "runtime": {"effort_levels": ["low"]}} for i, section in ids]
        (folder / f"{name}-cc.json").write_text(json.dumps({"fetchedAt": at, "catalog": {"config": {"models": rows}}}), encoding="utf-8")

    save("a", 1, ("old", "main"))
    save("b", 2, ("new", "main"), ("before", "overflow"))
    (folder / "c-cc.json").write_text("깨짐", encoding="utf-8")
    assert [(m["id"], m["old"], m["efforts"]) for m in models.claude_code(tmp_path)] == [("new", False, ["low"]), ("before", True, ["low"])]
    assert models.claude_code(tmp_path / "없음") == []


@pytest.mark.parametrize("provider,model,effort,expected", [
    (Anthropic, "claude-opus-5-6", "xhigh", {"thinking": {"type": "adaptive"}, "output_config": {"effort": "xhigh"}}),
    (Anthropic, "claude-haiku-4-5", "low", {"thinking": {"type": "enabled", "budget_tokens": 2048}}),
    (Gemini, "gemini-helium", "high", {"generationConfig": {"thinkingConfig": {"thinkingLevel": "high"}}}),
])
async def test_effort_matches_the_model_generation(tmp_path, provider, model, effort, expected):
    seen = []

    def reply(request):
        seen.append(json.loads(request.content))
        return httpx.Response(200, json={"content": [{"type": "text", "text": "답"}], "candidates": [{"content": {"parts": [{"text": "답"}]}}]})
    out = await provider(ApiConfig(model=model, key="k", effort=effort, transport=httpx.MockTransport(reply))).run(make_job(tmp_path)[0])
    assert out.ok and {k: seen[0][k] for k in expected} == expected
