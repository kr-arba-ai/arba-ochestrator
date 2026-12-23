"""에이전트 종류 목록과, 저장된 설정으로 실행기를 만드는 공장."""
import asyncio
import logging
import time

import httpx

from ..config import SECRET_NAME, Settings
from . import api, cli, models
from .base import Provider
from .mock import MockProvider

log = logging.getLogger(__name__)
HEALTH_TTL = 30


class Registry:
    def __init__(self, settings: Settings):
        self.s = settings
        price = {"price_in": "", "price_out": ""}
        # 종류 -> 표시 이름, 분류(cli/api/local), 기본 설정, 화면에 보여 줄 선택지
        self.kinds = {
            "claude_cli": self._kind("Claude Code (구독)", "cli", {"bin": settings.claude_bin, "model": "", "effort": ""},
                                     models.CLAUDE, models.EFFORTS),
            "codex_cli": self._kind("Codex (구독)", "cli", {"bin": settings.codex_bin, "model": "", "effort": ""}, [], ["low", "medium", "high", "xhigh"]),
            "antigravity_cli": self._kind("Antigravity (구독)", "cli", {"bin": settings.antigravity_bin, "model": "", "effort": ""}, [], ["low", "medium", "high"]),
            "local": self._kind("로컬 모델 (Strata)", "local", {"model": "", "base_url": settings.local_base_url, "env_key": "LOCAL_API_KEY"}, [], []),
            "anthropic_api": self._kind("Claude API", "api", {"model": "claude-sonnet-5-6", "effort": "", "env_key": "ANTHROPIC_API_KEY", **price},
                                        models.CLAUDE, models.EFFORTS),
            "openai_api": self._kind("GPT API", "api", {"model": "gpt-6.2-sol", "effort": "", "env_key": "OPENAI_API_KEY", "base_url": "https://api.openai.com/v1", **price},
                                     models.OPENAI, models.EFFORTS),
            "gemini_api": self._kind("Gemini API", "api", {"model": "gemini-helium", "effort": "", "env_key": "GEMINI_API_KEY", **price},
                                     models.GEMINI, ["low", "medium", "high"]),
            "deepseek_api": self._kind("DeepSeek API", "api", {"model": "deepseek-flash", "env_key": "DEEPSEEK_API_KEY", "base_url": "https://api.deepseek.com", **price},
                                       models.DEEPSEEK, []),
        }
        if settings.enable_mock:
            self.kinds["mock"] = self._kind("시험용", "local", {"model": "mock"}, [], [])
        self._health: dict[str, tuple[float, bool, str]] = {}
        self._locks: dict[str, asyncio.Lock] = {}

    @staticmethod
    def _kind(label, group, defaults, shown, efforts) -> dict:
        return {"label": label, "group": group, "defaults": defaults, "models": shown, "efforts": efforts}

    def is_external(self, kind: str) -> bool:
        """프롬프트가 PC 밖으로 나가는 종류인가."""
        return self.kinds[kind]["group"] != "local"

    def config(self, worker: dict) -> dict:
        return {**self.kinds[worker["kind"]]["defaults"], **(worker.get("config") or {})}

    def clean_config(self, kind: str, config: dict) -> dict:
        """이 종류에 있는 설정만 남긴다. 키 값은 받지 않고 환경변수 이름만 받는다."""
        out = {k: str(v).strip() for k, v in config.items() if k in self.kinds[kind]["defaults"]}
        if out.get("env_key") and not SECRET_NAME.match(out["env_key"]):
            raise ValueError("키 이름은 OPENAI_API_KEY 처럼 _API_KEY 나 _TOKEN 으로 끝나야 합니다. 키 값 자체는 .env 에 적으세요")
        if out.get("base_url") and not out["base_url"].startswith(("http://", "https://")):
            raise ValueError("서버 주소는 http:// 나 https:// 로 시작해야 합니다")
        for k in ("price_in", "price_out"):
            if out.get(k):
                float(out[k])
        return out

    def build(self, worker: dict) -> Provider:
        kind = worker["kind"]
        if kind not in self.kinds:
            raise ValueError(f"지원하지 않는 종류: {kind}")
        c, group = self.config(worker), self.kinds[kind]["group"]
        if kind == "mock":
            return MockProvider()
        if group == "cli":
            common = dict(model=c["model"], effort=c["effort"], timeout=self.s.cli_timeout_sec)
            if kind == "claude_cli":
                return cli.ClaudeCode(c["bin"], permission_mode=self.s.claude_permission_mode, allowed_tools=self.s.claude_allowed_tools, **common)
            return (cli.Codex if kind == "codex_cli" else cli.Antigravity)(c["bin"], **common)
        config = api.ApiConfig(model=c["model"], base_url=c.get("base_url", "").rstrip("/"), key_name=c["env_key"], key=self.s.secret(c["env_key"]),
                               effort=c.get("effort", ""), price_in=_number(c.get("price_in")), price_out=_number(c.get("price_out")),
                               timeout=self.s.cli_timeout_sec, local=group == "local", secret=self.s.secret)
        return {"anthropic_api": api.Anthropic, "gemini_api": api.Gemini}.get(kind, api.OpenAICompatible)(config)

    async def health(self, worker: dict, fresh: bool = False) -> dict:
        """연결 상태. 같은 설정은 잠깐 기억해 둔다."""
        if worker["kind"] not in self.kinds:
            return {"ok": False, "detail": f"지원하지 않는 종류: {worker['kind']}"}
        if worker.get("hold_reason"):
            return {"ok": False, "detail": worker["hold_reason"]}
        c = self.config(worker)
        key = f"{worker['kind']}|{c.get('bin') or c.get('base_url', '')}|{c.get('env_key', '')}"
        async with self._locks.setdefault(key, asyncio.Lock()):
            cached = self._health.get(key)
            if fresh or not cached or time.monotonic() - cached[0] > HEALTH_TTL:
                cached = (time.monotonic(), *await self.build(worker).health())
                self._health[key] = cached
        return {"ok": cached[1], "detail": cached[2]}

    async def options(self, kind: str) -> dict:
        """모델·추론강도 선택지. 실제 목록을 못 가져오면 정해 둔 목록을 주고 live=False 로 알린다. 직접 입력도 할 수 있으므로 오류로 보지 않는다."""
        info = self.kinds[kind]
        try:
            found = await self._live_models(kind)
        except Exception as e:
            log.warning("%s 모델 목록을 가져오지 못했습니다: %s", kind, type(e).__name__)
            found = []
        shown = found or info["models"]
        efforts = list(dict.fromkeys(e for m in shown for e in m["efforts"] or [])) if kind == "codex_cli" else info["efforts"]
        return {"models": shown, "efforts": efforts or info["efforts"], "live": bool(found)}

    async def _live_models(self, kind: str) -> list[dict]:
        config = self.kinds[kind]["defaults"]
        key = self.s.secret(config.get("env_key", ""))
        if kind == "claude_cli":
            return await asyncio.to_thread(models.claude_code)
        if kind == "codex_cli":
            return await models.codex(self.s.codex_bin)
        if kind == "antigravity_cli":
            return await models.antigravity(self.s.antigravity_bin)
        if kind == "local":
            async with httpx.AsyncClient(timeout=3) as client:
                return [models.model(name) for name in await self.build({"kind": kind, "config": {}}).models(client)]
        if not key:
            return []
        if kind == "anthropic_api":
            return await models.anthropic(key)
        if kind == "gemini_api":
            return await models.gemini(key)
        return await models.openai(key, config["base_url"]) if kind in ("openai_api", "deepseek_api") else []


def _number(text) -> float | None:
    try:
        return float(text)
    except (TypeError, ValueError):
        return None
