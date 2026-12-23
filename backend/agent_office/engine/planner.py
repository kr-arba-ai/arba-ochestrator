"""감독 모델에게 계획을 맡긴다. 제안만 하고, 실행은 사람이 확인한 뒤 시작한다."""
import json
import tempfile
import time
from pathlib import Path

from ..db.repos.calls import CallRepo
from ..db.repos.settings import SettingsRepo
from ..db.repos.workers import WorkerRepo
from ..domain.plan import PlanError, normalize
from ..domain.policy import Policy
from ..domain.roles import PRESETS
from ..guard.filter import Guard
from ..knowledge.library import Library
from ..providers.base import Job
from ..providers.registry import Registry
from .budget import monthly_block

PLAN_TASK = "plan"   # 계획은 아직 업무가 없을 때 세우므로 호출 기록에 이 이름으로 남긴다

PROMPT = """{role}

[목표]
{goal}

[작업 폴더의 references/ 에 자동으로 들어가는 참고 자료]
{references}

[일을 맡길 수 있는 구성원]
{workers}

[규칙]
- agent 에는 위 목록의 id 만 쓴다. 단계는 {max_steps}개 이하로, 꼭 필요한 만큼만 만든다. 간단한 질문이면 한 단계로 끝낸다.
- 역할이 맞는 구성원을 고른다. 참고 자료가 있으면 자료를 찾는 단계를 따로 만들지 않는다.
- 서로 다른 파일만 고치는 단계는 after 를 같게 두어 동시에 돌 수 있게 한다. 같은 파일을 고치면 순서를 정한다.
- 파일을 고치지 않는 단계는 readonly 를 true 로 하고, 고치는 단계는 touches 에 파일이나 폴더를 적는다.
- 테스트로 확인할 수 있는 구현 단계에는 verify 를 넣는다(python 명령만).
- 로컬 모델 구성원은 작은 모델이다. 한 단계에 한 가지 일만 맡기고, 파일 이름과 입력, 기대하는 결과를 구체적으로 적는다. 어려운 설계와 마지막 검토는 다른 종류의 구성원이 있으면 그쪽에 맡긴다.
- 결과 문서는 계획을 모르는 사람도 읽을 수 있어야 하므로, 단계 번호 같은 내부 표시를 남기지 말라고 지시문에 적는다.
- 지시문에 도구 이름을 적지 않는다. 구성원마다 쓸 수 있는 도구가 다르고, 지식 저장소의 관련 자료는 맡은 일과 함께 자동으로 전달된다.
- 요약 분량 같은 기준은 목표에 적혀 있을 때만 옮긴다.
- 설명 없이 아래 모양의 JSON 하나만 답한다.
{{"steps": [{{"id": "s1", "agent": "<id>", "instruction": "<맡길 일>", "after": [], "touches": [], "readonly": false, "verify": {{"argv": ["python", "-m", "unittest"]}}}}]}}
"""


class Planner:
    def __init__(self, workers: WorkerRepo, settings: SettingsRepo, registry: Registry, library: Library, guard: Guard, calls: CallRepo):
        self.calls = calls
        self.workers, self.settings, self.registry, self.library, self.guard = workers, settings, registry, library, guard

    async def propose(self, goal: str, only: list[str], lead_id: str | None = None) -> dict:
        """lead_id 를 주면 정해 둔 감독 대신 그 구성원이 이번 계획만 세운다."""
        goal = await self.guard.clean(goal.strip())
        if not goal:
            raise PlanError("목표를 적어 주세요")
        lead = await self.workers.get(lead_id or await self.settings.shared("planner_worker", "claude"))
        if not lead or not lead["enabled"]:
            raise PlanError("감독을 맡은 구성원이 없거나 꺼져 있습니다. 감독을 다시 골라 주세요")
        health = await self.registry.health(lead)
        if not health["ok"]:
            raise PlanError(f"감독 '{lead['name']}' 을(를) 지금 쓸 수 없습니다. {health['detail']}")
        if reason := await monthly_block(self.calls, self.settings, lead):
            raise PlanError(reason)
        members = [w for w in await self.workers.list()
                   if w["enabled"] and (not only or w["id"] in only) and (await self.registry.health(w))["ok"]]
        if not members:
            raise PlanError("지금 일할 수 있는 구성원이 없습니다. 구성원 화면에서 연결 상태를 확인하세요")
        policy = await self.settings.policy()
        steps = normalize(find_steps(await self._ask(lead, await self._prompt(goal, members, policy), policy)))
        if len(steps) > policy["max_workflow_steps"]:
            raise PlanError(f"감독이 단계를 너무 많이 만들었습니다({len(steps)}개). 다시 시도하거나 목표를 좁혀 보세요")
        if unknown := sorted({s["agent"] for s in steps} - {w["id"] for w in members}):
            raise PlanError(f"감독이 없는 구성원에게 일을 맡겼습니다: {', '.join(unknown)}. 다시 시도해 보세요")
        return {"steps": steps, "by": lead["id"]}

    async def _prompt(self, goal: str, members: list[dict], policy: Policy) -> str:
        docs = await self.library.related_docs(goal)
        return PROMPT.format(
            role=next(p["role"] for p in PRESETS if p["id"] == "supervisor"), goal=goal, max_steps=policy["max_workflow_steps"],
            references="\n".join(f"- {d['title']}: {', '.join(d['sections'][:3])}" for d in docs) or "(없음)",
            workers="\n".join(f"- {w['id']}: {w['name']} / {w['team']} / {self.registry.kinds[w['kind']]['label']} / {w['role'][:100] or '범용'}"
                              for w in members))

    async def _ask(self, lead: dict, prompt: str, policy: Policy) -> str:
        if self.registry.is_external(lead["kind"]) and policy["guard_enabled"]:
            prompt = (await self.guard.check(prompt)).text

        async def ignore(*_):
            return None

        async def refuse(*_):
            return False

        started = time.monotonic()
        with tempfile.TemporaryDirectory(prefix="office-plan-", ignore_cleanup_errors=True) as folder:
            outcome = await self.registry.build(lead).run(Job(
                task_id=PLAN_TASK, workspace=Path(folder), prompt=prompt, policy=policy, readonly=True,
                emit=ignore, ask=refuse, search=self.library.search, filter_out=self.guard.clean))
        await self.calls.add({
            "task_id": PLAN_TASK, "worker_id": lead["id"], "kind": lead["kind"], "model": self.registry.config(lead).get("model") or "",
            "prompt": await self.guard.clean(prompt), "answer": await self.guard.clean(outcome.text), "tokens_in": outcome.tokens_in,
            "tokens_out": outcome.tokens_out, "cost_usd": outcome.cost_usd, "duration_ms": int((time.monotonic() - started) * 1000),
            "ok": outcome.ok, "error": await self.guard.clean(outcome.error)})
        if not outcome.ok:
            raise PlanError(f"감독이 계획을 세우지 못했습니다: {outcome.error[:300]}")
        return outcome.text


def find_steps(text: str) -> list[dict]:
    """답 속에 섞인 JSON 에서 steps 를 찾는다."""
    decoder = json.JSONDecoder()
    for i, ch in enumerate(text):
        if ch != "{":
            continue
        try:
            value, _ = decoder.raw_decode(text[i:])
        except ValueError:
            continue
        if isinstance(value, dict) and isinstance(value.get("steps"), list) and all(isinstance(s, dict) for s in value["steps"]):
            return value["steps"]
    raise PlanError("감독의 답에서 계획을 읽지 못했습니다. 다시 시도해 보세요")
