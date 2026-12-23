"""입출력 필터. 가린 값은 <<종류:해시6>> 로 바뀐다. 해시는 이 PC 의 소금값(HMAC)으로 만들어 되돌릴 수 없다."""
import hashlib
import hmac
import secrets
from collections import Counter
from dataclasses import dataclass, field

from ..db.repos.settings import SettingsRepo
from .rules import RULES, is_example, luhn_ok


@dataclass
class Masked:
    text: str
    found: Counter = field(default_factory=Counter)
    has_secret: bool = False


def mask(text: str, salt: bytes, pii: bool = True, secret: bool = True) -> Masked:
    hits = []
    for rule in RULES:
        if (rule.secret and not secret) or (not rule.secret and not pii):
            continue
        for m in rule.pattern.finditer(text):
            if (not rule.luhn or luhn_ok(m.group())) and (rule.secret or not is_example(m.group())):
                hits.append((*m.span(rule.group), rule))
    hits.sort(key=lambda h: (h[0], -(h[1] - h[0])))
    out, pos, result = [], 0, Masked(text)
    for start, end, rule in hits:
        if start < pos:   # 겹치면 먼저 시작한 긴 것만 남긴다
            continue
        tag = hmac.new(salt, text[start:end].encode("utf-8"), hashlib.sha256).hexdigest()[:6]
        out += [text[pos:start], f"<<{'SECRET:' if rule.secret else ''}{rule.name}:{tag}>>"]
        pos = end
        result.found[rule.name] += 1
        result.has_secret |= rule.secret
    result.text = "".join(out) + text[pos:]
    return result


class Guard:
    def __init__(self, settings: SettingsRepo):
        self.settings = settings
        self._salt: bytes | None = None

    async def _get_salt(self) -> bytes:
        if self._salt is None:
            stored = await self.settings.shared("guard_salt")
            if not stored:
                stored = secrets.token_hex(32)
                await self.settings.set_shared("guard_salt", stored)
            self._salt = bytes.fromhex(stored)
        return self._salt

    async def check(self, text: str, pii: bool = True, secret: bool = True) -> Masked:
        return mask(text or "", await self._get_salt(), pii, secret)

    async def clean(self, text: str) -> str:
        """DB·화면에 남기기 전에 항상 거치는 가림."""
        return (await self.check(text)).text

    async def clean_value(self, value):
        """이벤트 데이터처럼 중첩된 값 속의 글자를 모두 가린다."""
        if isinstance(value, str):
            return await self.clean(value)
        if isinstance(value, list):
            return [await self.clean_value(v) for v in value]
        if isinstance(value, dict):
            return {k: await self.clean_value(v) for k, v in value.items()}
        return value
