"""分類ルール(TOML)の読み込みと、口コミ1件の分類。"""

from __future__ import annotations

import re
import tomllib
import unicodedata
from dataclasses import dataclass
from pathlib import Path

OTHER = "その他"
MASK = "(連絡先を伏せました)"

_EMAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
_PHONE = re.compile(r"0\d{1,4}[-(（ ]?\d{1,4}[-)） ]?\d{3,4}(?!\d)")


class ConfigError(ValueError):
    """分類ルールの書き方に誤りがあるときのエラー。"""


@dataclass(frozen=True)
class Category:
    name: str
    keywords: tuple[str, ...]


@dataclass(frozen=True)
class Rules:
    categories: tuple[Category, ...]
    negative_words: tuple[str, ...] = ()
    complaint_max_rating: int = 3

    @property
    def names(self) -> list[str]:
        return [c.name for c in self.categories] + [OTHER]


def load_rules(path: str | Path) -> Rules:
    with open(path, "rb") as f:
        return parse_rules(tomllib.load(f))


def parse_rules(data: dict) -> Rules:
    entries = data.get("categories") or []
    if not entries:
        raise ConfigError("分類が1件も書かれていません([[categories]] を追加してください)")
    categories = []
    seen = set()
    for number, entry in enumerate(entries, start=1):
        name = str(entry.get("name", "")).strip()
        keywords = tuple(normalize(str(k)) for k in entry.get("keywords", []) if str(k).strip())
        if not name:
            raise ConfigError(f"{number}件目の分類: name を書いてください")
        if name == OTHER or name in seen:
            raise ConfigError(f"{number}件目の分類: 名前「{name}」は使えません(重複、または予約済み)")
        if not keywords:
            raise ConfigError(f"{number}件目の分類「{name}」: keywords を1つ以上書いてください")
        seen.add(name)
        categories.append(Category(name, keywords))

    threshold = data.get("complaint_max_rating", 3)
    if isinstance(threshold, bool) or not isinstance(threshold, int) or not 1 <= threshold <= 5:
        raise ConfigError("complaint_max_rating は1〜5の整数で書いてください")
    return Rules(
        categories=tuple(categories),
        negative_words=tuple(normalize(str(w)) for w in data.get("negative_words", []) if str(w).strip()),
        complaint_max_rating=threshold,
    )


def normalize(text: str) -> str:
    """全角・半角のゆれをそろえる(「ＯＫ」と「OK」、「ｻｲｽﾞ」と「サイズ」を同じに扱う)。"""
    return unicodedata.normalize("NFKC", text).strip()


def mask_contacts(text: str) -> str:
    """口コミに書かれたメールアドレスと電話番号を伏せる。"""
    return _PHONE.sub(MASK, _EMAIL.sub(MASK, text))


def is_complaint(rules: Rules, rating: int | None, text: str) -> bool:
    if rating is not None:
        return rating <= rules.complaint_max_rating
    normalized = normalize(text)
    return any(word in normalized for word in rules.negative_words)


def categories_of(rules: Rules, text: str) -> list[str]:
    normalized = normalize(text)
    found = [c.name for c in rules.categories if any(k in normalized for k in c.keywords)]
    return found or [OTHER]
