"""지식 저장소: 문서 넣기, 검색(BM25 + 선택적 의미 검색), 작업 폴더에 참고 자료 복사."""
import asyncio
import hashlib
import re
from pathlib import Path

from ..db.repos.docs import DocRepo
from ..guard.filter import Guard
from .bm25 import BM25
from .embedder import Embedder
from .text import chunk, tokenize

RRF_K = 60
# 자동 첨부 기준. 셋 중 하나면 관련 자료로 본다: 질문에 문서 제목이 그대로 나온다 / 절 제목의 낱말이 질문에 2개 이상 나온다 /
# 질문 핵심어의 30% 이상(긴 지시문이면 8개 이상)이 본문에 있다. 긴 지시문은 흔한 낱말만으로도 몇 개는 겹치므로 기준을 높게 둔다
MIN_TERM_SHARE, ENOUGH_TERMS, HEADING_TERMS = 0.3, 8, 2
MIN_SIMILARITY = 0.5
IMPORT_TYPES = {".md", ".txt"}
MAX_FILE_BYTES = 2_000_000
REFERENCE_SOURCES = ("doc", "wiki")


class Library:
    def __init__(self, docs: DocRepo, guard: Guard, embedder: Embedder):
        self.docs, self.guard, self.embedder = docs, guard, embedder
        self._fingerprint, self._chunks, self._headings, self._bm25 = None, [], [], BM25([])

    async def add(self, source: str, path: str, title: str, text: str) -> dict:
        title, text = await self.guard.clean(title), await self.guard.clean(text)
        pieces = chunk(text, title)
        tokens = await asyncio.to_thread(lambda: [" ".join(tokenize(p)) for p in pieces])
        vectors = await self.embedder.embed(pieces) if self.docs.has_vector else None
        chunks = [{"text": p, "tokens": t, "embedding": vectors[i] if vectors else None} for i, (p, t) in enumerate(zip(pieces, tokens))]
        doc_id, changed = await self.docs.put(source, path, title, text, hashlib.sha256(text.encode()).hexdigest(), chunks)
        return {"id": doc_id, "chunks": len(chunks), "changed": changed}

    async def import_folder(self, folder: str) -> dict:
        root = Path(folder).expanduser().resolve()
        if not root.is_dir():
            raise ValueError(f"폴더가 없습니다: {folder}")
        added, skipped = [], []
        for f in sorted(root.rglob("*")):
            if f.suffix.lower() not in IMPORT_TYPES or not f.is_file() or ".git" in f.parts:
                continue
            rel = f.relative_to(root).as_posix()
            if f.stat().st_size > MAX_FILE_BYTES:
                skipped.append(f"{rel}: 2MB 초과")
                continue
            added.append({"path": rel, **await self.add("doc", rel, f.stem, f.read_text(encoding="utf-8", errors="replace"))})
        return {"files": added, "skipped": skipped}

    async def _refresh(self) -> None:
        fingerprint = await self.docs.fingerprint()
        if fingerprint != self._fingerprint:
            self._chunks = await self.docs.chunks()
            self._bm25 = BM25([c["tokens"].split() for c in self._chunks])
            self._headings = await asyncio.to_thread(lambda: [set(tokenize(c["text"].split("\n", 1)[0])) for c in self._chunks])
            self._fingerprint = fingerprint

    async def search(self, query: str, limit: int = 5, relevant_only: bool = False) -> list[dict]:
        await self._refresh()
        if not self._chunks or not query.strip():
            return []
        pool = max(limit * 4, 20)
        by_id = {c["id"]: c for c in self._chunks}
        merged: dict[int, dict] = {}

        def vote(chunk_id: int, rank: int, via: str, strong: bool):
            hit = merged.setdefault(chunk_id, {"score": 0.0, "via": [], "relevant": False})
            hit["score"] += 1 / (RRF_K + rank + 1)
            hit["via"].append(via)
            hit["relevant"] |= strong

        query_tokens = await asyncio.to_thread(tokenize, query)
        squeezed, asked = "".join(query.split()), set(query_tokens)
        needed = min(ENOUGH_TERMS, len(asked) * MIN_TERM_SHARE)
        for rank, (i, _, matched) in enumerate(self._bm25.rank(query_tokens)[:pool]):
            chunk = self._chunks[i]
            titled = "".join(chunk["title"].split()) in squeezed or len(self._headings[i] & asked) >= HEADING_TERMS
            vote(chunk["id"], rank, "키워드", matched >= needed or titled)
        vector = await self.embedder.embed([query]) if self.docs.has_vector else None
        for rank, (chunk_id, similarity) in enumerate(await self.docs.nearest(vector[0], pool) if vector else []):
            if chunk_id in by_id:
                vote(chunk_id, rank, "의미", similarity >= MIN_SIMILARITY)

        ranked = sorted((kv for kv in merged.items() if kv[1]["relevant"] or not relevant_only), key=lambda kv: -kv[1]["score"])
        keys = ("doc_id", "text", "title", "source", "path")
        return [{**{k: by_id[i][k] for k in keys}, "via": h["via"], "relevant": h["relevant"]} for i, h in ranked[:limit]]

    async def related_docs(self, query: str, limit: int = 8) -> list[dict]:
        """목표와 관련된 문서 목록과, 그 문서에서 맞은 절 제목."""
        found: dict[tuple, dict] = {}
        for hit in await self.search(query, 20, relevant_only=True):
            if hit["source"] in REFERENCE_SOURCES:
                doc = found.setdefault((hit["source"], hit["path"]), {"source": hit["source"], "path": hit["path"], "title": hit["title"], "sections": []})
                doc["sections"].append(hit["text"].split("\n", 1)[0].strip("[]"))
        return list(found.values())[:limit]

    async def copy_references(self, workspace: Path, query: str) -> list[dict]:
        """CLI 에이전트도 읽을 수 있게 관련 문서를 작업 폴더의 references/ 에 넣어 준다."""
        docs = await self.related_docs(query)
        if not docs:
            return []
        folder = workspace / "references"
        folder.mkdir(exist_ok=True)
        lines, used = ["# 참고 자료", "지식 저장소에서 목표와 관련 있어 보이는 문서를 자동으로 복사했다. 관련이 적은 문서가 섞일 수 있다.", ""], set()
        for d in docs:
            name = reference_name(d["path"], used)
            (folder / name).write_text(await self.docs.content(d["source"], d["path"]) or "", encoding="utf-8")
            lines.append(f"- `references/{name}` : {d['title']} (맞은 부분: {', '.join(d['sections'][:3])})")
        (folder / "INDEX.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
        return docs


def reference_name(path: str, used: set[str]) -> str:
    name = re.sub(r"[^\w.\-가-힣]+", "_", Path(path).name)[:80] or "문서"
    if not name.lower().endswith((".md", ".txt")):
        name += ".md"
    stem, suffix, n = Path(name).stem, Path(name).suffix, 2
    while name.lower() in used or name.lower() == "index.md":
        name, n = f"{stem}-{n}{suffix}", n + 1
    used.add(name.lower())
    return name
