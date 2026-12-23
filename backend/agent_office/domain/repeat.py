"""'이 업무에서 다시 묻지 않기' 를 골랐을 때 어디까지 허용할지."""
import re

# 작업 폴더 안의 파이썬 파일이나 시험 도구. 값(인자)만 바꿔 여러 번 돌리는 일이 많다. python -c 처럼 내용이 매번 다른 것은 넣지 않는다
PROGRAM = re.compile(r"python3? (?:-m (?:unittest|pytest)|(?![/\\])(?!\S*\.\.)[\w./\\-]+\.py)(?= |$)")


def repeat_scope(tool: str, detail: str) -> str:
    """다시 묻지 않을 범위. 프로그램 실행은 '무엇을 돌리는지' 까지만 보고, 나머지는 내용이 똑같아야 한다."""
    if tool == "run_command" and (m := PROGRAM.match(detail)):
        return m.group()
    return detail
