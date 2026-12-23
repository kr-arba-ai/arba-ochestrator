"""진행 상황을 이벤트로 남긴다. 저장 전에 개인정보와 비밀값을 가린다.

이벤트 종류(이전 버전과 같은 이름을 쓴다)
  supervisor : handoff{to,instruction,step} rag{hits|text} run{status,goal,agents} done{status,error}
  에이전트    : status{state} message{text} tool{name,input} queued{} approval{...} approval_result{...}
               verify{passed,output} step{step,state,error} warning{text} guard{masked} tool_denied{name,why}"""
from ..db.repos.events import EventRepo
from ..guard.filter import Guard

SUPERVISOR = "supervisor"


class Reporter:
    def __init__(self, events: EventRepo, guard: Guard):
        self.events, self.guard = events, guard

    async def emit(self, task_id: str, agent: str, kind: str, data: dict | None = None, step_id: str = "") -> None:
        clean = await self.guard.clean_value(data or {})
        if step_id:
            clean["step"] = step_id
        await self.events.add(task_id, agent, kind, clean)
