"""Proposal notification through a GitHub issue.

GitHub emails the repository owner for every new issue. No extra service is needed.
Silently does nothing when GH_TOKEN is absent, for example on a developer machine.
"""

from __future__ import annotations

import logging
import os
import subprocess
from pathlib import Path

from .schemas import ProjectMeta

log = logging.getLogger("notify")


def _gh(*args: str, cwd: Path) -> str | None:
    if not os.environ.get("GH_TOKEN"):
        return None
    r = subprocess.run(["gh", *args], cwd=cwd, text=True, capture_output=True)
    if r.returncode != 0:
        log.warning("gh %s failed: %s", args[0], r.stderr.strip()[-500:])
        return None
    return r.stdout.strip()


def open_proposal_issue(repo: Path, date: str, meta: ProjectMeta, run_url: str) -> str | None:
    """Return the issue URL, or None when notifications are unavailable."""
    body = f"""## {meta.name}

{meta.summary}

| | |
|---|---|
| Frontend | {meta.frontend} |
| Backend | {meta.backend} |
| Storage | {meta.storage} |
| Folder | `projects/{date}-{meta.slug}` |
| Run | {run_url or 'local'} |

This issue closes automatically with the result when the run ends.
"""
    return _gh("issue", "create", "--title", f"Proposal {date}: {meta.name}", "--body", body, "--label", "daily-proposal", cwd=repo)


def close_proposal_issue(repo: Path, issue_url: str, status: str, cost_usd: float, summary: str, known_issues: list[str]) -> None:
    issues = "\n".join(f"- {i}" for i in known_issues) or "- none"
    comment = f"""## Result: {status}

{summary}

Cost: {cost_usd:.2f} USD

Known issues:
{issues}
"""
    _gh("issue", "close", issue_url, "--comment", comment, cwd=repo)
