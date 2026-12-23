import pytest

from agent_office.domain.plan import PlanError, missing_outputs, normalize, startable
from agent_office.domain.policy import Policy, clean
from agent_office.domain.projection import steps_from_events
from agent_office.engine.planner import find_steps
from agent_office.domain.korean import stray_words
from agent_office.domain.repeat import repeat_scope
from agent_office.guard.filter import mask


def ids(steps):
    return [s["id"] for s in steps]


def test_after_defaults_to_previous_step():
    assert [s["after"] for s in normalize([{"agent": "a"}, {"agent": "b"}])] == [[], ["s1"]]


@pytest.mark.parametrize("steps", [
    [], [{"agent": ""}], [{"id": "x", "agent": "a"}, {"id": "x", "agent": "b"}],
    [{"id": "x", "agent": "a", "after": ["y"]}], [{"id": "x", "agent": "a", "after": ["y"]}, {"id": "y", "agent": "a", "after": ["x"]}],
    [{"agent": "a", "verify": {"argv": ["cmd", "/c", "del"]}}],
])
def test_bad_plans_are_rejected(steps):
    with pytest.raises(PlanError):
        normalize(steps)


def test_startable_respects_files_agents_and_limit():
    steps = normalize([
        {"id": "a", "agent": "1", "after": [], "touches": ["src/x.py"]},
        {"id": "b", "agent": "2", "after": [], "touches": ["src"]},
        {"id": "c", "agent": "3", "after": [], "touches": ["docs"]},
        {"id": "d", "agent": "4", "after": [], "readonly": True},
        {"id": "e", "agent": "5", "after": [], "touches": []},
    ])
    assert ids(startable(steps, set(), set(), 10)) == ["a", "c", "d"]
    assert ids(startable(steps, set(), set(), 2)) == ["a", "c"]
    assert ids(startable(steps, {"a"}, {"c"}, 10)) == ["b", "d"]


def test_missing_outputs_ignores_folders_and_patterns():
    step = normalize([{"agent": "a", "touches": ["out/a.md", "docs", "*.py"]}])[0]
    assert missing_outputs(step, set()) == ["out/a.md"]
    assert missing_outputs(step, {"out/a.md"}) == []


def test_policy_decisions_and_validation():
    p = Policy({"deny_tools": ["mcp__*__delete*"], "ask_tools": ["run_command"]})
    assert [p.decide(t) for t in ("mcp__x__delete_all", "run_command", "read_file")] == ["deny", "ask", "allow"]
    for bad in ({"max_parallel": 0}, {"guard_pii": "x"}, {"nope": 1}, {"ask_tools": "run"}):
        with pytest.raises(ValueError):
            clean(bad)


def test_legacy_events_become_steps():
    def ev(agent, kind, **data):
        return {"agent": agent, "kind": kind, "data": data, "ts": 1}
    events = [ev("supervisor", "handoff", to="qa", instruction="찾기"), ev("qa", "message", text="중간"), ev("qa", "message", text="답"),
              ev("qa", "status", state="idle"), ev("supervisor", "handoff", to="qa", instruction="다시"), ev("qa", "status", state="error", message="끊김")]
    first, second = steps_from_events(events, None, "failed")
    assert (first["status"], first["result"]) == ("done", "답")
    assert (second["status"], second["error"]) == ("failed", "끊김")


def test_mask_hides_pii_and_secrets_but_not_similar_text():
    m = mask("전화 010-9876-1234, 카드 4111 1111 1111 1111, api_key=abcdefghijkl1234", b"salt")
    assert "1234-5678" not in m.text and "4111" not in m.text and "abcdefghijkl" not in m.text
    assert m.has_secret and "api_key=" in m.text
    assert mask("제12조 2026-12-22 1234567890123", b"salt").text == "제12조 2026-12-22 1234567890123"


def test_plan_json_is_found_inside_prose():
    assert find_steps('생각 {중} ```json\n{"steps": [{"agent": "a"}]}\n``` 끝') == [{"agent": "a"}]
    with pytest.raises(PlanError):
        find_steps("계획이 없습니다")


def test_examples_are_not_masked():
    text = "010-1234-5678, 01012345678, 010-0000-0000, +82 10-1234-5678, +8201012345678, kim@example.com"
    assert mask(text, b"salt").text == text
    assert "<<EMAIL" in mask("kim@example.com.evil.kr", b"salt").text and "<<KR_PHONE" in mask("010-1234-5679", b"salt").text
    for phone in ("+82 10-9876-1234", "+821098761234", "82-10-9876-1234", "+82 010 9876 1234"):
        assert "9876" not in mask(phone, b"salt").text, phone


def test_repeat_scope_covers_the_program_but_not_free_code():
    scope = lambda command: repeat_scope("run_command", command)
    assert scope("python temp.py c2f 100") == "python temp.py" and scope("python -m unittest a -v") == "python -m unittest"
    for exact in ("python -c print(1)", "python ../x.py", "python /x.py", "python a/../../x.py", "python temp.pyc", "git push", "python -m pip install x"):
        assert scope(exact) == exact
    assert repeat_scope("write_file", "python temp.py 1") == "python temp.py 1"


def test_stray_chinese_is_found_but_intended_text_is_not():
    text = "이 도구가 더更高的 생산성을 가져온다고 결론짓습니다. 방어는双层 구조로 되어 있습니다. 연차(年次)는 15일입니다."
    assert stray_words(text, "요약해 줘") == ["更高的", "双层"]
    assert stray_words(text, "双层 이라는 말이 든 자료") == ["更高的"]
    assert not stray_words(text, "중국어를 섞어 써 줘") and not stray_words("你好 는 안녕", "인사말") and not stray_words("한국어만 있습니다", "")
