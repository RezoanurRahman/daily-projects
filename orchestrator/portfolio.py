"""The repository is the memory and the storefront.

Project metadata and run summaries live under ``runs/``. Accepted project code is published to
its own repository, while drafts remain under ``draft/``.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

from .schemas import ProjectMeta
from .secrets import redact

MARK_BEGIN = "<!-- projects:begin -->"
MARK_END = "<!-- projects:end -->"
RUNS_DIR = "runs"
PROJECT_SUFFIX = "-PROJECT.json"
SUMMARY_SUFFIX = "-RUN_SUMMARY.md"
PROJECT_FILE_RE = re.compile(r"^(?P<key>\d{4}-\d{2}-\d{2}-.+)-PROJECT\.json$")

HEADER = """# Daily Projects

Multi-agent software delivery pipeline. The acceptance criteria changed over the course of the project. See the run records for the checks executed on each application.

"""


def runs_dir(repo: Path) -> Path:
    d = repo / RUNS_DIR
    d.mkdir(exist_ok=True)
    return d


def metadata_path(repo: Path, date: str, slug: str) -> Path:
    return runs_dir(repo) / f"{date}-{slug}{PROJECT_SUFFIX}"


def summary_path(repo: Path, date: str, slug: str) -> Path:
    return runs_dir(repo) / f"{date}-{slug}{SUMMARY_SUFFIX}"


def _load(path: Path) -> dict | None:
    try:
        d = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    if not isinstance(d, dict):
        return None
    return d


def _load_root_metadata(path: Path) -> dict | None:
    match = PROJECT_FILE_RE.match(path.name)
    if not match:
        return None
    d = _load(path)
    if d is None:
        return None
    key = match.group("key")
    d["folder"] = key
    d["date"] = key[:10]
    d.setdefault("slug", key[11:])
    d.setdefault("status", "draft")
    return d


def past_projects(repo: Path) -> list[dict]:
    """Load root metadata, with a legacy fallback for an older project folder."""
    out: list[dict] = []
    seen: set[str] = set()

    # runs/ is the current location. The repository root is the legacy location.
    for path in sorted((repo / RUNS_DIR).glob(f"*{PROJECT_SUFFIX}")) + sorted(repo.glob(f"*{PROJECT_SUFFIX}")):
        if (d := _load_root_metadata(path)) and d["folder"] not in seen:
            out.append(d)
            seen.add(d["folder"])

    # Keep old checkouts readable while the repository transitions to root metadata files.
    for kind in ("projects", "draft"):
        base = repo / kind
        if not base.is_dir():
            continue
        for folder in sorted(base.iterdir()):
            if not folder.is_dir() or folder.name in seen:
                continue
            path = folder / "PROJECT.json"
            if not path.is_file():
                continue
            d = _load(path)
            if d is None:
                continue
            d["folder"] = folder.name
            d["date"] = folder.name[:10]
            d["status"] = "accepted" if kind == "projects" else "draft"
            out.append(d)
            seen.add(folder.name)

    return sorted(out, key=lambda d: (d.get("date", ""), d.get("slug", "")))


def past_projects_text(repo: Path) -> str:
    items = past_projects(repo)
    if not items:
        return "(none yet)"
    lines = []
    for d in items:
        lines.append(
            f"- {d['date']} [{d.get('status')}] {d.get('name')} — "
            f"{d.get('frontend')} + {d.get('backend')} — {d.get('summary')}"
        )
    return "\n".join(lines)


def write_readme(repo: Path) -> None:
    items = past_projects(repo)
    rows = [
        "| Date | Project | Stack | Storage | Checks | Run record |",
        "|---|---|---|---|---|---|",
    ]
    for d in reversed(items):
        status = d.get("status", "draft")
        if status == "accepted" and d.get("repository_url"):
            link = f"[{d.get('name')}]({d['repository_url']})"
        elif (repo / "draft" / d["folder"]).is_dir():
            link = f"[{d.get('name')}](draft/{d['folder']}/)"
        else:
            link = f"[{d.get('name')}]({RUNS_DIR}/{d['folder']}{PROJECT_SUFFIX})"
        gates = d.get("gates", {})
        if status != "accepted":
            checks = status.capitalize()
        elif d.get("tested_tree"):
            checks = "Extended + audit"
        elif gates.get("integration") and gates.get("e2e"):
            checks = "Extended"
        else:
            checks = "Initial"
        record = f"[Record]({RUNS_DIR}/{d['folder']}{SUMMARY_SUFFIX})"
        rows.append(
            f"| {d['date']} | {link} | {d.get('frontend')} + {d.get('backend')} | "
            f"{d.get('storage')} | {checks} | {record} |"
        )
    table = "\n".join(rows)
    readme = repo / "README.md"
    if readme.is_file() and MARK_BEGIN in readme.read_text(encoding="utf-8"):
        text = readme.read_text(encoding="utf-8")
        pre, rest = text.split(MARK_BEGIN, 1)
        _, post = rest.split(MARK_END, 1)
        readme.write_text(f"{pre}{MARK_BEGIN}\n{table}\n{MARK_END}{post}", encoding="utf-8")
    else:
        readme.write_text(f"{HEADER}{MARK_BEGIN}\n{table}\n{MARK_END}\n", encoding="utf-8")


def save_meta(repo: Path, date: str, meta: ProjectMeta, extra: dict) -> Path:
    """Write project metadata in the repository root and return its path."""
    d = meta.model_dump()
    d.update(extra)
    path = metadata_path(repo, date, meta.slug)
    path.write_text(redact(json.dumps(d, indent=2) + "\n"), encoding="utf-8")
    return path


def remove_project_metadata(repo: Path, project_rel: str) -> None:
    """Remove metadata files from a project before it is moved or published.

    Uses git rm so that the index and the disk agree. A tracked file that is deleted only from
    disk makes a later `git mv` of the folder fail with "bad source".
    """
    from . import gitops

    paths = [f"{project_rel}/PROJECT.json", f"{project_rel}/RUN_SUMMARY.md"]
    gitops.git("rm", "-q", "-f", "--ignore-unmatch", "--", *paths, cwd=repo, check=False)
    for rel in paths:
        path = repo / rel
        if path.is_file():
            path.unlink()
