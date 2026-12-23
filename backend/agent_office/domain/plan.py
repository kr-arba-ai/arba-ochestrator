"""실행 계획 규칙(순수 함수). 단계 = {id, agent, instruction, after, touches, readonly, verify, max_retries, approval}

- after 를 생략하면 바로 앞 단계 뒤에 실행한다.
- 동시에 돌리는 조건: 앞 단계가 모두 끝났고, 고칠 곳(touches)이 겹치지 않고, 담당이 다르다.
- touches 를 적지 않은 쓰기 단계는 어디를 고칠지 모르므로 다른 쓰기 단계와 함께 돌리지 않는다."""
import fnmatch
import re

STEP_ID = re.compile(r"^[A-Za-z0-9_-]{1,40}$")


class PlanError(ValueError):
    """사용자가 고칠 수 있는 계획 오류."""


def normalize(steps: list[dict]) -> list[dict]:
    if not steps:
        raise PlanError("단계가 하나 이상 필요합니다")
    out: list[dict] = []
    for i, raw in enumerate(steps):
        sid = str(raw.get("id") or f"s{i + 1}")
        if not STEP_ID.match(sid):
            raise PlanError(f"단계 id 형식이 잘못됐습니다: {sid}")
        if not raw.get("agent"):
            raise PlanError(f"단계 {sid} 의 담당이 비어 있습니다")
        after = raw.get("after")
        if after is None:
            after = [out[-1]["id"]] if out else []
        out.append({
            "id": sid, "agent": str(raw["agent"]), "instruction": str(raw.get("instruction") or "").strip(),
            "after": list(dict.fromkeys(str(a) for a in after)),
            "touches": [p for p in (_path(t) for t in raw.get("touches") or []) if p],
            "readonly": bool(raw.get("readonly")), "verify": _verify(raw.get("verify")),
            "max_retries": max(0, int(raw["max_retries"] if raw.get("max_retries") is not None else 2)),
            "approval": bool(raw.get("approval")),
        })
    ids = {s["id"] for s in out}
    if len(ids) != len(out):
        raise PlanError("단계 id 가 겹칩니다")
    for s in out:
        if bad := [a for a in s["after"] if a not in ids or a == s["id"]]:
            raise PlanError(f"단계 {s['id']} 의 앞 단계가 잘못됐습니다: {', '.join(bad)}")
    _reject_cycle(out)
    return out


def _verify(v) -> dict | None:
    """단계가 끝난 뒤 코드가 직접 돌리는 확인 명령. 작업 폴더에서 python 만 실행한다."""
    if not v:
        return None
    argv = v.get("argv") if isinstance(v, dict) else None
    if not isinstance(argv, list) or not argv or argv[0] != "python" or not all(isinstance(a, str) for a in argv):
        raise PlanError("통과 확인 명령은 python 으로 시작해야 합니다 (예: python -m unittest)")
    return {"argv": argv, "regex": str(v.get("regex") or ""), "timeout": min(int(v.get("timeout") or 60), 600)}


def _path(p) -> str:
    return str(p).replace("\\", "/").strip().strip("/")


def _reject_cycle(steps: list[dict]) -> None:
    left = {s["id"]: set(s["after"]) for s in steps}
    while left:
        free = {k for k, v in left.items() if not v}
        if not free:
            raise PlanError("단계 연결이 빙글 돌아 순환합니다")
        left = {k: v - free for k, v in left.items() if k not in free}


def overlap(a: str, b: str) -> bool:
    if a in ("*", "**", ".") or b in ("*", "**", "."):
        return True
    return a == b or a.startswith(b + "/") or b.startswith(a + "/") or fnmatch.fnmatch(a, b) or fnmatch.fnmatch(b, a)


def conflicts(a: dict, b: dict) -> bool:
    """두 단계를 동시에 돌리면 안 되는가."""
    if a["agent"] == b["agent"]:
        return True
    if a["readonly"] or b["readonly"]:
        return False
    if not a["touches"] or not b["touches"]:
        return True
    return any(overlap(x, y) for x in a["touches"] for y in b["touches"])


def startable(steps: list[dict], done: set[str], active: set[str], max_parallel: int) -> list[dict]:
    """지금 새로 시작할 수 있는 단계. 돌고 있는 단계와도 충돌하지 않아야 한다."""
    running = [s for s in steps if s["id"] in active]
    picked: list[dict] = []
    for s in steps:
        if len(running) + len(picked) >= max(1, max_parallel):
            break
        if s["id"] in done or s["id"] in active or not set(s["after"]) <= done:
            continue
        if not any(conflicts(s, other) for other in running + picked):
            picked.append(s)
    return picked


def missing_outputs(step: dict, existing: set[str]) -> list[str]:
    """쓰기 단계가 만들겠다고 한 파일(확장자가 있고 와일드카드가 아닌 것) 중 실제로 없는 것."""
    if step["readonly"]:
        return []
    return [t for t in step["touches"] if "." in t.rsplit("/", 1)[-1] and not re.search(r"[*?\[]", t) and t not in existing]
