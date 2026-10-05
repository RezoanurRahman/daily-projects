"""Calendar regression tests: two-day cadence must survive month and year boundaries."""

import datetime as dt

import pytest

from orchestrator.schedule import ANCHOR_DATE, main, should_build


@pytest.mark.parametrize("date,expected", [
    ("2026-10-04", False),
    ("2026-10-06", False),
    ("2026-10-07", True),
    ("2026-10-08", False),
    ("2026-10-09", True),
    ("2026-10-31", True),
    ("2026-11-01", False),
    ("2026-11-02", True),
])
def test_build_calendar(date, expected):
    assert should_build(dt.date.fromisoformat(date)) is expected


def test_interval_stays_two_days_through_leap_day_and_year_changes():
    days = [ANCHOR_DATE + dt.timedelta(days=n) for n in range(1000)]
    due = [day for day in days if should_build(day)]
    assert dt.date(2028, 2, 29) in days
    assert all((later - earlier).days == 2 for earlier, later in zip(due, due[1:]))


def test_manual_run_bypasses_calendar():
    assert should_build(dt.date(2026, 10, 6), "workflow_dispatch")
    assert not should_build(ANCHOR_DATE, "push")


def test_writes_output_for_workflow_job(tmp_path, monkeypatch):
    output = tmp_path / "output"
    output.write_text("existing=value\n", encoding="utf-8")
    monkeypatch.setenv("GITHUB_OUTPUT", str(output))
    monkeypatch.setenv("GITHUB_EVENT_NAME", "workflow_dispatch")
    main()
    assert output.read_text(encoding="utf-8") == "existing=value\nshould_build=true\n"
