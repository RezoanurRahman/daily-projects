"""Track estimated API usage and stop starting new work at the configured threshold.

Prices are USD per 1M tokens. Override with the PRICES_JSON environment variable, e.g.
PRICES_JSON='{"gpt-5.6-luna":{"input":5,"cached":0.5,"output":40}}'.
Unknown models charge at the most expensive known rate. That is the safe direction.

Default prices for gpt-5.6-luna and deepseek-flash were set by the owner on 2026-09-18.
"""

from __future__ import annotations

import json
import math
import os
from dataclasses import dataclass, field

DEFAULT_PRICES: dict[str, dict[str, float]] = {
    "gpt-5.6-luna": {"input": 0.2, "cached": 0.02, "output": 1.2},
    "deepseek-flash": {"input": 0.15, "cached": 0.003, "output": 0.6},
    "gpt-5.2": {"input": 1.25, "cached": 0.125, "output": 10.0},
    "gpt-5.2-codex": {"input": 1.25, "cached": 0.125, "output": 10.0},
}


class BudgetExceeded(RuntimeError):
    pass


@dataclass
class Budget:
    max_usd: float
    spent_usd: float = 0.0
    ledger: list[dict] = field(default_factory=list)
    prices: dict[str, dict[str, float]] = field(default_factory=lambda: _load_prices())
    incomplete_stages: list[str] = field(default_factory=list)

    def __post_init__(self) -> None:
        if not math.isfinite(self.max_usd) or self.max_usd <= 0:
            raise ValueError("MAX_USD must be a positive finite number")
        for model, rates in self.prices.items():
            if any(not math.isfinite(rates[key]) or rates[key] < 0 for key in ("input", "cached", "output")):
                raise ValueError(f"Invalid price for {model}")

    def mark_incomplete(self, stage: str) -> None:
        self.incomplete_stages.append(stage)

    def price_for(self, model: str) -> dict[str, float]:
        for name, price in sorted(self.prices.items(), key=lambda item: -len(item[0])):
            if model.startswith(name):
                return price
        return {key: max(p[key] for p in self.prices.values()) for key in ("input", "cached", "output")}

    def charge(self, *, stage: str, model: str, input_tokens: int, cached_tokens: int, output_tokens: int) -> float:
        p = self.price_for(model)
        uncached = max(input_tokens - cached_tokens, 0)
        usd = (uncached * p["input"] + cached_tokens * p["cached"] + output_tokens * p["output"]) / 1_000_000
        self.spent_usd += usd
        self.ledger.append(
            {
                "stage": stage,
                "model": model,
                "input_tokens": input_tokens,
                "cached_tokens": cached_tokens,
                "output_tokens": output_tokens,
                "usd": round(usd, 4),
            }
        )
        return usd

    def remaining(self) -> float:
        return self.max_usd - self.spent_usd

    def check(self, stage: str) -> None:
        if self.spent_usd >= self.max_usd:
            raise BudgetExceeded(f"Budget exhausted before {stage}: spent {self.spent_usd:.2f} of {self.max_usd:.2f} USD")

    def report(self) -> str:
        lines = [f"Total: {self.spent_usd:.4f} USD estimated against {self.max_usd:.2f} USD threshold", ""]
        lines.append("| stage | model | input | cached | output | usd |")
        lines.append("|---|---|---|---|---|---|")
        for e in self.ledger:
            lines.append(
                f"| {e['stage']} | {e['model']} | {e['input_tokens']} | {e['cached_tokens']} | {e['output_tokens']} | {e['usd']:.4f} |"
            )
        if self.incomplete_stages:
            lines.extend(["", "Usage incomplete for: " + ", ".join(self.incomplete_stages)])
        return "\n".join(lines)


def _load_prices() -> dict[str, dict[str, float]]:
    raw = os.environ.get("PRICES_JSON")
    if not raw:
        return dict(DEFAULT_PRICES)
    merged = dict(DEFAULT_PRICES)
    merged.update(json.loads(raw))
    return merged
