"""BM25 순위(항상 양수인 idf)와, 질문의 핵심어가 몇 개나 들어 있는지."""
import math
from collections import Counter


class BM25:
    def __init__(self, docs: list[list[str]], k1: float = 1.5, b: float = 0.75):
        self.k1, self.b = k1, b
        self.counts = [Counter(d) for d in docs]
        self.lengths = [len(d) for d in docs]
        self.average = sum(self.lengths) / len(docs) if docs and sum(self.lengths) else 1.0
        frequency = Counter(t for c in self.counts for t in c)
        self.idf = {t: math.log(1 + (len(docs) - f + 0.5) / (f + 0.5)) for t, f in frequency.items()}

    def rank(self, query: list[str]) -> list[tuple[int, float, int]]:
        """(문서 순번, 점수, 맞은 핵심어 수). 하나라도 맞은 것만 점수가 높은 순으로."""
        terms = set(query)
        out = []
        for i, counts in enumerate(self.counts):
            hit = [t for t in terms if t in counts]
            if not hit:
                continue
            norm = self.k1 * (1 - self.b + self.b * self.lengths[i] / self.average)
            score = sum(self.idf[t] * counts[t] * (self.k1 + 1) / (counts[t] + norm) for t in hit)
            out.append((i, score, len(hit)))
        return sorted(out, key=lambda x: -x[1])
