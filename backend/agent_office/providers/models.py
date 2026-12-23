"""고를 수 있는 모델 목록. 되도록 프로그램이나 회사 서버에 직접 물어보고, 물어볼 수 없을 때만 아래 목록을 쓴다.
모델 하나 = {id, name, old(이전 세대인가), efforts(생각하는 정도 선택지. None 이면 종류의 기본 선택지)}"""
import json
import os
from pathlib import Path

import httpx

from .process import run_text

EFFORTS = ["low", "medium", "high", "xhigh", "max"]
TIMEOUT = 8


def model(id: str, name: str = "", old: bool = False, efforts: list[str] | None = None) -> dict:
    return {"id": id, "name": name or id, "old": old, "efforts": efforts}


# 2026-12-22 에 각 회사 공식 문서에서 확인한 목록
_NO_XHIGH = [e for e in EFFORTS if e != "xhigh"]
CLAUDE = [
    model("claude-opus-5-6", "Opus 5.6"), model("claude-sonnet-5-6", "Sonnet 5.6"), model("claude-fable-5-2", "Fable 5.2"), model("claude-haiku-5-5", "Haiku 5.5"),
    model("claude-opus-5-5", "Opus 5.5", True), model("claude-sonnet-5-5", "Sonnet 5.5", True), model("claude-fable-5-1", "Fable 5.1", True),
    model("claude-opus-5", "Opus 5", True), model("claude-sonnet-5", "Sonnet 5", True), model("claude-fable-5", "Fable 5", True),
    model("claude-opus-4-8", "Opus 4.8", True), model("claude-opus-4-7", "Opus 4.7", True), model("claude-opus-4-6", "Opus 4.6", True, _NO_XHIGH),
    model("claude-sonnet-4-6", "Sonnet 4.6", True, _NO_XHIGH), model("claude-haiku-4-5", "Haiku 4.5", True, []),
]
OPENAI = [model("gpt-6.3-astra", "GPT-6.3 Astra"), model("gpt-6.2-sol", "GPT-6.2 Sol"), model("gpt-6.1-terra", "GPT-6.1 Terra"), model("gpt-6-luna", "GPT-6 Luna")]
GEMINI = [
    model("gemini-4-carbon", efforts=EFFORTS[:3]), model("gemini-4-neon", efforts=EFFORTS[:4]), model("gemini-helium", efforts=EFFORTS[:4]),
    model("gemini-4-hydrogen", efforts=EFFORTS[:4]), model("gemini-3.8-flash", old=True), model("gemini-3.6-flash", old=True),
    model("gemini-3.5-flash-lite", old=True), model("gemini-3.1-flash-lite", old=True), model("gemini-3.1-pro-preview", old=True),
]
DEEPSEEK = [model("deepseek-v4-pro", "DeepSeek V4 Pro"), model("deepseek-flash", "DeepSeek Flash")]


def claude_code(home: Path | None = None) -> list[dict]:
    """Claude Code 가 이 계정에서 쓸 수 있는 모델을 받아 둔 파일. 공개된 형식이 아니라서 모양이 다르면 빈 목록을 준다."""
    home = home or Path(os.environ.get("CLAUDE_CONFIG_DIR") or Path.home() / ".claude")
    newest, found = 0, []
    for file in (home / "cache" / "model-catalog").glob("*-cc.json"):
        try:
            data = json.loads(file.read_text(encoding="utf-8"))
            models = [model(m["id"], m.get("name") or "", m.get("section") != "main", (m.get("runtime") or {}).get("effort_levels") or [])
                      for m in data["catalog"]["config"]["models"]]
            if data["fetchedAt"] > newest:
                newest, found = data["fetchedAt"], models
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            continue
    return found


async def codex(binary: str) -> list[dict]:
    _, out = await run_text([binary, "debug", "models"])
    listed = [m for m in json.loads(out[out.index("{"):])["models"] if m.get("visibility") == "list"]
    return [model(m["slug"], m.get("display_name") or "", efforts=[level["effort"] for level in m.get("supported_reasoning_levels") or []]) for m in listed]


async def antigravity(binary: str) -> list[dict]:
    """이름에 생각하는 정도가 이미 들어 있다(gemini-helium-high)."""
    _, out = await run_text([binary, "models"])
    rows = [line.split("\t") for line in out.splitlines() if "\t" in line]
    return [model(row[0].strip(), row[1].strip(), efforts=[]) for row in rows]


async def anthropic(key: str) -> list[dict]:
    data = await _get("https://api.anthropic.com/v1/models?limit=1000", {"x-api-key": key, "anthropic-version": "2023-06-01"})
    known = {m["id"]: m for m in CLAUDE}
    return [{**known.get(m["id"], model(m["id"])), "name": m.get("display_name") or m["id"]} for m in data["data"]]


async def openai(key: str, base_url: str) -> list[dict]:
    """목록에는 음성·그림 모델도 섞여 있어 글을 쓰는 모델만 남긴다."""
    data = await _get(f"{base_url}/models", {"Authorization": f"Bearer {key}"})
    other = ("audio", "realtime", "image", "transcribe", "tts", "embedding", "moderation", "whisper", "live", "voice", "codex")
    ids = sorted((m["id"] for m in data["data"] if not any(word in m["id"] for word in other)), reverse=True)
    known = {m["id"]: m for m in [*OPENAI, *DEEPSEEK]}
    return [known.get(i, model(i, old=True)) for i in sorted(ids, key=lambda i: i not in known)]


async def gemini(key: str) -> list[dict]:
    data = await _get("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000", {"x-goog-api-key": key})
    known, out = {m["id"]: m for m in GEMINI}, []
    for m in data["models"]:
        name = m["name"].removeprefix("models/")
        if name.startswith("gemini") and "generateContent" in m.get("supportedGenerationMethods", []) and not any(w in name for w in ("image", "tts", "live", "audio", "banana")):
            out.append(known.get(name, model(name, old=True)))
    return sorted(out, key=lambda m: m["old"])


async def _get(url: str, headers: dict) -> dict:
    async with httpx.AsyncClient(timeout=TIMEOUT) as client:
        r = await client.get(url, headers=headers)
        r.raise_for_status()
        return r.json()
