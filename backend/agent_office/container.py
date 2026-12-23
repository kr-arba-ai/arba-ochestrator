"""부품을 만들어 서로 이어 주는 곳(조립은 여기 한 군데에서만 한다)."""
import logging

from .config import Settings
from .db.database import Database
from .db.repos.accounts import AccountRepo, AuditRepo
from .db.repos.approvals import ApprovalRepo
from .db.repos.calls import CallRepo
from .db.repos.docs import DocRepo
from .db.repos.events import EventRelay, EventRepo
from .db.repos.runs import RunRepo
from .db.repos.schedules import ScheduleRepo
from .db.repos.settings import DraftRepo, SettingsRepo
from .db.repos.workers import WorkerRepo
from .engine.approvals import ApprovalDesk
from .engine.knowledge_door import KnowledgeDoor
from .engine.planner import Planner
from .engine.reporter import Reporter
from .engine.scheduler import Scheduler
from .engine.service import RunService
from .engine.step import StepRunner
from .engine.workspace import Workspaces
from .guard.filter import Guard
from .knowledge.embedder import Embedder
from .knowledge.library import Library
from .providers.registry import Registry

log = logging.getLogger(__name__)


class Container:
    def __init__(self, config: Settings):
        self.config = config
        self.db = Database(config.database_url)
        self.runs, self.workers, self.calls = RunRepo(self.db), WorkerRepo(self.db), CallRepo(self.db)
        self.events, self.docs, self.approvals = EventRepo(self.db), DocRepo(self.db), ApprovalRepo(self.db)
        self.settings, self.drafts = SettingsRepo(self.db), DraftRepo(self.db)
        self.accounts, self.audit, self.schedules = AccountRepo(self.db), AuditRepo(self.db), ScheduleRepo(self.db)

        self.relay = EventRelay(self.events)
        self.guard = Guard(self.settings)
        self.registry = Registry(config)
        self.workspaces = Workspaces(config.workspaces_dir, config.legacy_workspaces_dir)
        self.library = Library(self.docs, self.guard, Embedder(config.embeddings, config.embed_model))
        self.reporter = Reporter(self.events, self.guard)
        self.desk = ApprovalDesk(self.approvals, self.settings, self.reporter)
        self.door = KnowledgeDoor(f"{config.local_url}/api/agent-tools/mcp")
        steps = StepRunner(self.runs, self.workers, self.calls, self.settings, self.registry, self.library, self.guard, self.desk, self.reporter,
                           self.door)
        self.service = RunService(self.runs, self.workers, self.approvals, self.settings, steps, self.desk, self.reporter,
                                  self.guard, self.library, self.workspaces)
        self.scheduler = Scheduler(self.schedules, self.service, self.runs, self.accounts, self.audit, config.auth_mode == "password")
        self.planner = Planner(self.workers, self.settings, self.registry, self.library, self.guard, self.calls)

    async def open(self) -> None:
        self.config.validate()
        self.config.workspaces_dir.mkdir(parents=True, exist_ok=True)
        await self.db.open()
        if not await self.db.claim_engine():
            await self.db.close()
            raise RuntimeError("같은 DB 를 쓰는 에이전트 오피스 서버가 이미 켜져 있습니다. 먼저 켠 서버를 끄고 다시 시작하세요")
        await self.docs.detect_vector()
        self.relay.start()
        await self.service.recover()
        self.scheduler.start()

    async def close(self) -> None:
        await self.scheduler.stop()
        await self.service.shutdown()
        await self.relay.stop()
        await self.db.close()
