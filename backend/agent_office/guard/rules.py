"""가림 규칙: 한국어 개인정보와 비밀값. 이전 버전과 같은 규칙·표식을 써서 기존 기록과 섞여도 같은 값은 같은 표식이 된다."""
import re
from dataclasses import dataclass


@dataclass(frozen=True)
class Rule:
    name: str
    pattern: re.Pattern
    secret: bool = False
    group: int = 0       # 가릴 부분(0 = 전체)
    luhn: bool = False   # 카드번호 검증


def _pii(name, pattern, **kw):
    return Rule(name, re.compile(pattern), **kw)


def _secret(name, pattern, **kw):
    return Rule(name, re.compile(pattern), secret=True, **kw)


RULES = [
    _pii("KR_RRN", r"(?<![\d+])\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])-?[1-8]\d{6}(?!\d)"),
    _pii("KR_PHONE", r"(?<!\d)(?:(?:\+82|0082|82(?=[-. ]))[-. ]?0?1[016789]|01[016789]|0(?:2|[3-6]\d|70))[-. ]?\d{3,4}[-. ]?\d{4}(?!\d)"),
    _pii("EMAIL", r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}"),
    _pii("KR_BIZ_NO", r"(?<!\d)\d{3}-\d{2}-\d{5}(?!\d)"),
    _pii("CARD", r"(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)", luhn=True),
    _secret("AWS", r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b"),
    _secret("GITHUB", r"\bgh[pousr]_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{50,}\b"),
    _secret("ANTHROPIC", r"\bsk-ant-[A-Za-z0-9_-]{20,}"),
    _secret("OPENAI", r"\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}"),
    _secret("GOOGLE", r"\bAIza[0-9A-Za-z_-]{35}\b"),
    _secret("SLACK", r"\bxox[abprs]-[A-Za-z0-9-]{10,}"),
    _secret("STRIPE", r"\b[sr]k_live_[0-9A-Za-z]{16,}"),
    _secret("JWT", r"\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}"),
    _secret("PRIVATE_KEY", r"-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)"),
    _secret("GENERIC", r"(?i)\b(?:api[_-]?key|secret|token|passwd|password|pwd)\b[\"']?\s*[:=]\s*[\"']?([A-Za-z0-9_\-/+=.]{12,})", group=1),
]


# 누구의 것도 아닌 예시 값. 가리면 "이 형식을 처리하는 코드를 만들어 줘" 같은 일이 엉뚱하게 바뀐다.
EXAMPLES = re.compile(r"(?:010|\+?82[-. ]?0?10)[-. ]?(?:1234[-. ]?5678|0000[-. ]?0000)|.+@(?:[\w-]+\.)*example\.(?:com|org|net)", re.I)


def is_example(text: str) -> bool:
    return bool(EXAMPLES.fullmatch(text))


def luhn_ok(text: str) -> bool:
    digits = [int(c) for c in text if c.isdigit()]
    if not 13 <= len(digits) <= 19:
        return False
    odd, even = digits[-1::-2], digits[-2::-2]
    return (sum(odd) + sum(sum(divmod(2 * d, 10)) for d in even)) % 10 == 0
