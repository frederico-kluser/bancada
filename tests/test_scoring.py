from bancada.scoring import (
    extract_final_number,
    gsm8k_gold,
    letters,
    normalize_number,
    numbers_match,
    percentile,
    seeded_sample,
    stratified_ci,
    wilson,
)


def test_wilson_bounds():
    low, high = wilson(75, 100)
    assert 0.65 < low < 0.75 < high < 0.83
    assert wilson(0, 0) == (0.0, 0.0)
    low, high = wilson(0, 10)
    assert low == 0.0 and 0.2 < high < 0.35
    low, high = wilson(10, 10)
    assert high == 1.0 and 0.65 < low < 0.8


def test_normalize_number():
    assert normalize_number("$1,234.50") == "1234.5"
    assert normalize_number("42.") == "42"
    assert normalize_number("-7") == "-7"
    assert normalize_number("abc") is None
    assert normalize_number(None) is None


def test_extract_final_number_prefers_answer_line():
    text = "First 3 apples, then 5 more.\nSo 3 + 5 = 8.\nAnswer: 8"
    assert extract_final_number(text) == "8"
    assert extract_final_number("The total is \\boxed{1,200}.") == "1200"
    assert extract_final_number("Resposta: 15 reais") == "15"
    assert extract_final_number("We get 12 then 18") == "18"
    assert extract_final_number("") is None
    assert extract_final_number("no digits here") is None


def test_gsm8k_gold_and_match():
    assert gsm8k_gold("Janet sells 16 - 3 - 4 = <<16-3-4=9>>9 eggs.\n#### 18") == "18"
    assert numbers_match("18", "18")
    assert numbers_match("18.0", "18")
    assert not numbers_match("17", "18")
    assert not numbers_match(None, "18")


def test_seeded_sample_is_deterministic_and_sorted():
    a = seeded_sample(1000, 50, 1234, "mmlu")
    b = seeded_sample(1000, 50, 1234, "mmlu")
    c = seeded_sample(1000, 50, 1234, "arc")
    assert a == b
    assert a != c
    assert a == sorted(a) and len(set(a)) == 50
    assert seeded_sample(10, 0, 1, "x") == list(range(10))
    assert seeded_sample(10, 99, 1, "x") == list(range(10))


def test_percentile_and_letters():
    assert percentile([1, 2, 3, 4], 0.5) == 2.5
    assert percentile([], 0.5) == 0.0
    assert letters(4) == ["A", "B", "C", "D"]


def test_stratified_ci_contains_macro_mean():
    strata = [(9, 10), (2, 10), (50, 100)]
    macro = (0.9 + 0.2 + 0.5) / 3
    low, high = stratified_ci(strata)
    assert 0.0 <= low < macro < high <= 1.0
    assert stratified_ci([(3, 10)]) == wilson(3, 10)
    assert stratified_ci([]) == (0.0, 0.0)
    # A stratum at 100% still leaves an interval that is not degenerate.
    low, high = stratified_ci([(10, 10), (10, 10)])
    assert low < 1.0 and high == 1.0
