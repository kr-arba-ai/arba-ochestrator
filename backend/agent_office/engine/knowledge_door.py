"""CLI 에이전트가 일하는 동안만 열리는 지식 검색 창구.
CLI 는 별도 프로그램이라 이 서버의 함수를 직접 못 부른다. 실행마다 새 열쇠를 만들어 건네고, 실행이 끝나면 버린다."""
import secrets
from contextlib import contextmanager
from dataclasses import dataclass

from ..providers.base import Job, KnowledgeAccess
from ..providers.mcp_client import McpSessions
from ..providers.toolbox import Toolbox


@dataclass
class KnowledgeDoor:
    url: str

    def __post_init__(self):
        self._jobs: dict[str, Job] = {}

    @contextmanager
    def opened(self, job: Job):
        """정책으로 검색 도구를 막았으면 열지 않는다."""
        if job.policy.decide("search_knowledge") == "deny":
            yield
            return
        key = secrets.token_urlsafe(24)
        self._jobs[key], job.knowledge = job, KnowledgeAccess(self.url, key)
        try:
            yield
        finally:
            del self._jobs[key]

    def job_of(self, key: str) -> Job | None:
        return self._jobs.get(key)

    @staticmethod
    async def search(job: Job, args: dict) -> str:
        """로컬 모델과 같은 도구를 쓴다(결재 규칙 포함). 결과는 PC 밖 모델에게 가므로 한 번 더 가린다."""
        return await job.filter_out(await Toolbox(job, McpSessions([], secret=lambda name: "")).call("search_knowledge", args))
