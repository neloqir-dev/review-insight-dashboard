import pytest

from review_insight.rules import (
    MASK,
    OTHER,
    ConfigError,
    categories_of,
    is_complaint,
    load_rules,
    mask_contacts,
    parse_rules,
)

RULES = parse_rules(
    {
        "complaint_max_rating": 3,
        "negative_words": ["残念", "遅い"],
        "categories": [
            {"name": "配送・到着", "keywords": ["配送", "届"]},
            {"name": "梱包", "keywords": ["梱包", "箱"]},
            {"name": "サイズ・量", "keywords": ["サイズ"]},
        ],
    }
)


def test_repository_rules_are_valid():
    rules = load_rules("config/categories.toml")
    assert rules.complaint_max_rating == 3
    assert "配送・到着" in rules.names and rules.names[-1] == OTHER


def test_rating_decides_complaint_when_present():
    assert is_complaint(RULES, 1, "最高でした") is True
    assert is_complaint(RULES, 3, "ふつう") is True
    assert is_complaint(RULES, 4, "残念な点もありました") is False


def test_negative_words_decide_when_rating_is_missing():
    assert is_complaint(RULES, None, "到着が遅いです") is True
    assert is_complaint(RULES, None, "とても良かったです") is False


def test_a_review_can_belong_to_several_categories():
    assert categories_of(RULES, "配送が遅く、箱もつぶれていました") == ["配送・到着", "梱包"]


def test_unmatched_review_goes_to_other():
    assert categories_of(RULES, "自分には合いませんでした") == [OTHER]


def test_full_width_and_half_width_are_treated_the_same():
    assert categories_of(RULES, "ｻｲｽﾞが合いません") == ["サイズ・量"]


def test_contacts_are_masked():
    text = mask_contacts("連絡は taro.yamada@example.com か 090-1234-5678 までお願いします")
    assert "example.com" not in text and "1234" not in text
    assert text.count(MASK) == 2
    assert mask_contacts("注文番号は 12345 です") == "注文番号は 12345 です"


@pytest.mark.parametrize(
    "data, expected",
    [
        ({}, "1件も"),
        ({"categories": [{"name": "", "keywords": ["a"]}]}, "name"),
        ({"categories": [{"name": "梱包", "keywords": []}]}, "keywords"),
        ({"categories": [{"name": OTHER, "keywords": ["a"]}]}, "使えません"),
        ({"categories": [{"name": "梱包", "keywords": ["a"]}, {"name": "梱包", "keywords": ["b"]}]}, "使えません"),
        ({"complaint_max_rating": 9, "categories": [{"name": "梱包", "keywords": ["a"]}]}, "complaint_max_rating"),
    ],
)
def test_invalid_rules_are_rejected(data, expected):
    with pytest.raises(ConfigError, match=expected):
        parse_rules(data)
