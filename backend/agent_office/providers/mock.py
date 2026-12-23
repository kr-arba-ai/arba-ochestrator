"""시험용 가짜 에이전트(ENABLE_MOCK=1 일 때만). 지시문 속 표시로 행동을 고른다.
[파일:이름] 파일 쓰기 · [느림:초] · [실패] · [한번실패] 첫 시도만 파일을 안 씀 · [도구:이름] 결재가 걸린 도구 흉내"""
import asyncio
import re

from .base import Job, Outcome, Provider


class MockProvider(Provider):
    attempts: dict[str, int] = {}

    async def health(self):
        return True, "시험용"

    async def run(self, job: Job) -> Outcome:
        order = job.prompt.split("[맡은 일]")[-1].split("[다시 할 일]")[0].strip()
        key = f"{job.task_id}:{order[:80]}"
        self.attempts[key] = self.attempts.get(key, 0) + 1
        pace = float(m.group(1)) if (m := re.search(r"\[느림:([\d.]+)\]", order)) else 0.01
        for tool, note in (("read_file", "NOTES.md"), ("search_knowledge", "관련 규정")):
            await job.emit("tool", {"name": tool, "input": note})
            await asyncio.sleep(pace / 3)
        if m := re.search(r"\[도구:([\w]+)\]", order):
            if not await job.ask(m.group(1), {"argv": ["python", "main.py"]}):
                return Outcome(False, error="사람이 도구 사용을 승인하지 않음")
        if "[실패]" in order:
            return Outcome(False, error="일부러 낸 실패")
        if (m := re.search(r"\[파일:([^\]]+)\]", order)) and not ("[한번실패]" in order and self.attempts[key] == 1):
            (job.workspace / m.group(1)).write_text("print('ok')\n", encoding="utf-8")
            await job.emit("tool", {"name": "write_file", "input": m.group(1)})
        await asyncio.sleep(pace / 3)
        text = f"## 맡은 일을 마쳤습니다\n- 읽은 자료: `NOTES.md`\n- **결과**: 정상\n\n시도 {self.attempts[key]}회"
        await job.emit("message", {"text": text})
        return Outcome(True, text, tokens_in=120, tokens_out=40, cost_usd=0.001)
