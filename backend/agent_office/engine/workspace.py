"""업무 하나 = 폴더 하나. NOTES.md 로 다음 담당에게 인계한다. 이전 버전 폴더는 읽기만 한다."""
import re
import shutil
from pathlib import Path

from ..providers.toolbox import is_secret_file, safe_path

SYSTEM_FILES = {"NOTES.md", "AGENTS.md", "CLAUDE.md"}
SKIP_DIRS = {".git", "__pycache__", "node_modules", ".venv"}
PREVIEW_LIMIT = 200_000
RULES = """# 작업 규칙 (모든 구성원 공통)
- 이 폴더 안에서만 작업한다. 폴더 밖 파일과 .env, 키, 인증서 파일은 읽거나 쓰지 않는다.
- 시작할 때 NOTES.md 와 references/INDEX.md(있으면)를 읽는다. 인계 기록은 시스템이 NOTES.md 에 남기므로 직접 고치지 않는다.
- 요청 범위 밖의 파일은 바꾸지 않는다. 확실하지 않으면 추측하지 말고 모른다고 적는다.
"""


class Workspaces:
    def __init__(self, root: Path, legacy_root: Path | None):
        self.root, self.legacy_root = root, legacy_root

    @staticmethod
    def _under(root: Path, task_id: str) -> Path:
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", task_id):
            raise ValueError("잘못된 업무 번호입니다")
        return root / task_id

    def find(self, task_id: str) -> Path | None:
        """읽기용 폴더. 새 버전 것이 없으면 이전 버전 것을 본다."""
        for root in (self.root, self.legacy_root):
            if root and (path := self._under(root, task_id)).is_dir():
                return path
        return None

    def create(self, task_id: str, goal: str, continue_from: str | None = None) -> Path:
        """새 폴더를 만든다. 이어서 하는 업무면 이전 폴더를 복사해 원본은 그대로 둔다."""
        path = self._under(self.root, task_id)
        previous = self.find(continue_from) if continue_from else None
        if previous:
            shutil.copytree(previous, path, ignore=lambda folder, names: [n for n in names if n in SKIP_DIRS or is_secret_file(n)])
            self.note(path, "사용자 추가 지시", f"이전 업무 {continue_from} 에 이어서 새 지시가 들어왔다. 위 기록과 결과물을 먼저 읽어라.\n새 목표: {goal}")
        else:
            path.mkdir(parents=True)
            (path / "NOTES.md").write_text(f"# 업무 노트\n\n## 목표\n{goal}\n\n## 진행 기록\n", encoding="utf-8")
        for name in ("AGENTS.md", "CLAUDE.md"):   # Codex 와 Claude Code 가 각각 자동으로 읽는 파일
            (path / name).write_text(RULES, encoding="utf-8")
        return path

    def open(self, task_id: str) -> Path:
        path = self._under(self.root, task_id)
        if not path.is_dir():
            raise FileNotFoundError("업무 폴더가 없습니다")
        return path

    @staticmethod
    def note(path: Path, author: str, text: str) -> None:
        with (path / "NOTES.md").open("a", encoding="utf-8") as f:
            f.write(f"\n### {author}\n{text.strip()}\n")

    @staticmethod
    def files(path: Path) -> list[dict]:
        out = []
        for f in sorted(path.rglob("*")):
            rel = f.relative_to(path)
            if f.is_file() and not is_secret_file(f.name) and not SKIP_DIRS & set(rel.parts):
                system = rel.as_posix() in SYSTEM_FILES or rel.parts[0] == "references"
                stat = f.stat()
                out.append({"path": rel.as_posix(), "size": stat.st_size, "modified": stat.st_mtime, "system": system})
        return out

    @staticmethod
    def read(path: Path, relative: str) -> dict:
        file = safe_path(path, relative)
        if not file.is_file():
            raise FileNotFoundError("파일이 없습니다")
        with file.open("rb") as f:
            raw = f.read(PREVIEW_LIMIT + 1)
        if b"\0" in raw[:4096]:
            return {"path": relative, "text": "", "binary": True, "truncated": False}
        return {"path": relative, "text": raw[:PREVIEW_LIMIT].decode("utf-8", "replace"), "binary": False, "truncated": len(raw) > PREVIEW_LIMIT}

    @classmethod
    def snapshot(cls, path: Path) -> dict[str, tuple]:
        return {f["path"]: (f["modified"], f["size"]) for f in cls.files(path) if not f["system"]}
