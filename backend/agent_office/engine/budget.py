"""월 한도 검사. 단계를 실행할 때와 계획을 세울 때 함께 쓴다."""
from ..db.repos.calls import CallRepo
from ..db.repos.settings import SettingsRepo


async def monthly_block(calls: CallRepo, settings: SettingsRepo, worker: dict) -> str:
    """전체나 이 구성원의 월 한도에 닿았으면 그 이유를, 아니면 빈 문자열을 돌려준다."""
    monthly = (await settings.own("budget", {})).get("monthly_usd") or 0
    if monthly and (cost := await calls.month_cost()) >= monthly:
        return f"이번 달 예산을 다 썼습니다(${cost:.2f} / ${monthly:.2f})"
    own = worker["monthly_usd"]
    if own and (cost := (await calls.month_cost_by_worker()).get(worker["id"], 0)) >= own:
        return f"'{worker['name']}' 의 이번 달 한도에 닿았습니다(${cost:.2f} / ${own:.2f})"
    return ""
