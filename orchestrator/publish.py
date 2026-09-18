"""Publish an accepted project as a standalone public GitHub repository, with its commit history."""

from __future__ import annotations

import os
import shutil
import subprocess
import tempfile
from pathlib import Path

from . import gitops
from .schemas import ProjectMeta


class PublishError(RuntimeError):
    """Raised when the standalone repository cannot be created or pushed."""


def _repository_owner(repo: Path) -> str:
    configured = os.environ.get("PUBLISH_OWNER") or os.environ.get("GITHUB_REPOSITORY_OWNER")
    if configured:
        return configured

    remote = gitops.git("remote", "get-url", "origin", cwd=repo, check=False).stdout.strip()
    if not remote:
        raise PublishError("PUBLISH_OWNER is missing and origin has no URL")
    remote = remote.removesuffix(".git")
    if "://" in remote:
        remote = remote.split("://", 1)[1]
    elif ":" in remote:
        remote = remote.split(":", 1)[1]
    return remote.split("/", 1)[0]


def _git_identity(repo: Path, key: str, fallback: str) -> str:
    value = gitops.git("config", key, cwd=repo, check=False).stdout.strip()
    return value or fallback


def _repository_exists(repository: str, token: str) -> bool:
    env = dict(os.environ, GH_TOKEN=token)
    r = subprocess.run(["gh", "repo", "view", repository, "--json", "name"], env=env, text=True, capture_output=True)
    return r.returncode == 0


def _free_repository_name(owner: str, base: str, token: str) -> str:
    """Return owner/base, or owner/base-2, owner/base-3, ... if the name is taken."""
    base = base[:90]
    candidate = f"{owner}/{base}"
    n = 2
    while _repository_exists(candidate, token):
        candidate = f"{owner}/{base}-{n}"
        n += 1
        if n > 20:
            raise PublishError(f"no free repository name for {owner}/{base}")
    return candidate


def build_history_worktree(repo: Path, project_rel: str, slug: str, run_dir: Path) -> tuple[Path, str]:
    """Extract the project's commit history with the project folder as root.

    `git subtree split` keeps every commit that touched the folder, with the original author,
    committer, date, and message. A final commit removes the orchestrator's metadata files.
    Returns the worktree path and the temporary branch name.
    """
    branch = f"publish/{slug}"
    gitops.git("branch", "-D", branch, cwd=repo, check=False)
    r = gitops.git("subtree", "split", f"--prefix={project_rel}", "-b", branch, cwd=repo, check=False)
    if r.returncode != 0:
        raise PublishError(f"git subtree split failed: {r.stderr.strip()[-800:]}")
    wt = Path(tempfile.mkdtemp(prefix=f"publish-{slug}-", dir=run_dir))
    gitops.git("worktree", "add", "-q", str(wt), branch, cwd=repo)
    gitops.git("rm", "-q", "-f", "--ignore-unmatch", "--", "PROJECT.json", "RUN_SUMMARY.md", cwd=wt, check=False)
    if gitops.git("diff", "--staged", "--quiet", cwd=wt, check=False).returncode != 0:
        gitops.git("commit", "-q", "-m", "chore: remove orchestrator metadata files", cwd=wt)
    return wt, branch


def publish_project(repo: Path, project_dir: Path, meta: ProjectMeta, run_dir: Path, date: str) -> str:
    """Create a public repository named after the slug and push the project's full commit history.

    `date` is kept in the signature for the commit trail; it is not part of the repository name.
    """
    token = os.environ.get("DAILY_BOT_PAT")
    if not token:
        raise PublishError("DAILY_BOT_PAT is not available for repository publication")

    owner = _repository_owner(repo)
    repository = _free_repository_name(owner, meta.slug, token)
    server_url = os.environ.get("GITHUB_SERVER_URL", "https://github.com").rstrip("/")
    public_url = f"{server_url}/{repository}"
    project_rel = project_dir.resolve().relative_to(repo.resolve()).as_posix()

    wt: Path | None = None
    branch = ""
    try:
        wt, branch = build_history_worktree(repo, project_rel, meta.slug, run_dir)
        env = dict(os.environ)
        env["GH_TOKEN"] = token
        result = subprocess.run(
            [
                "gh",
                "repo",
                "create",
                repository,
                "--public",
                "--source",
                str(wt),
                "--remote",
                "origin",
                "--push",
                "--description",
                meta.summary[:350],
            ],
            cwd=repo,
            env=env,
            text=True,
            capture_output=True,
        )
        if result.returncode != 0:
            details = (result.stderr or result.stdout).strip()[-2000:]
            raise PublishError(f"gh repo create {repository} failed: {details}")
        return public_url
    except PublishError:
        raise
    except Exception as e:  # noqa: BLE001
        raise PublishError(f"could not prepare {repository}: {type(e).__name__}: {e}") from e
    finally:
        if wt is not None:
            gitops.git("worktree", "remove", "--force", str(wt), cwd=repo, check=False)
            shutil.rmtree(wt, ignore_errors=True)
        if branch:
            gitops.git("branch", "-D", branch, cwd=repo, check=False)
