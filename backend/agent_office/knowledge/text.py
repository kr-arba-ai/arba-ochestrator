"""문서를 검색 조각으로 나누고 한국어 형태소로 토큰화한다. 기존 DB 의 조각과 같은 방식이라 섞어 검색할 수 있다."""
import re
from functools import lru_cache

MAX_CHARS = 700
OVERLAP = 100
ARTICLE = re.compile(r"^제\s?\d+\s?조(?:의\s?\d+)?(?:\s*[\(（][^)）]*[\)）])?")   # 제5조(연차휴가), 제5조의2
HEADING = re.compile(r"^#{1,6}\s")
SENTENCE_END = re.compile(r"(?<=[.!?。다요])\s+|\n{2,}")
CONTENT_TAGS = ("NN", "VV", "VA", "XR", "SL", "SN", "SH")
WORD = re.compile(r"[A-Za-z0-9_]+")


def chunk(text: str, title: str) -> list[str]:
    """제목 줄과 '제N조' 를 경계로 나누고, 조각마다 문서·절 제목을 붙인다."""
    sections, head, body = [], title, []

    def close():
        if "".join(body).strip():
            sections.append((head, "\n".join(body).strip()))

    for line in text.splitlines():
        if article := ARTICLE.match(line.strip()):
            close()
            head, body = article.group(0), [line]
        elif HEADING.match(line):
            close()
            head, body = line.lstrip("# ").strip() or title, []
        else:
            body.append(line)
    close()
    out = []
    for head, section in sections:
        prefix = f"[{title} > {head}]\n" if head != title else f"[{title}]\n"
        out += [prefix + part.strip() for part in _split_long(section) if part.strip()]
    return out


def _split_long(text: str) -> list[str]:
    if len(text) <= MAX_CHARS:
        return [text]
    parts, current = [], ""
    for sentence in SENTENCE_END.split(text):
        if current and len(current) + len(sentence) + 1 > MAX_CHARS:
            parts.append(current)
            current = f"{current[-OVERLAP:]} {sentence}"
        else:
            current = f"{current} {sentence}".strip()
        while len(current) > MAX_CHARS * 2:
            parts.append(current[:MAX_CHARS])
            current = current[MAX_CHARS - OVERLAP:]
    return parts + [current]


@lru_cache(maxsize=1)
def _kiwi():
    from kiwipiepy import Kiwi
    return Kiwi()


def tokenize(text: str) -> list[str]:
    """내용어(명사·동사·형용사·어근·외국어·숫자)만 남긴다. snake_case 같은 식별자는 통째로도 넣는다."""
    tokens = [t.form.lower() for t in _kiwi().tokenize(text) if t.tag.startswith(CONTENT_TAGS)]
    known = set(tokens)
    return tokens + [w.lower() for w in WORD.findall(text) if len(w) > 2 and w.lower() not in known]
