"""Every-two-day build calendar, independent of month lengths and optional dependencies."""

from __future__ import annotations

import datetime as dt
import os
from pathlib import Path

# The last daily build was October 5. The next scheduled build is October 7.
ANCHOR_DATE = dt.date(2026, 10, 5)


def should_build(date: dt.date, event_name: str = "schedule") -> bool:
    if event_name == "workflow_dispatch":
        return True
    elapsed = (date - ANCHOR_DATE).days
    return event_name == "schedule" and elapsed >= 0 and elapsed % 2 == 0


def main() -> None:
    date = dt.datetime.now(dt.timezone.utc).date()
    event_name = os.environ.get("GITHUB_EVENT_NAME", "schedule")
    due = should_build(date, event_name)
    print(f"{date}: {'build due' if due else 'rest day'} ({event_name})")
    if output := os.environ.get("GITHUB_OUTPUT"):
        with Path(output).open("a", encoding="utf-8") as stream:
            stream.write(f"should_build={str(due).lower()}\n")


if __name__ == "__main__":
    main()
