"""지식 문서와 검색 조각(public.rag_docs, rag_chunks). 이전 버전과 같은 형식을 쓴다."""
from __future__ import annotations

from ..database import Database


def vector_literal(values: list[float]) -> str:
    return "[" + ",".join(f"{x:.6f}" for x in values) + "]"


class DocRepo:
    def __init__(self, db: Database):
        self.db = db
        self.has_vector = False

    async def detect_vector(self) -> None:
        self.has_vector = bool(await self.db.value(
            "SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='rag_chunks' AND column_name='embedding'"))

    async def list(self) -> list[dict]:
        return await self.db.fetch(
            """SELECT d.id, d.source, d.path, d.title, d.ts, length(d.content) AS chars, count(c.id) AS chunks
                 FROM rag_docs d LEFT JOIN rag_chunks c ON c.doc_id = d.id GROUP BY d.id ORDER BY d.ts DESC, d.id DESC""")

    async def get(self, doc_id: int) -> dict | None:
        return await self.db.row("SELECT id, source, path, title, content, ts FROM rag_docs WHERE id=$1", doc_id)

    async def content(self, source: str, path: str) -> str | None:
        return await self.db.value("SELECT content FROM rag_docs WHERE source=$1 AND path=$2", source, path)

    async def put(self, source: str, path: str, title: str, content: str, digest: str, chunks: list[dict]) -> tuple[int, bool]:
        """같은 (source, path) 에 같은 내용이면 건너뛴다. 바뀌었으면 조각을 한 번에 갈아 끼운다."""
        async with self.db.transaction() as c:
            old = await c.fetchrow("SELECT id, hash FROM rag_docs WHERE source=$1 AND path=$2 FOR UPDATE", source, path)
            if old and old["hash"] == digest:
                return old["id"], False
            doc_id = await c.fetchval(
                """INSERT INTO rag_docs(source, path, title, content, hash) VALUES ($1,$2,$3,$4,$5)
                   ON CONFLICT (source, path) DO UPDATE SET title=$3, content=$4, hash=$5, ts=now() RETURNING id""",
                source, path, title, content, digest)
            await c.execute("DELETE FROM rag_chunks WHERE doc_id=$1", doc_id)
            for i, chunk in enumerate(chunks):
                chunk_id = await c.fetchval("INSERT INTO rag_chunks(doc_id, idx, text, tokens) VALUES ($1,$2,$3,$4) RETURNING id",
                                            doc_id, i, chunk["text"], chunk["tokens"])
                if self.has_vector and chunk.get("embedding"):
                    await c.execute(f"UPDATE rag_chunks SET embedding='{vector_literal(chunk['embedding'])}' WHERE id=$1", chunk_id)
            return doc_id, True

    async def delete(self, doc_id: int) -> bool:
        return await self.db.execute("DELETE FROM rag_docs WHERE id=$1", doc_id) > 0

    async def fingerprint(self) -> tuple:
        """검색 색인이 최신인지 싸게 확인하는 값. 이전 버전에서 문서를 바꿔도 알아챈다."""
        r = await self.db.row("SELECT count(*) AS n, COALESCE(max(id),0) AS top, COALESCE(sum(id),0) AS total FROM rag_chunks")
        return r["n"], r["top"], r["total"]

    async def chunks(self) -> list[dict]:
        return await self.db.fetch(
            """SELECT c.id, c.doc_id, c.idx, c.text, c.tokens, d.title, d.source, d.path
                 FROM rag_chunks c JOIN rag_docs d ON d.id = c.doc_id ORDER BY c.id""")

    async def nearest(self, embedding: list[float], limit: int) -> list[tuple[int, float]]:
        """의미가 가까운 조각: (조각 id, 코사인 유사도)."""
        if not self.has_vector:
            return []
        rows = await self.db.fetch(
            f"""SELECT id, 1 - (embedding <=> '{vector_literal(embedding)}') AS similarity FROM rag_chunks
                 WHERE embedding IS NOT NULL ORDER BY embedding <=> '{vector_literal(embedding)}' LIMIT $1""", limit)
        return [(r["id"], float(r["similarity"])) for r in rows]
