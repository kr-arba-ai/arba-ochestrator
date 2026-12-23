"""현황: 사용량, 비용, 성공률, 평가 기록."""
from fastapi import APIRouter, Depends, Query

from ..container import Container
from .security import Viewer, office

router = APIRouter(prefix="/insights", tags=["현황"], dependencies=[Viewer])


@router.get("")
async def insights(days: int = Query(14, ge=1, le=180), o: Container = Depends(office)):
    members = {w["id"]: w for w in await o.workers.list()}
    stats, month = await o.calls.by_worker(days), await o.calls.month_cost_by_worker()
    teams: dict[str, dict] = {}
    for s in stats:
        t = teams.setdefault(members[s["worker_id"]]["team"] if s["worker_id"] in members else "지워진 구성원", {"calls": 0, "ok": 0, "cost_usd": 0.0, "tokens": 0})
        t["calls"], t["ok"], t["cost_usd"], t["tokens"] = t["calls"] + s["calls"], t["ok"] + s["ok"], t["cost_usd"] + float(s["cost_usd"]), t["tokens"] + int(s["tokens_in"] + s["tokens_out"])
    budget = await o.settings.own("budget", {})
    return {
        "days": await o.calls.by_day(days),
        "workers": [{**s, "name": members[s["worker_id"]]["name"] if s["worker_id"] in members else s["worker_id"],
                     "month_cost_usd": month.get(s["worker_id"], 0), "monthly_usd": members[s["worker_id"]]["monthly_usd"] if s["worker_id"] in members else 0} for s in stats],
        "teams": [{"team": name, **t} for name, t in sorted(teams.items(), key=lambda x: -x[1]["calls"])],
        "approvals": await o.calls.approval_stats(days),
        "outcomes": {r["status"]: r["count"] for r in await o.calls.task_outcomes(days)},
        "month_cost_usd": await o.calls.month_cost(), "monthly_budget_usd": budget.get("monthly_usd") or 0}


@router.get("/evals")
async def evals(o: Container = Depends(office)):
    return await o.calls.evals()
