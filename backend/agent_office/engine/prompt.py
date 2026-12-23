"""에이전트에게 보낼 지시문을 조립한다(순수 함수)."""
import re

UPSTREAM_LIMIT = 6000
MASKED = re.compile(r"<<(?:SECRET:)?[A-Z_]+:[0-9a-f]{6}>>")


def build_prompt(goal: str, step: dict, worker: dict, upstream: list[dict], knowledge: list[dict], feedback: str) -> str:
    sections = [("너의 역할", worker["role"].strip()), ("전체 목표", goal)]
    sections.append(("앞 단계 결과", "\n\n".join(
        f"### {u['agent']} 의 결과\n{(u['result'] or '(답 없음)')[:UPSTREAM_LIMIT]}" for u in upstream)))
    sections.append(("참고 자료: 자동 검색 결과라 틀릴 수 있음", "\n\n".join(
        f"### {h['title']} ({h['source']}/{h['path']})\n{h['text']}" for h in knowledge)))
    how = ["현재 폴더 안에서만 작업한다. 인계 기록은 NOTES.md 에 있다."]
    if step["readonly"]:
        how.append("이 단계는 읽기 전용이다. 파일을 만들거나 고치지 않는다.")
    if step["touches"]:
        how.append(f"만들거나 고칠 곳: {', '.join(step['touches'])}")
    if step["verify"]:
        check = step["verify"]
        wanted = f" 출력에서 정규식 `{check['regex']}` 을 찾으면 통과다." if check["regex"] else ""
        how.append(f"끝나면 `{' '.join(check['argv'])}` 로 자동 확인한다.{wanted} 이 명령은 그대로 쓰면 승인 없이 실행할 수 있다.")
    if MASKED.search(f"{goal}\n{step['instruction']}"):
        how.append("<<종류:기호>> 모양은 개인정보나 비밀값을 가린 자리다. 원래 값은 알 수 없으니 추측하지 말고, 이 표식을 처리하는 코드나 시험도 만들지 않는다. "
                   "예시 값이 필요하면 직접 지어낸 값을 쓰고, 가려진 값이 꼭 있어야 하는 일이면 무엇이 필요한지 답에 적는다.")
    how += ["맡은 일만 한다. 다음 단계의 일을 앞당겨 하지 않는다.", "끝나면 결과를 마크다운으로 읽기 좋게 답한다."]
    sections.append(("진행 방법", "\n".join(f"- {line}" for line in how)))
    sections.append(("맡은 일", step["instruction"] or "전체 목표에서 네 역할에 해당하는 일을 한다."))
    sections.append(("다시 할 일", feedback))
    return "\n\n".join(f"[{title}]\n{body}" for title, body in sections if body)
