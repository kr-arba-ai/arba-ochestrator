"""에이전트 실행기의 공통 약속. 실행기는 DB 나 화면을 모르고, Job 에 담긴 함수로만 바깥과 이야기한다."""
from abc import ABC, abstractmethod
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from pathlib import Path

from ..domain.policy import Policy


@dataclass(frozen=True)
class KnowledgeAccess:
    """CLI 가 지식 검색 도구에 연결할 주소와, 이번 실행에서만 통하는 열쇠."""
    url: str
    key: str = field(repr=False)


@dataclass
class Job:
    task_id: str
    workspace: Path
    prompt: str
    policy: Policy
    readonly: bool
    emit: Callable[[str, dict], Awaitable[None]]                 # (이벤트 종류, 내용)
    ask: Callable[[str, dict], Awaitable[bool]]                  # (도구 이름, 인자) -> 사람이 승인했는가
    search: Callable[[str, int], Awaitable[list[dict]]]          # 지식 검색
    filter_out: Callable[[str], Awaitable[str]]                  # PC 밖으로 나가는 글자를 가린다
    mcp_servers: list[dict] = field(default_factory=list)
    session_id: str | None = None                                # 이어갈 CLI 세션
    knowledge: KnowledgeAccess | None = None                     # CLI 용 지식 검색 창구


@dataclass
class Outcome:
    ok: bool
    text: str = ""
    error: str = ""
    session_id: str | None = None
    tokens_in: int | None = None
    tokens_out: int | None = None
    cost_usd: float | None = None   # 모르면 None


class Provider(ABC):
    @abstractmethod
    async def health(self) -> tuple[bool, str]:
        """(지금 쓸 수 있는가, 설명). 요금이 드는 호출은 하지 않는다."""

    @abstractmethod
    async def run(self, job: Job) -> Outcome: ...
