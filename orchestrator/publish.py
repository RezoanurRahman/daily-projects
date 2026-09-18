"""Publish an accepted project as a standalone public GitHub repository."""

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


def publish_project(repo: Path, project_dir: Path, meta: ProjectMeta, run_dir: Path, date: str) -> str:
    """Create a public repo named after the slug from the accepted snapshot and push one clean commit.

    `date` is kept in the signature for the commit trail; it is not part of the repository name."""
    token = os.environ.get("DAILY_BOT_PAT")
    if not token:
        raise PublishError("DAILY_BOT_PAT is not available for repository publication")

    owner = _repository_owner(repo)
    repository = _free_repository_name(owner, meta.slug, token)
    server_url = os.environ.get("GITHUB_SERVER_URL", "https://github.com").rstrip("/")
    public_url = f"{server_url}/{repository}"
    publish_dir = Path(tempfile.mkdtemp(prefix=f"publish-{meta.slug}-", dir=run_dir))

    try:
        shutil.copytree(
            project_dir,
            publish_dir,
            dirs_exist_ok=True,
            ignore=shutil.ignore_patterns(
                ".git",
                "node_modules",
                "dist",
                "coverage",
                ".cache",
                "PROJECT.json",
                "RUN_SUMMARY.md",
            ),
        )
        gitops.git("init", "-b", "main", cwd=publish_dir)
        gitops.git(
            "config",
            "user.name",
            _git_identity(repo, "user.name", "kazi Rahman"),
            cwd=publish_dir,
        )
        gitops.git(
            "config",
            "user.email",
            _git_identity(repo, "user.email", "37733214+RezoanurRahman@users.noreply.github.com"),
            cwd=publish_dir,
        )
        if not gitops.commit_all(publish_dir, f"feat: add {meta.slug}"):
            raise PublishError("accepted project snapshot contains no files")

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
                str(publish_dir),
                "--remote",
                "origin",
                "--push",
                "--description",
                meta.summary,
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
        shutil.rmtree(publish_dir, ignore_errors=True)
