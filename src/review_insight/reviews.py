"""口コミCSVの読み込みと、分類結果CSVの書き出し。"""

from __future__ import annotations

import csv
import re
from dataclasses import dataclass
from pathlib import Path

from .rules import Rules, categories_of, is_complaint, mask_contacts

# 入力CSVの見出しは、次のどれかであれば読み取れる
DATE_HEADERS = ("日付", "投稿日", "レビュー日", "date")
RATING_HEADERS = ("評価", "星", "点数", "rating")
TEXT_HEADERS = ("本文", "コメント", "内容", "レビュー", "口コミ", "text", "comment")
PRODUCT_HEADERS = ("商品名", "商品", "product")

# Excelでそのまま開けるよう、見出しは日本語・文字コードはBOM付きUTF-8にする
OUTPUT_FIELDS = ["日付", "商品名", "評価", "判定", "分類", "本文"]
LABEL_COMPLAINT = "不満"
LABEL_OK = "満足"
SEPARATOR = "・"


class InputError(ValueError):
    """入力CSVを読み取れないときのエラー。"""


@dataclass(frozen=True)
class Review:
    date: str  # YYYY-MM-DD
    text: str
    rating: int | None = None
    product: str = ""
    complaint: bool = False
    categories: tuple[str, ...] = ()


def _find(headers: list[str], candidates: tuple[str, ...]) -> str | None:
    lowered = {h.strip().lower(): h for h in headers}
    return next((lowered[c.lower()] for c in candidates if c.lower() in lowered), None)


def _date(value: str) -> str:
    match = re.search(r"(\d{4})\D+(\d{1,2})\D+(\d{1,2})", value or "")
    if not match:
        return ""
    year, month, day = (int(g) for g in match.groups())
    return f"{year:04d}-{month:02d}-{day:02d}" if 1 <= month <= 12 and 1 <= day <= 31 else ""


def _rating(value: str) -> int | None:
    match = re.search(r"\d+(?:\.\d+)?", (value or "").replace("★", "1").replace("☆", ""))
    if value and set(value.strip()) <= {"★", "☆"}:
        return value.count("★") or None
    if not match:
        return None
    number = round(float(match.group(0)))
    return number if 1 <= number <= 5 else None


def read_reviews(path: str | Path, rules: Rules) -> tuple[list[Review], int]:
    """口コミを読み込んで分類する。日付か本文が読めない行は飛ばし、その行数も返す。"""
    path = Path(path)
    raw = path.read_bytes()
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = raw.decode("cp932")  # Excelで保存したCSV(Shift_JIS)にも対応する

    reader = csv.DictReader(text.splitlines())
    headers = reader.fieldnames or []
    date_col, text_col = _find(headers, DATE_HEADERS), _find(headers, TEXT_HEADERS)
    rating_col, product_col = _find(headers, RATING_HEADERS), _find(headers, PRODUCT_HEADERS)
    if not date_col or not text_col:
        raise InputError(
            "CSVに「日付」と「本文」の列が見つかりません。"
            f"見出しを {DATE_HEADERS[0]}・{TEXT_HEADERS[0]}(・{RATING_HEADERS[0]}・{PRODUCT_HEADERS[0]})にしてください"
        )

    reviews: list[Review] = []
    skipped = 0
    for row in reader:
        date = _date(row.get(date_col, ""))
        body = " ".join((row.get(text_col) or "").split())
        if not date or not body:
            skipped += 1
            continue
        rating = _rating(row.get(rating_col, "")) if rating_col else None
        reviews.append(
            Review(
                date=date,
                text=mask_contacts(body),
                rating=rating,
                product=(row.get(product_col) or "").strip() if product_col else "",
                complaint=is_complaint(rules, rating, body),
                categories=tuple(categories_of(rules, body)),
            )
        )
    reviews.sort(key=lambda r: r.date)
    return reviews, skipped


def write_classified(path: str | Path, reviews: list[Review]) -> None:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8-sig", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=OUTPUT_FIELDS, lineterminator="\n")
        writer.writeheader()
        for r in reviews:
            writer.writerow(
                {
                    "日付": r.date,
                    "商品名": r.product,
                    "評価": "" if r.rating is None else str(r.rating),
                    "判定": LABEL_COMPLAINT if r.complaint else LABEL_OK,
                    "分類": SEPARATOR.join(r.categories),
                    "本文": r.text,
                }
            )
