"""설정. 루트의 .env 를 읽되 os.environ 에는 싣지 않는다.
(에이전트로 실행하는 하위 프로세스가 DB 주소나 API 키를 물려받지 않게 하기 위해서다.)"""
import os
import re
from dataclasses import dataclass, field
from pathlib import Path

from dotenv import dotenv_values

ROOT = Path(__file__).resolve().parents[2]
SECRET_NAME = re.compile(r"^[A-Z][A-Z0-9_]*_(API_KEY|TOKEN)$")   # 에이전트 설정에서 가리킬 수 있는 비밀값 이름
LOOPBACK = ("127.0.0.1", "localhost", "::1")


@dataclass
class Settings:
    database_url: str
    host: str = "127.0.0.1"
    port: int = 18450
    dev_port: int = 18451
    auth_mode: str = "local"                 # local(이 PC 전용, 로그인 없음) | password(계정 로그인)
    allowed_hosts: tuple[str, ...] = ()
    tailscale_host: str = ""                 # 테일스케일 주소(tailscale.ps1 이 채운다)
    tailscale_users: tuple[str, ...] = ()    # AUTH_MODE=local 에서 테일스케일로 들어올 수 있는 계정
    workspaces_dir: Path = ROOT / "workspaces"
    legacy_workspaces_dir: Path | None = None   # 이전 버전 작업 폴더(읽기 전용)
    frontend_dist: Path = ROOT / "frontend" / "dist"
    claude_bin: str = "claude"
    codex_bin: str = "codex"
    antigravity_bin: str = "agy"
    claude_permission_mode: str = "acceptEdits"
    claude_allowed_tools: str = "Write Edit Read Glob Grep Bash(python:*)"
    cli_timeout_sec: int = 900
    local_base_url: str = "http://127.0.0.1:47831/v1"
    embeddings: bool = False                 # bge-m3 의미 검색(requirements-embed.txt 설치 필요)
    embed_model: str = "BAAI/bge-m3"
    enable_mock: bool = False                # 시험용 가짜 에이전트 종류를 켠다(운영에서는 끔)
    secrets: dict[str, str] = field(default_factory=dict, repr=False)

    @property
    def local_url(self) -> str:
        """이 PC 안의 프로그램이 서버를 부르는 주소."""
        host = "127.0.0.1" if self.host in ("0.0.0.0", "::", *LOOPBACK[:2]) else self.host
        return f"http://{f'[{host}]' if ':' in host else host}:{self.port}"

    def secret(self, name: str) -> str:
        """이름이 *_API_KEY / *_TOKEN 인 값만 돌려준다. DB 주소 같은 다른 값은 꺼낼 수 없다."""
        return self.secrets.get(name, "").strip() if SECRET_NAME.match(name or "") else ""

    def validate(self) -> None:
        if not self.database_url:
            raise RuntimeError(".env 의 DATABASE_URL 이 비어 있습니다")
        if self.auth_mode not in ("local", "password"):
            raise RuntimeError("AUTH_MODE 는 local 또는 password 여야 합니다")
        if self.auth_mode == "local" and self.host not in LOOPBACK:
            raise RuntimeError("AUTH_MODE=local 은 이 PC(127.0.0.1)에서만 쓸 수 있습니다. 외부에 열려면 AUTH_MODE=password 로 바꾸세요")


def load_settings(env_file: Path = ROOT / ".env") -> Settings:
    env = {**{k: v or "" for k, v in dotenv_values(env_file).items()}, **os.environ}
    get = lambda name, default="": (env.get(name) or default).strip()
    path = lambda text: (ROOT / text).resolve()
    legacy = get("LEGACY_WORKSPACES_DIR")
    return Settings(
        database_url=get("DATABASE_URL"),
        host=get("HOST", "127.0.0.1"),
        port=int(get("PORT", "18450")),
        dev_port=int(get("DEV_PORT", "18451")),
        auth_mode=get("AUTH_MODE", "local"),
        allowed_hosts=tuple(h.strip() for h in get("ALLOWED_HOSTS").split(",") if h.strip()),
        tailscale_host=get("TAILSCALE_HOST").lower(),
        tailscale_users=tuple(u.strip().lower() for u in get("TAILSCALE_USERS").split(",") if u.strip()),
        workspaces_dir=path(get("WORKSPACES_DIR", "workspaces")),
        legacy_workspaces_dir=path(legacy) if legacy else None,
        claude_bin=get("CLAUDE_BIN", "claude"),
        codex_bin=get("CODEX_BIN", "codex"),
        antigravity_bin=get("AGY_BIN", "agy"),
        claude_permission_mode=get("CLAUDE_PERMISSION_MODE", "acceptEdits"),
        claude_allowed_tools=get("CLAUDE_ALLOWED_TOOLS", "Write Edit Read Glob Grep Bash(python:*)"),
        cli_timeout_sec=int(get("CLI_TIMEOUT_SEC", "900")),
        local_base_url=get("LOCAL_BASE_URL", "http://127.0.0.1:47831/v1").rstrip("/"),
        embeddings=get("EMBEDDINGS", "0") == "1",
        embed_model=get("EMBED_MODEL", "BAAI/bge-m3"),
        enable_mock=get("ENABLE_MOCK", "0") == "1",
        secrets={k: v for k, v in env.items() if SECRET_NAME.match(k)},
    )
