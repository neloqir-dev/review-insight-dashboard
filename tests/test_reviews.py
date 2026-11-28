import csv

import pytest

from review_insight.reviews import OUTPUT_FIELDS, InputError, read_reviews, write_classified
from review_insight.rules import load_rules

RULES = load_rules("config/categories.toml")


def write(tmp_path, text, encoding="utf-8"):
    path = tmp_path / "reviews.csv"
    path.write_bytes(text.encode(encoding))
    return path


def test_reads_and_classifies_reviews(tmp_path):
    path = write(
        tmp_path,
        "日付,商品名,評価,本文\n"
        "2026-11-02,商品A,2,箱がつぶれて届きました\n"
        "2026-11-01,商品A,5,とても良いです\n",
    )
    reviews, skipped = read_reviews(path, RULES)
    assert skipped == 0
    assert [r.date for r in reviews] == ["2026-11-01", "2026-11-02"]  # 日付の順に並べる
    bad = reviews[1]
    assert (bad.complaint, bad.rating, bad.product) == (True, 2, "商品A")
    assert bad.categories == ("配送・到着", "梱包")
    assert reviews[0].complaint is False


def test_accepts_other_headers_date_formats_and_star_ratings(tmp_path):
    path = write(
        tmp_path,
        "投稿日,コメント,星\n"
        "2026/1/5,配送が遅い,★★☆☆☆\n"
        "2026年2月10日,良い,5.0\n"
        "2026-03-01,ふつう,評価なし\n",
    )
    reviews, _ = read_reviews(path, RULES)
    assert [(r.date, r.rating) for r in reviews] == [("2026-01-05", 2), ("2026-02-10", 5), ("2026-03-01", None)]
    assert reviews[0].product == ""


def test_reviews_without_rating_use_negative_words(tmp_path):
    path = write(tmp_path, "日付,本文\n2026-01-01,残念でした\n2026-01-02,満足です\n")
    reviews, _ = read_reviews(path, RULES)
    assert [r.complaint for r in reviews] == [True, False]


def test_rows_without_date_or_text_are_skipped_and_counted(tmp_path):
    path = write(tmp_path, "日付,本文\n,本文だけ\n2026-01-01,\n日付ではない,本文\n2026-01-02,正しい行\n")
    reviews, skipped = read_reviews(path, RULES)
    assert (len(reviews), skipped) == (1, 3)


def test_shift_jis_file_from_excel_is_readable(tmp_path):
    path = write(tmp_path, "日付,評価,本文\n2026-01-01,1,梱包が雑でした\n", encoding="cp932")
    reviews, _ = read_reviews(path, RULES)
    assert reviews[0].categories == ("梱包",)


def test_missing_required_columns_are_explained(tmp_path):
    with pytest.raises(InputError, match="日付"):
        read_reviews(write(tmp_path, "名前,感想\nA,B\n"), RULES)


def test_personal_contacts_are_not_written_out(tmp_path):
    path = write(tmp_path, "日付,評価,本文\n2026-01-01,1,返信がないので 03-1234-5678 に電話ください\n")
    reviews, _ = read_reviews(path, RULES)
    write_classified(tmp_path / "out" / "classified.csv", reviews)
    text = (tmp_path / "out" / "classified.csv").read_text(encoding="utf-8-sig")
    assert "1234" not in text
    assert reviews[0].categories == ("対応・サポート",)  # 伏せる前の文章で分類する


def test_classified_csv_format(tmp_path):
    path = write(tmp_path, "日付,商品名,評価,本文\n2026-11-02,商品A,2,\"箱がつぶれ、配送も遅い\"\n")
    reviews, _ = read_reviews(path, RULES)
    out = tmp_path / "classified.csv"
    write_classified(out, reviews)
    assert out.read_bytes().startswith(b"\xef\xbb\xbf")  # Excelで文字化けしないためのBOM
    with open(out, encoding="utf-8-sig", newline="") as f:
        rows = list(csv.DictReader(f))
    assert list(rows[0]) == OUTPUT_FIELDS
    assert rows[0]["判定"] == "不満"
    assert rows[0]["分類"] == "配送・到着・梱包"
