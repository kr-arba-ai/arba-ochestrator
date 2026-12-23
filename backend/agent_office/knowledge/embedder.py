"""의미 검색용 bge-m3 임베딩(선택). requirements-embed.txt 를 설치하고 EMBEDDINGS=1 일 때만 쓴다."""
import asyncio
import logging

log = logging.getLogger(__name__)


class Embedder:
    def __init__(self, enabled: bool, model_name: str):
        self.enabled, self.model_name, self._model = enabled, model_name, None
        self._lock = asyncio.Lock()

    def _encode(self, texts: list[str]) -> list[list[float]]:
        if self._model is None:
            from sentence_transformers import SentenceTransformer
            self._model = SentenceTransformer(self.model_name)
        return self._model.encode(texts, batch_size=16, normalize_embeddings=True, show_progress_bar=False).tolist()

    async def embed(self, texts: list[str]) -> list[list[float]] | None:
        """꺼져 있거나 모델을 못 쓰면 None. 그러면 키워드 검색만 한다."""
        if not self.enabled or not texts:
            return None
        async with self._lock:
            try:
                return await asyncio.to_thread(self._encode, texts)
            except Exception:
                log.exception("임베딩 모델을 쓸 수 없어 키워드 검색만 사용합니다")
                self.enabled = False
                return None
