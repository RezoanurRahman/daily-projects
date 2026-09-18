"""The repository is the memory and the storefront.

past_projects() feeds the overseer so it does not repeat itself.
write_readme() regenerates the root README table for public visitors.
"""

from __future__ import annotations

import json
from pathlib import Path

from .schemas import ProjectMeta

MARK_BEGIN = "<!-- projects:begin -->"
MARK_END = "<!-- projects:end -->"

HEADER = """# Daily Projects

One full-stack web app per day, built unattended by a GPT-5.6 Luna overseer and DeepSeek builder
agents, verified by executed lint, type check, tests, build, and smoke test before it is committed.

"""


def _load(folder: Path) -> dict | None:
    f = folder / "PROJECT.json"
    if not f.is_file():
        return None
    try:
        d = json.loads(f.read_text())
    except json.JSONDecodeError:
        return None
    d["folder"] = folder.name
    d["date"] = folder.name[:10]
    return d


def past_projects(repo: Path) -> list[dict]:
    out: list[dict] = []
    for kind in ("projects", "draft"):
        base = repo / kind
        if not base.is_dir():
            continue
        for folder in sorted(base.iterdir()):
            if folder.is_dir() and (d := _load(folder)):
                d["status"] = "accepted" if kind == "projects" else "draft"
                out.append(d)
    return out


def past_projects_text(repo: Path) -> str:
    items = past_projects(repo)
    if not items:
        return "(none yet)"
    lines = []
    for d in items:
        lines.append(f"- {d['date']} [{d['status']}] {d.get('name')} — {d.get('frontend')} + {d.get('backend')} — {d.get('summary')}")
    return "\n".join(lines)


def write_readme(repo: Path) -> None:
    items = past_projects(repo)
    rows = [
        "| Date | Project | Stack | Storage | Status | Summary |",
        "|---|---|---|---|---|---|",
    ]
    for d in reversed(items):
        kind = "projects" if d["status"] == "accepted" else "draft"
        link = f"[{d.get('name')}]({kind}/{d['folder']}/)"
        badge = "✅ accepted" if d["status"] == "accepted" else "🚧 draft"
        rows.append(
            f"| {d['date']} | {link} | {d.get('frontend')} + {d.get('backend')} | {d.get('storage')} | {badge} | {d.get('summary')} |"
        )
    table = "\n".join(rows)
    readme = repo / "README.md"
    if readme.is_file() and MARK_BEGIN in readme.read_text():
        text = readme.read_text()
        pre, rest = text.split(MARK_BEGIN, 1)
        _, post = rest.split(MARK_END, 1)
        readme.write_text(f"{pre}{MARK_BEGIN}\n{table}\n{MARK_END}{post}")
    else:
        readme.write_text(f"{HEADER}{MARK_BEGIN}\n{table}\n{MARK_END}\n")


def save_meta(project_dir: Path, meta: ProjectMeta, extra: dict) -> None:
    d = meta.model_dump()
    d.update(extra)
    (project_dir / "PROJECT.json").write_text(json.dumps(d, indent=2) + "\n")
