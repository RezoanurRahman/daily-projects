"""Shared fixtures: a throwaway repository that looks like a finished run, and a fake `gh`."""

from __future__ import annotations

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
    """Replace network calls while enforcing the standalone-clone precondition."""
    from orchestrator import publish

    calls = tmp_path / "gh-calls.txt"

    def create(repo, source, repository, description, token):
        publish.assert_gh_source_dir(source)
        calls.write_text(f"repo create {repository}", encoding="utf-8")
        return subprocess.CompletedProcess([], 0, stdout="", stderr="")

    monkeypatch.setattr(publish, "_repository_info", lambda repository, token: None)
    monkeypatch.setattr(publish, "_create_remote", create)
    return calls
