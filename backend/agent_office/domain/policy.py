"""실행 정책. 이전 버전과 같은 settings.policy 값을 함께 쓴다. 도구 이름 패턴은 fnmatch(대소문자 구분 없음)."""
import fnmatch

DEFAULTS = {
    "allow_tools": [],              # 비우면 차단 목록에 없는 도구는 모두 허용
    "deny_tools": [],
    "ask_tools": ["run_command"],   # 실행 전에 사람 결재가 필요한 도구
    "approve_steps": [],            # 시작 전에 결재가 필요한 구성원 id
    "command_allow": ["python"],
    "max_workflow_steps": 20,
    "max_step_retries": 3,
    "max_parallel": 3,
    "max_tool_calls_per_step": 8,
    "max_cost_usd_per_task": 5.0,   # 0 이면 제한 없음
    "approval_timeout_sec": 900,
    "guard_enabled": True,
    "guard_pii": "mask",            # mask | off
    "guard_secrets": "block",       # block | mask | off
    "cli_deny_tools": ["Read(**/.env*)", "Read(**/*.pem)", "Read(**/id_rsa*)",
                       "Bash(rm -rf:*)", "Bash(del /s:*)", "Bash(Remove-Item -Recurse:*)"],
}
_LISTS = [k for k, v in DEFAULTS.items() if isinstance(v, list)]
_CHOICES = {"guard_pii": ("mask", "off"), "guard_secrets": ("block", "mask", "off")}
_RANGES = {"max_workflow_steps": (1, 100), "max_step_retries": (0, 10), "max_parallel": (1, 10),
           "max_tool_calls_per_step": (1, 100), "max_cost_usd_per_task": (0, 10_000), "approval_timeout_sec": (30, 86_400)}


class Policy:
    def __init__(self, data: dict | None = None):
        self.data = {**DEFAULTS, **(data or {})}

    def __getitem__(self, key: str):
        return self.data[key]

    def decide(self, tool: str) -> str:
        """allow | deny | ask"""
        if _match(tool, self["deny_tools"]) or (self["allow_tools"] and not _match(tool, self["allow_tools"])):
            return "deny"
        return "ask" if _match(tool, self["ask_tools"]) else "allow"


def _match(name: str, patterns: list[str]) -> bool:
    return any(fnmatch.fnmatch(name.lower(), p.lower()) for p in patterns)


def clean(changes: dict) -> dict:
    """화면에서 온 변경분을 검증한다. 모르는 항목은 오류로 알려 준다."""
    if unknown := set(changes) - set(DEFAULTS):
        raise ValueError(f"알 수 없는 정책 항목: {', '.join(sorted(unknown))}")
    out = {}
    for key, value in changes.items():
        if key in _LISTS:
            if not isinstance(value, list):
                raise ValueError(f"{key} 는 목록이어야 합니다")
            out[key] = [str(v).strip() for v in value if str(v).strip()]
        elif key in _CHOICES:
            if value not in _CHOICES[key]:
                raise ValueError(f"{key} 는 {', '.join(_CHOICES[key])} 중 하나여야 합니다")
            out[key] = value
        elif key in _RANGES:
            low, high = _RANGES[key]
            number = type(DEFAULTS[key])(value)
            if not low <= number <= high:
                raise ValueError(f"{key} 는 {low} 이상 {high} 이하여야 합니다")
            out[key] = number
        else:
            out[key] = bool(value)
    return out
