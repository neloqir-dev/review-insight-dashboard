"""分類した口コミを集計し、傾向を文章にまとめる。"""

from __future__ import annotations

from collections import Counter
from dataclasses import dataclass, field
from datetime import date, timedelta

from .reviews import Review

WINDOW_DAYS = 30
ALERT_MIN_COUNT = 8  # 直近の件数がこれ未満なら「増えている」とは言わない
ALERT_RATIO = 1.5  # 前の期間の何倍になったら知らせるか


@dataclass
class Trend:
    category: str
    recent: int
    previous: int


@dataclass
class Summary:
    reference_date: str = ""  # 集計の基準日(最も新しい口コミの日付)
    total: int = 0
    complaints: int = 0
    average_rating: float | None = None
    recent_total: int = 0
    recent_complaints: int = 0
    by_category: list[tuple[str, int]] = field(default_factory=list)  # 全期間の不満件数(多い順)
    recent_by_category: list[tuple[str, int]] = field(default_factory=list)
    rising: list[Trend] = field(default_factory=list)
    sentences: list[str] = field(default_factory=list)


def _percent(part: int, whole: int) -> int:
    return round(part / whole * 100) if whole else 0


def _count(reviews: list[Review]) -> Counter:
    counter: Counter = Counter()
    for review in reviews:
        if review.complaint:
            counter.update(review.categories)
    return counter


def summarize(reviews: list[Review]) -> Summary:
    summary = Summary(total=len(reviews))
    if not reviews:
        summary.sentences = ["口コミがまだありません。"]
        return summary

    reference = date.fromisoformat(max(r.date for r in reviews))
    recent_from = (reference - timedelta(days=WINDOW_DAYS - 1)).isoformat()
    previous_from = (reference - timedelta(days=WINDOW_DAYS * 2 - 1)).isoformat()
    recent = [r for r in reviews if r.date >= recent_from]
    previous = [r for r in reviews if previous_from <= r.date < recent_from]

    ratings = [r.rating for r in reviews if r.rating is not None]
    summary.reference_date = reference.isoformat()
    summary.complaints = sum(1 for r in reviews if r.complaint)
    summary.average_rating = round(sum(ratings) / len(ratings), 2) if ratings else None
    summary.recent_total = len(recent)
    summary.recent_complaints = sum(1 for r in recent if r.complaint)
    summary.by_category = _count(reviews).most_common()
    recent_counts, previous_counts = _count(recent), _count(previous)
    summary.recent_by_category = recent_counts.most_common()
    summary.rising = [
        Trend(name, count, previous_counts.get(name, 0))
        for name, count in recent_counts.most_common()
        if count >= ALERT_MIN_COUNT and count >= previous_counts.get(name, 0) * ALERT_RATIO
        and count > previous_counts.get(name, 0)
    ]

    sentences = [
        f"全{summary.total:,}件のうち、不満は{summary.complaints:,}件"
        f"({_percent(summary.complaints, summary.total)}%)です。"
    ]
    if summary.by_category:
        top = summary.by_category[:3]
        sentences.append(
            "不満が多いのは、" + "、".join(f"「{name}」{count:,}件" for name, count in top) + "の順です。"
        )
    sentences.append(
        f"直近{WINDOW_DAYS}日は口コミ{summary.recent_total:,}件、うち不満{summary.recent_complaints:,}件"
        f"({_percent(summary.recent_complaints, summary.recent_total)}%)でした。"
    )
    for trend in summary.rising:
        sentences.append(
            f"「{trend.category}」の不満が増えています"
            f"(前の{WINDOW_DAYS}日 {trend.previous}件 → 直近{WINDOW_DAYS}日 {trend.recent}件)。"
        )
    if not summary.rising and summary.recent_total:
        sentences.append("直近で目立って増えている不満はありません。")
    summary.sentences = sentences
    return summary
