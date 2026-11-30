"""口コミCSVを分類・集計し、画面用のデータを書き出す。

使い方:
    python -m review_insight.main                        # input/reviews.csv があればそれを、なければサンプルを使う
    python -m review_insight.main --input my.csv --output trial
"""

from __future__ import annotations

import argparse
import dataclasses
import json
import logging
import os
import sys
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from . import notify
from .analysis import summarize
from .retry import describe_error
from .reviews import read_reviews, write_classified
from .rules import load_rules

log = logging.getLogger("review_insight")
JST = ZoneInfo("Asia/Tokyo")
DEFAULT_INPUT = Path("input/reviews.csv")
SAMPLE_INPUT = Path("sample/reviews.csv")


def load_dotenv(path: Path) -> None:
    """手元で動かすとき用。.env の内容を環境変数に読み込む(設定済みの値は上書きしない)。"""
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip("\"'"))


def run(args: argparse.Namespace) -> int:
    if args.input:
        input_path, mode = Path(args.input), "real"
    elif DEFAULT_INPUT.exists():
        input_path, mode = DEFAULT_INPUT, "real"
    else:
        input_path, mode = SAMPLE_INPUT, "sample"
    if args.mode:
        mode = args.mode

    rules = load_rules(args.config)
    reviews, skipped = read_reviews(input_path, rules)
    summary = summarize(reviews)
    if skipped:
        log.warning("日付か本文を読めなかった %s 行を飛ばしました", skipped)

    out_dir = Path(args.output)
    write_classified(out_dir / "classified.csv", reviews)
    (out_dir / "summary.json").write_text(
        json.dumps(
            {
                "mode": mode,
                "generated_at": datetime.now(JST).strftime("%Y-%m-%d %H:%M"),
                "skipped": skipped,
                "categories": rules.names,
                "complaint_max_rating": rules.complaint_max_rating,
                # 画面で「どの言葉に当たって、その分類になったか」を示すため、分類の決まりも残す
                "rules": [{"name": c.name, "keywords": list(c.keywords)} for c in rules.categories],
                "negative_words": list(rules.negative_words),
                **dataclasses.asdict(summary),
            },
            ensure_ascii=False,
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    log.info("完了: %s(%s件)を分類しました", input_path, len(reviews))
    for sentence in summary.sentences:
        log.info("  %s", sentence)

    message = notify.build_message(summary, os.environ.get("SITE_URL", ""))
    if message and args.notify:
        failed = notify.send(
            message,
            slack_url=os.environ.get("SLACK_WEBHOOK_URL", ""),
            discord_url=os.environ.get("DISCORD_WEBHOOK_URL", ""),
        )
        return 1 if failed else 0
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="口コミ分析ダッシュボード")
    parser.add_argument("--input", help="口コミのCSV。省略時は input/reviews.csv、なければサンプル")
    parser.add_argument("--config", default="config/categories.toml", help="分類ルール")
    parser.add_argument("--output", default="docs/data", help="結果を書き出すフォルダ")
    parser.add_argument("--mode", choices=["real", "sample"], help="画面の注記用(通常は自動で決まります)")
    parser.add_argument("--notify", action="store_true", help="集計の結果をSlack/Discordに通知する")
    args = parser.parse_args(argv)

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    load_dotenv(Path(".env"))

    try:
        return run(args)
    except Exception as error:  # noqa: BLE001 - 想定外の失敗も通知してから終了する
        log.exception("処理が途中で止まりました")
        if args.notify:
            notify.send(
                f"【口コミ分析】処理が途中で止まりました\n{error if isinstance(error, ValueError) else describe_error(error)}",
                slack_url=os.environ.get("SLACK_WEBHOOK_URL", ""),
                discord_url=os.environ.get("DISCORD_WEBHOOK_URL", ""),
            )
        return 1


if __name__ == "__main__":
    sys.exit(main())
