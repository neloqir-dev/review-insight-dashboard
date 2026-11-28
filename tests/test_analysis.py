import json
import urllib.error
from datetime import date, timedelta

from review_insight import main as app
from review_insight.analysis import ALERT_MIN_COUNT, summarize
from review_insight.notify import build_message, send
from review_insight.reviews import Review, read_reviews
from review_insight.rules import load_rules

END = date(2026, 11, 30)


def review(days_ago, complaint=True, categories=("配送・到着",), rating=2):
    return Review(
        date=(END - timedelta(days=days_ago)).isoformat(),
        text="本文",
        rating=rating if complaint else 5,
        complaint=complaint,
        categories=tuple(categories),
    )


def test_empty_input():
    summary = summarize([])
    assert summary.total == 0
    assert summary.sentences == ["口コミがまだありません。"]
    assert build_message(summary) is None


def test_totals_and_category_ranking():
    reviews = (
        [review(100)] * 3
        + [review(90, categories=("梱包",))] * 2
        + [review(80, categories=("配送・到着", "梱包"))]
        + [review(70, complaint=False, categories=("価格",))] * 4
    )
    summary = summarize(reviews)
    assert (summary.total, summary.complaints) == (10, 6)
    assert summary.by_category == [("配送・到着", 4), ("梱包", 3)]  # 満足の口コミは数えない
    assert summary.average_rating == 3.2
    assert summary.sentences[0] == "全10件のうち、不満は6件(60%)です。"
    assert summary.sentences[1] == "不満が多いのは、「配送・到着」4件、「梱包」3件の順です。"


def test_recent_window_is_based_on_the_latest_review():
    reviews = [review(0), review(29), review(30), review(59), review(60)]
    summary = summarize(reviews)
    assert summary.reference_date == "2026-11-30"
    assert (summary.recent_total, summary.recent_complaints) == (2, 2)  # 30日ちょうど前は「前の期間」


def test_rising_complaints_are_detected():
    reviews = [review(5)] * 9 + [review(40)] * 4 + [review(5, categories=("梱包",))] * 3
    summary = summarize(reviews)
    assert [(t.category, t.recent, t.previous) for t in summary.rising] == [("配送・到着", 9, 4)]
    assert "「配送・到着」の不満が増えています(前の30日 4件 → 直近30日 9件)。" in summary.sentences


def test_small_or_flat_changes_are_not_reported():
    few = summarize([review(5)] * (ALERT_MIN_COUNT - 1))
    flat = summarize([review(5)] * 10 + [review(40)] * 9)
    assert few.rising == [] and flat.rising == []
    assert flat.sentences[-1] == "直近で目立って増えている不満はありません。"


def test_notification_message():
    summary = summarize([review(5)] * 9 + [review(40)] * 4 + [review(5, complaint=False)] * 11)
    assert build_message(summary, "https://example.github.io/x/").splitlines() == [
        "【口コミ分析】2026-11-25 時点",
        "直近30日: 口コミ 20件 / 不満 9件(45%)",
        "不満が多い点: 配送・到着 9件",
        "⚠ 増えている不満: 配送・到着(前の30日 4件 → 9件)",
        "画面: https://example.github.io/x/",
    ]


def test_send_reports_failed_destinations():
    def post_json(url, payload):
        raise urllib.error.URLError("down")

    assert send("本文", slack_url="https://hooks.slack.example/x", post_json=post_json, sleep=lambda _: None) == ["Slack"]
    assert send("本文") == []


def test_sample_file_is_analyzed_end_to_end(tmp_path):
    assert app.main(["--output", str(tmp_path)]) == 0
    summary = json.loads((tmp_path / "summary.json").read_text(encoding="utf-8"))
    assert summary["mode"] == "sample"
    assert summary["total"] > 300
    assert summary["categories"][-1] == "その他"
    assert summary["rising"][0]["category"] == "配送・到着"  # サンプルに仕込んである「配送の遅れ」を見つける
    lines = (tmp_path / "classified.csv").read_text(encoding="utf-8-sig").splitlines()
    assert len(lines) == summary["total"] + 1


def test_published_demo_data_matches_the_current_rules():
    """公開画面のデータが、今のルールで分類した結果と食い違っていないこと。"""
    published = json.loads(open("docs/data/summary.json", encoding="utf-8").read())
    reviews, _ = read_reviews("sample/reviews.csv", load_rules("config/categories.toml"))
    current = summarize(reviews)
    assert published["total"] == current.total
    assert [tuple(pair) for pair in published["by_category"]] == current.by_category


def test_explicit_input_is_treated_as_real_data(tmp_path):
    source = tmp_path / "mine.csv"
    source.write_text("日付,評価,本文\n2026-01-01,1,梱包が雑でした\n", encoding="utf-8")
    assert app.main(["--input", str(source), "--output", str(tmp_path / "out")]) == 0
    summary = json.loads((tmp_path / "out" / "summary.json").read_text(encoding="utf-8"))
    assert (summary["mode"], summary["total"]) == ("real", 1)


def test_unreadable_input_returns_error(tmp_path):
    source = tmp_path / "bad.csv"
    source.write_text("名前,感想\nA,B\n", encoding="utf-8")
    assert app.main(["--input", str(source), "--output", str(tmp_path / "out")]) == 1
