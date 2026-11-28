"""架空の口コミ(約半年分)を作り、sample/reviews.csv に置く。

商品名も口コミの文章も作りもので、実在の商品や購入者とは関係ありません。

使い方:
    python scripts/make_sample_reviews.py
"""

from __future__ import annotations

import csv
import random
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
START = date(2026, 6, 1)
END = date(2026, 11, 26)

PRODUCTS = {
    "【サンプル】コーヒー豆 ブレンド 1kg": 1.3,
    "【サンプル】プロテイン バニラ味 1kg": 1.0,
    "【サンプル】ワイヤレスイヤホン": 0.9,
    "【サンプル】ドッグフード チキン 3kg": 0.7,
}

GOOD = [
    "注文から届くまでが早く、助かりました。",
    "梱包が丁寧で、安心して受け取れました。",
    "品質がよく、リピートしています。",
    "この価格でこの内容なら満足です。",
    "説明どおりの商品でした。",
    "問い合わせへの返信が早く、対応も丁寧でした。",
    "家族にも好評で、また買いたいです。",
    "思っていたより使いやすく、気に入っています。",
    "初めて買いましたが、期待以上でした。",
    "毎回同じ品質で届くので信頼しています。",
]

# 不満の文章(種類ごと)
BAD = {
    "配送": [
        "注文から届くまで1週間以上かかりました。",
        "到着予定日を過ぎても届かず、不安になりました。",
        "発送の連絡がなく、いつ届くのか分かりませんでした。",
        "配送が遅く、必要な日に間に合いませんでした。",
    ],
    "梱包": [
        "箱がつぶれた状態で届きました。",
        "梱包が簡易すぎて、中身が動いていました。",
        "ダンボールが大きすぎて、緩衝材もほとんど入っていませんでした。",
        "外箱がへこんでいて、贈り物には使えませんでした。",
    ],
    "品質": [
        "使い始めて数日で壊れてしまいました。",
        "届いた時点で傷がありました。",
        "以前より品質が落ちたように感じます。",
        "片方だけ動かなくなりました。",
    ],
    "サイズ": [
        "思っていたより量が少なかったです。",
        "サイズが小さく、合いませんでした。",
        "内容量のわりに袋が大きく、保管に困ります。",
    ],
    "価格": [
        "以前より値段が上がっていて、割高に感じます。",
        "送料を入れると高いと感じました。",
        "この内容にしては価格が高すぎると思います。",
    ],
    "説明": [
        "写真と色味が違いました。",
        "説明と違う仕様のものが届きました。",
        "イメージと違い、少しがっかりしました。",
    ],
    "対応": [
        "問い合わせをしましたが、返信がありませんでした。",
        "交換をお願いしたところ、対応に時間がかかりました。",
        "電話がつながらず、困りました。",
    ],
    "その他": [
        "期待していたほどではありませんでした。",
        "自分には合いませんでした。",
    ],
}

# 商品ごとに出やすい不満(重み)
WEIGHTS = {
    "【サンプル】コーヒー豆 ブレンド 1kg": {"配送": 3, "梱包": 3, "品質": 1, "価格": 2, "説明": 1, "対応": 1, "その他": 1},
    "【サンプル】プロテイン バニラ味 1kg": {"配送": 2, "梱包": 2, "サイズ": 3, "価格": 2, "説明": 1, "その他": 1},
    "【サンプル】ワイヤレスイヤホン": {"配送": 2, "品質": 5, "説明": 2, "対応": 3, "価格": 1},
    "【サンプル】ドッグフード チキン 3kg": {"配送": 2, "梱包": 3, "サイズ": 2, "品質": 1, "その他": 2},
}


def main() -> None:
    rng = random.Random("sample-reviews")
    rows = []
    day = START
    while day <= END:
        # 11月は配送の遅れが続いた、という設定(「増えている不満」の例)
        delay_period = day >= date(2026, 10, 28)
        for product, pace in PRODUCTS.items():
            for _ in range(sum(1 for _ in range(3) if rng.random() < 0.22 * pace)):
                complaint = rng.random() < (0.36 if delay_period else 0.22)
                if complaint:
                    weights = dict(WEIGHTS[product])
                    if delay_period:
                        weights["配送"] = weights.get("配送", 1) * 4
                    kinds = rng.choices(list(weights), weights=list(weights.values()), k=rng.choice([1, 1, 1, 2]))
                    text = "".join(rng.choice(BAD[kind]) for kind in dict.fromkeys(kinds))
                    rating = rng.choices([1, 2, 3], weights=[2, 4, 5])[0]
                else:
                    text = "".join(rng.sample(GOOD, k=rng.choice([1, 1, 2])))
                    rating = rng.choices([4, 5], weights=[4, 6])[0]
                    if rng.random() < 0.12:  # 満足だが一言ある口コミ
                        text += rng.choice(["ただ、" + rng.choice(BAD["価格"]), "ただ、" + rng.choice(BAD["梱包"])])
                rows.append({"日付": day.isoformat(), "商品名": product, "評価": rating, "本文": text})
        day += timedelta(days=1)

    out = ROOT / "sample" / "reviews.csv"
    out.parent.mkdir(parents=True, exist_ok=True)
    with open(out, "w", encoding="utf-8-sig", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=["日付", "商品名", "評価", "本文"], lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)
    print(f"サンプルの口コミを {len(rows)} 件作成しました: {out}")


if __name__ == "__main__":
    main()
