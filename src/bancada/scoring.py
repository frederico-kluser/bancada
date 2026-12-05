"""Pure scoring helpers: confidence intervals, answer extraction and normalisation."""

from __future__ import annotations

import math
import random
import re
import statistics
from collections.abc import Sequence

_NUMBER = r"-?\$?\s?\d[\d,]*(?:\.\d+)?"
_ANSWER_LINE = re.compile(rf"(?:final answer|answer|resposta)\s*(?:is|é|:)?\s*[:=]?\s*\**\s*({_NUMBER})", re.I)
_BOXED = re.compile(r"\\boxed\{\s*([^{}]+?)\s*\}")
_ANY_NUMBER = re.compile(_NUMBER)


def wilson(correct: int, n: int, z: float = 1.959963984540054) -> tuple[float, float]:
    """Wilson score interval for a binomial proportion (95% by default)."""
    if n <= 0:
        return (0.0, 0.0)
    p = correct / n
    denom = 1 + z * z / n
    centre = (p + z * z / (2 * n)) / denom
    margin = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / denom
    low = 0.0 if correct == 0 else max(0.0, centre - margin)
    high = 1.0 if correct == n else min(1.0, centre + margin)
    return (low, high)


def stratified_ci(strata: Sequence[tuple[int, int]], z: float = 1.959963984540054) -> tuple[float, float]:
    """95% interval for an unweighted mean of per-stratum proportions (a macro average).

    Normal approximation of the stratified variance, sum(p(1-p)/n) / k^2, using
    Agresti-Coull adjusted proportions so a stratum at 0% or 100% still adds
    uncertainty. One stratum falls back to the Wilson interval.
    """
    usable = [(correct, n) for correct, n in strata if n > 0]
    if not usable:
        return (0.0, 0.0)
    if len(usable) == 1:
        return wilson(*usable[0], z=z)
    k = len(usable)
    centre = sum(correct / n for correct, n in usable) / k
    variance = 0.0
    for correct, n in usable:
        n_adj = n + z * z
        p_adj = (correct + z * z / 2) / n_adj
        variance += p_adj * (1 - p_adj) / n_adj
    margin = z * math.sqrt(variance) / k
    return (max(0.0, centre - margin), min(1.0, centre + margin))


def normalize_number(text: str | None) -> str | None:
    """'$1,234.50' -> '1234.5'; returns None when there is no number."""
    if text is None:
        return None
    cleaned = text.replace("$", "").replace(",", "").replace(" ", "").strip().rstrip(".")
    try:
        value = float(cleaned)
    except ValueError:
        return None
    if math.isnan(value) or math.isinf(value):
        return None
    if value == int(value):
        return str(int(value))
    return repr(round(value, 6)).rstrip("0").rstrip(".")


def extract_final_number(text: str) -> str | None:
    """Find the model's final numeric answer: 'Answer: X', \\boxed{X}, else the last number."""
    if not text:
        return None
    for pattern in (_BOXED, _ANSWER_LINE):
        matches = pattern.findall(text)
        if matches:
            number = _ANY_NUMBER.search(matches[-1])
            if number:
                return normalize_number(number.group(0))
    numbers = _ANY_NUMBER.findall(text)
    return normalize_number(numbers[-1]) if numbers else None


def gsm8k_gold(answer: str) -> str | None:
    """GSM8K gold answers end with '#### <number>'."""
    if "####" not in answer:
        return extract_final_number(answer)
    return normalize_number(answer.split("####")[-1].strip())


def numbers_match(predicted: str | None, gold: str | None, tol: float = 1e-6) -> bool:
    if predicted is None or gold is None:
        return False
    try:
        return abs(float(predicted) - float(gold)) <= tol * max(1.0, abs(float(gold)))
    except ValueError:
        return predicted == gold


def seeded_sample(n_total: int, n_wanted: int, seed: int, salt: str) -> list[int]:
    """Deterministic subset of indices: identical for every model, platform and Python 3.x.

    ``random.Random`` seeded with a str hashes it with SHA-512 (seed version 2),
    so the order does not depend on PYTHONHASHSEED.
    """
    indices = list(range(n_total))
    rng = random.Random(f"bancada:{seed}:{salt}")  # noqa: S311 - sampling, not security
    rng.shuffle(indices)
    if n_wanted <= 0 or n_wanted >= n_total:
        return sorted(indices)
    return sorted(indices[:n_wanted])


def percentile(values: Sequence[float], q: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    k = (len(ordered) - 1) * q
    lo, hi = math.floor(k), math.ceil(k)
    if lo == hi:
        return ordered[int(k)]
    return ordered[lo] + (ordered[hi] - ordered[lo]) * (k - lo)


def mean(values: Sequence[float]) -> float:
    return statistics.fmean(values) if values else 0.0


def letters(n: int) -> list[str]:
    return [chr(ord("A") + i) for i in range(n)]
