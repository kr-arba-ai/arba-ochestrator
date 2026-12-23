"""통제: 전체 멈춤, 자동 정지 해제, 반복 업무, 내려받기(에이전트 대장, 감사 기록, 도구 사용 기록)."""
import csv
import datetime as dt
import io
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field

from ..container import Container
from ..domain.schedule import already_passed
from .runs import StepBody
from .security import Admin, Operator, Viewer, office

router = APIRouter(tags=["통제"], dependencies=[Viewer])


# ---- 전체 멈춤 ----
class HaltBody(BaseModel):
    reason: str = Field("", max_length=300)


@router.get("/control")
async def control(o: Container = Depends(office)):
    return {"halt": o.service.halted}


@router.post("/control/halt")
async def halt(body: HaltBody, user: dict = Operator, o: Container = Depends(office)):
    """진행 중인 일을 모두 멈추고, 풀 때까지 새 일을 받지 않는다."""
    stopped = await o.service.halt(user["name"], await o.guard.clean(body.reason.strip()))
    await o.audit.add(user["login"], "control.halt", "", {"reason": o.service.halted["reason"], "stopped": stopped})
    return {"halt": o.service.halted, "stopped": stopped}


@router.post("/control/release")
async def release(user: dict = Admin, o: Container = Depends(office)):
    await o.service.release()
    await o.audit.add(user["login"], "control.release")
    return {"halt": None}


@router.post("/agents/{agent_id}/release")
async def release_agent(agent_id: str, user: dict = Admin, o: Container = Depends(office)):
    if not await o.workers.release(agent_id):
        raise HTTPException(409, "멈춰 있는 구성원이 아닙니다")
    await o.audit.add(user["login"], "agent.release", agent_id)
    return {"ok": True}


