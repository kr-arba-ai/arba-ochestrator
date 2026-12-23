"""구독 CLI 실행기(Claude Code, Codex, Antigravity). PC 에 로그인된 CLI 를 그대로 쓰고, 출력 한 줄을 이벤트로 바꾼다."""
import asyncio
import json
import shutil
from abc import abstractmethod
from dataclasses import dataclass, field

from .base import Job, KnowledgeAccess, Outcome, Provider
from .process import kill_tree, run_text, start

SHOWN_TEXT = 4000
SHOWN_INPUT = 300


@dataclass
class Progress:
    """출력을 읽으면서 모으는 것."""
    session_id: str | None = None
    answer: str = ""
    failed: bool = False
    tokens_in: int | None = None
    tokens_out: int | None = None
    cost_usd: float | None = None
    events: list[tuple[str, dict]] = field(default_factory=list)

    def say(self, text: str) -> None:
        if text.strip():
            self.events.append(("message", {"text": text[:SHOWN_TEXT]}))

    def tool(self, name: str, detail) -> None:
        self.events.append(("tool", {"name": name, "input": str(detail)[:SHOWN_INPUT]}))


class CliProvider(Provider):
    def __init__(self, binary: str, model: str = "", effort: str = "", timeout: int = 900):
        self.binary, self.model, self.effort, self.timeout = binary, model, effort, timeout

    @abstractmethod
    def command(self, job: Job) -> list[str]: ...

    @abstractmethod
    def read(self, line: dict, progress: Progress) -> None:
        """CLI 가 내보낸 JSON 한 줄을 해석한다."""

    async def health(self):
        if not shutil.which(self.binary):
            return False, f"{self.binary} 명령을 찾을 수 없습니다"
        try:
            code, out = await run_text([self.binary, "--version"], timeout=20)
            return code == 0, (out.strip().splitlines() or [""])[0][:120]
        except Exception as e:
            return False, f"실행하지 못했습니다: {e}"

    async def run(self, job: Job) -> Outcome:
        try:
            proc = await start(self.command(job), job.workspace, stdin=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)
        except FileNotFoundError as e:
            return Outcome(False, error=str(e))
        progress, errors = Progress(session_id=job.session_id), bytearray()

        async def feed():
            try:
                proc.stdin.write(job.prompt.encode("utf-8"))
                await proc.stdin.drain()
                proc.stdin.close()
            except (BrokenPipeError, ConnectionResetError):   # CLI 가 먼저 끝남. 원인은 종료 코드와 stderr 로 알린다
                pass

        async def read_output():
            async for raw in proc.stdout:
                try:
                    line = json.loads(raw)
                except ValueError:
                    continue
                if isinstance(line, dict):
                    self.read(line, progress)
                    events, progress.events = progress.events, []
                    for kind, data in events:
                        await job.emit(kind, data)

        async def read_errors():
            async for raw in proc.stderr:
                errors.extend(raw)
                del errors[:-4000]

        readers = asyncio.gather(feed(), read_output(), read_errors(), proc.wait())
        try:
            await asyncio.wait_for(readers, self.timeout)
            ok = proc.returncode == 0 and not progress.failed
            error = "" if ok else (errors.decode("utf-8", "replace").strip()[-1500:] or progress.answer[:500] or f"종료 코드 {proc.returncode}")
        except asyncio.TimeoutError:
            ok, error = False, f"{self.timeout}초 안에 끝나지 않아 멈췄습니다"
        finally:
            await kill_tree(proc)
        return Outcome(ok, progress.answer, error, progress.session_id, progress.tokens_in, progress.tokens_out, progress.cost_usd)


