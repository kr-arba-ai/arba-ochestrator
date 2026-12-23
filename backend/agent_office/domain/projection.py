"""이벤트 기록만 남아 있는 예전 업무를 단계별 결과로 되살린다(순수 함수)."""

STEP_STATE = {"done": "done", "failed": "failed"}


def steps_from_events(events: list[dict], plan: list[dict] | None, task_status: str) -> list[dict]:
    """handoff 가 단계의 시작이고, 그 담당의 마지막 message 가 그 단계의 결과다."""
    out: list[dict] = []
    current: dict[str, dict] = {}   # 담당 -> 지금 맡은 단계
    specs = {s.get("id"): s for s in plan or []}
    for e in events:
        data, kind = e["data"], e["kind"]
        if kind == "handoff" and data.get("to"):
            sid = data.get("step") or f"s{len(out) + 1}"
            step = next((s for s in out if s["id"] == sid), None)
            if step is None:
                step = _blank(sid, data["to"], data.get("instruction", ""), specs.get(sid))
                out.append(step)
            step.update(status="running", attempt=step["attempt"] + 1, started_at=step["started_at"] or e["ts"])
            current[data["to"]] = step
        elif kind == "message" and e["agent"] in current and data.get("text"):
            current[e["agent"]]["result"] = data["text"]
        elif kind == "status" and e["agent"] in current:
            step = current[e["agent"]]
            if data.get("state") == "error":
                step.update(status="failed", error=data.get("message", ""), finished_at=e["ts"])
            elif data.get("state") == "idle":
                step.update(status="done", finished_at=e["ts"])
        elif kind == "step":
            for step in out:
                if step["id"] == data.get("step"):
                    step.update(status=STEP_STATE.get(data.get("state"), step["status"]), error=data.get("error") or "",
                                finished_at=e["ts"])
    started = {s["id"] for s in out}
    out += [_blank(s["id"], s["agent"], s.get("instruction", ""), s) for s in plan or [] if s.get("id") and s["id"] not in started]
    if task_status not in ("running", "waiting_approval"):
        for step in out:
            if step["status"] == "running":
                step["status"] = "interrupted"
            elif step["status"] == "pending":
                step["status"] = "skipped"
    return out


def _blank(sid: str, agent: str, instruction: str, spec: dict | None) -> dict:
    spec = spec or {}
    return {"id": sid, "agent": agent, "instruction": instruction, "after": spec.get("after") or [],
            "touches": spec.get("touches") or [], "readonly": bool(spec.get("readonly")), "verify": spec.get("verify"),
            "approval": bool(spec.get("approval")), "max_retries": spec.get("max_retries", 2),
            "status": "pending", "attempt": 0, "result": "", "error": "", "started_at": None, "finished_at": None}