# ---- 반복 업무 ----
class ScheduleBody(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    goal: str = Field(min_length=1, max_length=20_000)
    steps: list[StepBody] = Field(min_length=1, max_length=100)
    days: set[int] = Field(min_length=1)
    at_time: str = Field(pattern=r"^([01]\d|2[0-3]):[0-5]\d$")


class ScheduleSwitch(BaseModel):
    enabled: bool


@router.get("/schedules")
async def list_schedules(o: Container = Depends(office)):
    return await o.schedules.list()


@router.post("/schedules", status_code=201)
async def create_schedule(body: ScheduleBody, user: dict = Operator, o: Container = Depends(office)):
    if not body.days <= set(range(7)):
        raise HTTPException(400, "요일은 0(월)부터 6(일)까지입니다")
    plan = await o.service.check(await o.guard.clean_value([s.model_dump() for s in body.steps]))
    schedule_id = uuid.uuid4().hex[:12]
    await o.schedules.create({"id": schedule_id, "name": await o.guard.clean(body.name), "goal": await o.guard.clean(body.goal), "steps": plan,
                              "days": sorted(body.days), "at_time": body.at_time, "created_by": user["login"],
                              "last_date": already_passed(body.at_time, dt.datetime.now())})
    await o.audit.add(user["login"], "schedule.create", schedule_id, {"name": body.name, "days": sorted(body.days), "at": body.at_time})
    return await o.schedules.get(schedule_id)


async def _schedule(schedule_id: str, o: Container) -> dict:
    found = await o.schedules.get(schedule_id)
    if not found:
        raise HTTPException(404, "없는 반복 업무입니다")
    return found


@router.put("/schedules/{schedule_id}/enabled")
async def switch_schedule(schedule_id: str, body: ScheduleSwitch, user: dict = Operator, o: Container = Depends(office)):
    found = await _schedule(schedule_id, o)
    await o.schedules.enable(schedule_id, body.enabled, already_passed(found["at_time"], dt.datetime.now()) if body.enabled else None)
    await o.audit.add(user["login"], "schedule.update", schedule_id, {"name": found["name"], "enabled": body.enabled})
    return await o.schedules.get(schedule_id)


@router.delete("/schedules/{schedule_id}")
async def delete_schedule(schedule_id: str, user: dict = Operator, o: Container = Depends(office)):
    found = await _schedule(schedule_id, o)
    await o.schedules.delete(schedule_id)
    await o.audit.add(user["login"], "schedule.delete", schedule_id, {"name": found["name"]})
    return {"ok": True}


# ---- 내려받기 ----
def _cell(value) -> str:
    """엑셀이 수식으로 실행할 수 있는 글자로 시작하면 앞에 ' 를 붙인다."""
    if isinstance(value, dt.datetime):
        return value.astimezone().strftime("%Y-%m-%d %H:%M:%S")
    text = "" if value is None else str(value)
    if isinstance(value, bool):
        return "예" if value else "아니오"
    return f"'{text}" if text[:1] in ("=", "+", "-", "@", "\t", "\r") and not isinstance(value, (int, float)) else text


def _csv(name: str, header: list[str], rows: list[list]) -> Response:
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(header)
    writer.writerows([_cell(v) for v in row] for row in rows)
    stamp = dt.date.today().strftime("%Y%m%d")
    return Response(out.getvalue().encode("utf-8-sig"), media_type="text/csv; charset=utf-8",   # BOM: 엑셀에서 한글이 깨지지 않게
                    headers={"Content-Disposition": f'attachment; filename="{name}-{stamp}.csv"'})


INVENTORY = [("id", "식별자"), ("name", "이름"), ("team", "팀"), ("job", "직무"), ("kind", "종류"), ("model", "모델"), ("owner", "책임자"),
             ("status", "상태"), ("monthly_usd", "월 한도(달러)"), ("month_cost_usd", "이번 달 비용(달러)"), ("approval_before_start", "시작 전 결재"),
             ("calls_90d", "최근 90일 호출"), ("last_used", "마지막 사용"), ("role", "역할")]


@router.get("/export/agents")
async def export_agents(format: str = Query("csv", pattern="^(csv|json)$"), user: dict = Admin, o: Container = Depends(office)):
    """에이전트 대장: 무엇이, 누구 책임으로, 어떤 한도에서 돌고 있는지."""
    policy, cost = await o.settings.policy(), await o.calls.month_cost_by_worker()
    used = {s["worker_id"]: s for s in await o.calls.by_worker(90)}
    rows = []
    for w in await o.workers.list():
        stats = used.get(w["id"], {})
        rows.append({"id": w["id"], "name": w["name"], "team": w["team"], "job": w["job"] or "범용", "kind": w["kind"],
                     "model": w["config"].get("model") or "기본", "owner": w["owner"],
                     "status": "자동 정지" if w["hold_reason"] else "사용" if w["enabled"] else "쉼", "monthly_usd": w["monthly_usd"],
                     "month_cost_usd": round(cost.get(w["id"], 0), 4), "approval_before_start": w["id"] in policy["approve_steps"],
                     "calls_90d": stats.get("calls", 0), "last_used": stats.get("last_at"), "role": w["role"]})
    await o.audit.add(user["login"], "export.agents", "", {"count": len(rows), "format": format})
    if format == "json":
        data = [{**r, "last_used": r["last_used"].isoformat() if r["last_used"] else None} for r in rows]
        return JSONResponse(data, headers={"Content-Disposition": 'attachment; filename="agents.json"'})
    return _csv("agents", [label for _, label in INVENTORY], [[r[key] for key, _ in INVENTORY] for r in rows])


@router.get("/export/audit")
async def export_audit(days: int = Query(30, ge=1, le=366), user: dict = Admin, o: Container = Depends(office)):
    rows = await o.audit.since(days)
    await o.audit.add(user["login"], "export.audit", "", {"days": days, "count": len(rows)})
    return _csv("audit", ["시각", "사람", "한 일", "대상", "자세히"], [[r["ts"], r["actor"], r["action"], r["target"], r["detail"]] for r in rows])


@router.get("/export/tools")
async def export_tools(days: int = Query(30, ge=1, le=366), user: dict = Admin, o: Container = Depends(office)):
    """누가 시킨 일에서 어떤 에이전트가 무슨 도구를 썼는지. 막힌 시도와 결재 결과도 들어간다."""
    outcome = {"tool": "사용", "tool_denied": "막힘", "approval": "결재 요청", "approval_result": "결재 결과"}
    rows = await o.events.tool_log(days)
    await o.audit.add(user["login"], "export.tools", "", {"days": days, "count": len(rows)})

    def detail(r: dict) -> str:
        d = r["data"]
        if r["kind"] == "approval_result":
            return "시간 초과" if d.get("expired") else f"{'승인' if d.get('approved') else '반려'} {d.get('by', '')}".strip()
        return d.get("why") or d.get("args") or d.get("instruction") or d.get("input") or ""
    return _csv("tools", ["시각", "지시한 사람", "업무", "단계", "에이전트", "도구", "구분", "내용"],
                [[r["ts"], r["requested_by"], r["task_id"], r["data"].get("step", ""), r["agent"], r["data"].get("name") or r["data"].get("tool") or "",
                  outcome[r["kind"]], detail(r)] for r in rows])