class ClaudeCode(CliProvider):
    WRITE_TOOLS = "Write Edit NotebookEdit Bash"
    OFFICE_TOOLS = "mcp__office__"   # 이 서버가 내주는 도구(지식 검색)의 이름 앞부분

    def __init__(self, *args, permission_mode: str, allowed_tools: str, **kw):
        super().__init__(*args, **kw)
        self.permission_mode, self.allowed_tools = permission_mode, allowed_tools

    def command(self, job):
        allowed = "Read Glob Grep" if job.readonly else self.allowed_tools
        allowed += f" {self.OFFICE_TOOLS}search_knowledge" if job.knowledge else ""
        denied = [*job.policy["cli_deny_tools"], *(self.WRITE_TOOLS.split() if job.readonly else [])]
        cmd = [self.binary, "-p", "--output-format", "stream-json", "--verbose",
               "--permission-mode", "default" if job.readonly else self.permission_mode, "--allowedTools", allowed]
        cmd += ["--disallowedTools", " ".join(denied)] if denied else []
        cmd += ["--mcp-config", self._office_server(job.knowledge)] if job.knowledge else []
        cmd += ["--model", self.model] if self.model else []
        cmd += ["--effort", self.effort] if self.effort else []
        return cmd + (["-r", job.session_id] if job.session_id else [])

    @staticmethod
    def _office_server(access: KnowledgeAccess) -> str:
        headers = {"Authorization": f"Bearer {access.key}", "x-agent-office": "agent"}
        return json.dumps({"mcpServers": {"office": {"type": "http", "url": access.url, "headers": headers}}})

    def read(self, line, p):
        p.session_id = line.get("session_id") or p.session_id
        if line.get("type") == "assistant":
            for block in line.get("message", {}).get("content", []):
                if block.get("type") == "text":
                    p.say(block["text"])
                elif block.get("type") == "tool_use":
                    p.tool(block.get("name", "").removeprefix(self.OFFICE_TOOLS), block.get("input"))
        elif line.get("type") == "result":
            usage = line.get("usage") or {}
            p.answer, p.failed = line.get("result") or "", bool(line.get("is_error"))
            p.tokens_in = sum(usage.get(k) or 0 for k in ("input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"))
            p.tokens_out, p.cost_usd = usage.get("output_tokens"), line.get("total_cost_usd")
            for denial in line.get("permission_denials") or []:
                p.events.append(("warning", {"text": f"권한이 없어 쓰지 못한 도구: {denial.get('tool_name')}"}))


class Codex(CliProvider):
    def command(self, job):
        sandbox = "read-only" if job.readonly else "workspace-write"
        options = ["--json", "--skip-git-repo-check", "-c", f'sandbox_mode="{sandbox}"']
        options += ["-m", self.model] if self.model else []
        options += ["-c", f'model_reasoning_effort="{self.effort}"'] if self.effort else []
        return [self.binary, "exec", *(["resume", job.session_id] if job.session_id else []), *options, "-"]

    def read(self, line, p):
        kind, item = line.get("type"), line.get("item") if isinstance(line.get("item"), dict) else {}
        if kind == "thread.started":
            p.session_id = line.get("thread_id")
        elif kind == "turn.completed":
            usage = line.get("usage") or {}
            p.tokens_in, p.tokens_out = usage.get("input_tokens"), usage.get("output_tokens")
        elif kind == "item.completed" and item.get("type") == "agent_message":
            p.answer = item.get("text", "")
            p.say(p.answer)
        elif kind == "item.started" and item.get("type") in ("command_execution", "file_change", "mcp_tool_call", "web_search"):
            p.tool(item["type"], item.get("command") or item.get("changes") or item.get("query") or "")
        elif kind in ("turn.failed", "error"):
            p.failed = True
            p.answer = str((line.get("error") or {}).get("message") if isinstance(line.get("error"), dict) else line.get("message") or line)[:500]


class Antigravity(CliProvider):
    def command(self, job):
        cmd = [self.binary, "--output-format", "stream-json", "--mode", "accept-edits"]
        cmd += ["--model", self.model] if self.model else []
        cmd += ["--effort", self.effort] if self.effort else []
        return cmd + (["--conversation", job.session_id] if job.session_id else [])

    def read(self, line, p):
        kind = line.get("event")
        if kind == "init":
            p.session_id = (line.get("init") or {}).get("conversation_id") or p.session_id
        elif kind == "result":
            result = line.get("result") or {}
            p.answer, p.failed = (result.get("response") or "").strip(), result.get("status") != "SUCCESS"
            p.say(p.answer)
        elif kind == "step_update":
            step = line.get("step_update") or {}
            if step.get("state") == "ACTIVE" and step.get("step_type") not in ("agent_response", "user_input", None):
                p.tool(step.get("tool_name") or step["step_type"], "")
