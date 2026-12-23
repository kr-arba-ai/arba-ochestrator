"""로컬 모델(Qwen 등)이 한국어 글에 중국어 낱말을 섞는 버릇을 찾는다(순수 함수)."""
import re

HAN = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff]+")
HANGUL = re.compile(r"[가-힣]")
KANA = re.compile(r"[\u3040-\u30ff]")
GLOSS = re.compile(r"(?<=[가-힣])\([\u3400-\u4dbf\u4e00-\u9fff·, ]+\)")   # 연차(年次) 처럼 일부러 적은 한자
WANTED = re.compile(r"중국어|한자|일본어|번역|중문|일문")
MAX_SHARE = 0.3   # 한자가 이보다 많으면 실수가 아니라 다른 언어로 쓴 글로 본다


def stray_words(text: str, source: str) -> list[str]:
    """한국어 글에 잘못 섞인 중국어 낱말. source(지시문과 읽은 자료)에 있던 낱말은 인용으로 본다."""
    if WANTED.search(source) or KANA.search(text):
        return []
    words = HAN.findall(GLOSS.sub("", text))
    if sum(map(len, words)) > len(HANGUL.findall(text)) * MAX_SHARE:
        return []
    return list(dict.fromkeys(w for w in words if w not in source))


def lines_with(text: str, words: list[str]) -> list[int]:
    return [i for i, line in enumerate(text.split("\n")) if any(w in line for w in words)]
