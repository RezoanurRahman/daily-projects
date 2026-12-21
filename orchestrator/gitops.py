"""Thin git helpers. One worktree per builder prevents file collisions during parallel work."""

from __future__ import annotations

import subprocess
from pathlib import Path

from .secrets import check_staged


def git(*args: str, cwd: Path, check: bool = True, env: dict[str, str] | None = None) -> subprocess.CompletedProcess[str]:
    return subprocess.run(["git", *args], cwd=cwd, check=check, text=True, capture_output=True, env=env)


def head(repo: Path) -> str:
    return git("rev-parse", "HEAD", cwd=repo).stdout.strip()


def current_branch(repo: Path) -> str:
    return git("rev-parse", "--abbrev-ref", "HEAD", cwd=repo).stdout.strip()


def commit_all(repo: Path, message: str, pathspec: str = ".") -> bool:
    git("add", "-A", pathspec, cwd=repo)
    if git("diff", "--staged", "--quiet", cwd=repo, check=False).returncode == 0:
        return False
    check_staged(repo)
    git("commit", "-q", "-m", message, cwd=repo)
    return True


def add_worktree(repo: Path, path: Path, branch: str, base: str) -> None:
    git("worktree", "add", "-q", "-b", branch, str(path), base, cwd=repo)


def remove_worktree(repo: Path, path: Path, branch: str) -> None:
    git("worktree", "remove", "--force", str(path), cwd=repo, check=False)
    git("branch", "-D", branch, cwd=repo, check=False)


def merge(repo: Path, branch: str, message: str) -> bool:
    """Merge `branch` into the current branch. Returns False and leaves the tree clean on conflict."""
    r = git("merge", "--no-ff", "-q", "-m", message, branch, cwd=repo, check=False)
    if r.returncode != 0:
        git("merge", "--abort", cwd=repo, check=False)
        return False
    return True


def clean_project_tree(repo: Path, pathspec: str) -> str | None:
    """Identify a committed project tree, rejecting uncommitted source changes."""
    if git("status", "--porcelain", "--untracked-files=all", "--", pathspec, cwd=repo).stdout:
        return None
    result = git("rev-parse", "--verify", f"HEAD:{pathspec}", cwd=repo, check=False)
    return result.stdout.strip() if result.returncode == 0 else None


def tree(repo: Path, pathspec: str) -> str:
    return git("ls-files", pathspec, cwd=repo).stdout
