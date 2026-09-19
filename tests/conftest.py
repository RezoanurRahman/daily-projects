"""Shared fixtures: a throwaway repository that looks like a finished run, and a fake `gh`."""

from __future__ import annotations

import os
import subprocess
from pathlib import Path

import pytest

PROJECT_REL = "projects/2026-09-19-leafline"


def git(*args: str, cwd: Path) -> subprocess.CompletedProcess[str]:
    return subprocess.run(["git", *args], cwd=cwd, check=True, text=True, capture_output=True)


def log_subjects(repo: Path, ref: str = "HEAD") -> list[str]:
    out = subprocess.run(
        ["git", "log", "--format=%s", ref], cwd=repo, check=True, text=True, capture_output=True
    ).stdout
    return out.splitlines()


@pytest.fixture
def repo(tmp_path: Path) -> Path:
    """A repository with a project folder, a few project commits, and unrelated commits."""
    root = tmp_path / "daily-projects"
    root.mkdir()
    git("init", "-q", "-b", "main", ".", cwd=root)
    git("config", "user.name", "Run Bot", cwd=root)
    git("config", "user.email", "bot@example.com", cwd=root)
    git("remote", "add", "origin", "git@github.com:RezoanurRahman/daily-projects.git", cwd=root)

    (root / "orchestrator").mkdir()
    (root / "orchestrator" / "main.py").write_text("# orchestrator\n", encoding="utf-8")
    git("add", "-A", cwd=root)
    git("commit", "-q", "-m", "chore: orchestrator", cwd=root)

    project = root / PROJECT_REL
    (project / "src").mkdir(parents=True)
    (project / "package.json").write_text('{"name": "leafline"}\n', encoding="utf-8")
    git("add", "-A", cwd=root)
    git("commit", "-q", "-m", "feat(leafline): Scaffold Leafline project", cwd=root)

    (project / "src" / "index.ts").write_text("export const leafline = true;\n", encoding="utf-8")
    git("add", "-A", cwd=root)
    git("commit", "-q", "-m", "feat(leafline): Implement Koa API", cwd=root)

    # Orchestrator metadata lives inside the project folder and must not be published.
    (project / "PROJECT.json").write_text('{"slug": "leafline"}\n', encoding="utf-8")
    (project / "RUN_SUMMARY.md").write_text("# Run\n", encoding="utf-8")
    git("add", "-A", cwd=root)
    git("commit", "-q", "-m", "chore: record leafline metadata", cwd=root)

    (root / "README.md").write_text("# daily projects\n", encoding="utf-8")
    git("add", "-A", cwd=root)
    git("commit", "-q", "-m", "docs: portfolio table", cwd=root)
    return root


@pytest.fixture
def project_dir(repo: Path) -> Path:
    return repo / PROJECT_REL


@pytest.fixture
def run_dir(tmp_path: Path) -> Path:
    d = tmp_path / "run"
    d.mkdir()
    return d


@pytest.fixture
def fake_gh(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """Put a stand-in `gh` on PATH that enforces the same `--source` rule the real one does.

    `gh repo create --source DIR` refuses DIR unless `git -C DIR rev-parse --git-dir` prints
    exactly `.git` (cli/cli, `isLocalRepo`). Reproducing that rule here turns the leafline
    publication failure into a test that costs nothing to run.
    """
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    calls = tmp_path / "gh-calls.txt"
    script = bin_dir / "gh"
    script.write_text(
        "#!/bin/sh\n"
        f'printf "%s\\n" "$*" >> "{calls}"\n'
        'if [ "$2" = "view" ]; then exit 1; fi\n'  # no repository by that name yet
        'src=""\n'
        'while [ $# -gt 0 ]; do\n'
        '  if [ "$1" = "--source" ]; then src="$2"; fi\n'
        '  shift\n'
        'done\n'
        '[ -n "$src" ] || { echo "no --source" >&2; exit 1; }\n'
        'gitdir=$(git -C "$src" rev-parse --git-dir 2>/dev/null) || {\n'
        '  echo "$src is not a git repository. Run \\`git -C \\"$src\\" init\\` to initialize it" >&2; exit 1; }\n'
        '[ "$gitdir" = ".git" ] || {\n'
        '  echo "$src is not a git repository. Run \\`git -C \\"$src\\" init\\` to initialize it" >&2; exit 1; }\n'
        'exit 0\n',
        encoding="utf-8",
    )
    script.chmod(0o755)
    monkeypatch.setenv("PATH", f"{bin_dir}{os.pathsep}{os.environ['PATH']}")
    return calls
