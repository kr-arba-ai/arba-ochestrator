"""API·로컬 모델이 쓰는 도구. 내장 도구와 MCP 도구 모두 정책(허용·차단·결재)을 거쳐야 실행된다."""
import fnmatch
from pathlib import Path

from .base import Job
from .mcp_client import McpSessions
from .process import run_text

SECRET_FILES = (".env", ".env.*", "*.pem", "*.key", "id_rsa*", "*.pfx", "credentials*.json")
OUTPUT_LIMIT = 8000


def _spec(name: str, description: str, required: list[str], **properties) -> dict:
    return {"name": name, "description": description, "parameters": {"type": "object", "properties": properties, "required": required}}


TEXT, NUMBER = {"type": "string"}, {"type": "integer"}
READ_TOOLS = [
    _spec("list_files", "작업 폴더의 파일 목록을 본다", []),
    _spec("read_file", "작업 폴더 안의 파일을 읽는다. 긴 파일은 offset(시작 글자)으로 이어 읽는다", ["path"], path=TEXT, offset=NUMBER),
    _spec("search_knowledge", "회사 지식 저장소(규정·위키·문서)에서 관련 내용을 찾는다", ["query"], query=TEXT, k=NUMBER),
]
WRITE_TOOLS = [
    _spec("write_file", "작업 폴더 안에 파일을 쓴다(있으면 덮어쓴다)", ["path", "content"], path=TEXT, content=TEXT),
    _spec("run_command", '작업 폴더에서 허용된 프로그램을 셸 없이 실행한다(예: ["python", "hello.py"])', ["argv"],
          argv={"type": "array", "items": TEXT}),
]


def is_secret_file(name: str) -> bool:
    return any(fnmatch.fnmatch(name.lower(), p) for p in SECRET_FILES)


def safe_path(workspace: Path, relative: str) -> Path:
    """작업 폴더 밖이나 비밀 파일을 가리키면 ValueError."""
    root = workspace.resolve()
    path = (root / relative).resolve()
    if root != path and root not in path.parents:
        raise ValueError("작업 폴더 밖의 경로입니다")
    if is_secret_file(path.name):
        raise ValueError("비밀값이 들어 있을 수 있는 파일은 다루지 않습니다")
    return path


class Toolbox:
    def __init__(self, job: Job, mcp: McpSessions):
        self.job, self.mcp = job, mcp
        self.builtin = READ_TOOLS + ([] if job.readonly else WRITE_TOOLS)

    def specs(self) -> list[dict]:
        """모델에게 보여 줄 도구. 차단된 도구는 아예 보여 주지 않는다."""
        extra = [] if self.job.readonly else self.mcp.specs   # 외부 도구는 무엇을 바꿀지 알 수 없어 읽기 전용 단계에는 주지 않는다
        return [s for s in self.builtin + extra if self.job.policy.decide(s["name"]) != "deny"]

    async def call(self, name: str, args: dict) -> str:
        """결과나 오류를 글로 돌려준다. 오류도 모델에게 보여 주어 스스로 고치게 한다."""
        if name not in {s["name"] for s in self.specs()}:
            await self.job.emit("tool_denied", {"name": name, "why": "정책이나 읽기 전용 설정으로 막힘"})
            return "error: 쓸 수 없는 도구입니다"
        if self.job.policy.decide(name) == "ask" and not await self.job.ask(name, args):
            await self.job.emit("tool_denied", {"name": name, "why": "결재 반려 또는 시간 초과"})
            return "error: 사람이 승인하지 않아 실행하지 않았습니다. 이 도구 없이 진행하세요"
        try:
            if name.startswith("mcp__"):
                return (await self.mcp.call(name, args))[:OUTPUT_LIMIT]
            return await getattr(self, f"_{name}")(args)
        except Exception as e:
            return f"error: {e}"

    async def _list_files(self, args) -> str:
        root = self.job.workspace
        files = [p.relative_to(root).as_posix() for p in sorted(root.rglob("*")) if p.is_file() and not is_secret_file(p.name)]
        return "\n".join(files[:300]) or "(비어 있음)"

    async def _read_file(self, args) -> str:
        text = safe_path(self.job.workspace, str(args["path"])).read_text(encoding="utf-8", errors="replace")
        offset = max(0, int(args.get("offset") or 0))
        part = text[offset:offset + OUTPUT_LIMIT]
        rest = len(text) - offset - len(part)
        return part + (f"\n…(뒤에 {rest}자 더 있음. offset={offset + len(part)} 로 이어 읽기)" if rest > 0 else "")

    async def _write_file(self, args) -> str:
        path = safe_path(self.job.workspace, str(args["path"]))
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(str(args["content"]), encoding="utf-8")
        return f"ok: {args['path']}"

    async def _search_knowledge(self, args) -> str:
        hits = await self.job.search(str(args["query"]), min(max(int(args.get("k") or 4), 1), 8))
        return "\n\n".join(f"[{h['source']}/{h['path']}] {h['text']}" for h in hits) or "검색 결과 없음"

    async def _run_command(self, args) -> str:
        argv, allowed = [str(a) for a in args["argv"]], self.job.policy["command_allow"]
        if not argv or argv[0].lower() not in [a.lower() for a in allowed]:
            return f"error: 허용된 프로그램이 아닙니다 (허용: {', '.join(allowed) or '없음'})"
        try:
            code, out = await run_text(argv, self.job.workspace, timeout=60)
        except TimeoutError:
            return "error: 60초 안에 끝나지 않아 멈췄습니다"
        return f"exit={code}\n{out[:OUTPUT_LIMIT]}"
