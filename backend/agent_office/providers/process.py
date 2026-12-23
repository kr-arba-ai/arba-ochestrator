"""하위 프로세스 실행 도우미: 비밀값을 뺀 환경, 자식까지 함께 끝내기."""
import asyncio
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

HIDDEN_ENV = re.compile(r"(_API_KEY|_TOKEN|_SECRET|PASSWORD|DATABASE_URL)$|^(CLAUDECODE|CLAUDE_CODE_.*|CLAUDE_AGENT_.*)$", re.I)
NO_WINDOW = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
LINE_LIMIT = 32 * 1024 * 1024   # CLI 가 파일 내용을 한 줄 JSON 으로 내보낼 수 있다


def child_env() -> dict[str, str]:
    env = {k: v for k, v in os.environ.items() if not HIDDEN_ENV.search(k)}
    return {**env, "PYTHONUTF8": "1", "PYTHONIOENCODING": "utf-8"}


async def start(argv: list[str], cwd: Path | None = None, stdin=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.STDOUT):
    exe = shutil.which(argv[0])
    if not exe:
        raise FileNotFoundError(f"{argv[0]} 를 찾을 수 없습니다")
    return await asyncio.create_subprocess_exec(exe, *argv[1:], cwd=cwd, env=child_env(), stdin=stdin, stdout=asyncio.subprocess.PIPE,
                                                stderr=stderr, creationflags=NO_WINDOW, limit=LINE_LIMIT)


async def kill_tree(proc: asyncio.subprocess.Process) -> None:
    """CLI 는 자식 프로세스를 여럿 띄우므로 함께 끝낸다."""
    if proc.returncode is not None:
        return
    if sys.platform == "win32":
        await asyncio.to_thread(subprocess.run, ["taskkill", "/PID", str(proc.pid), "/T", "/F"], capture_output=True, creationflags=NO_WINDOW)
    else:
        proc.kill()
    await proc.wait()


async def run_text(argv: list[str], cwd: Path | None = None, timeout: float = 30) -> tuple[int, str]:
    """끝까지 돌리고 (종료 코드, 출력)을 돌려준다. 시간이 지나면 끝내고 TimeoutError."""
    proc = await start(argv, cwd)
    try:
        out, _ = await asyncio.wait_for(proc.communicate(), timeout)
    except (asyncio.TimeoutError, asyncio.CancelledError):
        await kill_tree(proc)
        raise
    return proc.returncode, out.decode("utf-8", "replace")
