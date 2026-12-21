"""Publish an accepted project as a standalone public GitHub repository, with its commit history."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import stat
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

from . import gitops
from .schemas import ProjectMeta

#: Branch name the published repository gets. GitHub makes the first pushed branch the default,
#: so the split branch must be renamed before the push or the default branch becomes `publish/<slug>`.
PUBLISHED_BRANCH = "main"

METADATA_FILES = ("PROJECT.json", "RUN_SUMMARY.md")


class PublishError(RuntimeError):
    """Raised when the standalone repository cannot be created or pushed."""


def _repository_owner(repo: Path) -> str:
    configured = os.environ.get("PUBLISH_OWNER") or os.environ.get("GITHUB_REPOSITORY_OWNER")
    if configured:
        return configured

    remote = gitops.git("remote", "get-url", "origin", cwd=repo, check=False).stdout.strip()
    if not remote:
        raise PublishError("PUBLISH_OWNER is missing and origin has no URL")
    if "://" in remote:
        path = urlsplit(remote).path.strip("/")
    else:
        path = remote.split(":", 1)[-1].strip("/")
    if "/" not in path:
        raise PublishError("Cannot determine the repository owner from origin")
    return path.split("/", 1)[0]


def _git_identity(repo: Path, key: str, fallback: str) -> str:
    return gitops.git("config", key, cwd=repo, check=False).stdout.strip() or fallback


def _repository_info(repository: str, token: str) -> dict | None:
    try:
        result = subprocess.run(
            ["gh", "api", f"repos/{repository}"], env=dict(os.environ, GH_TOKEN=token),
            text=True, capture_output=True, timeout=30,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise PublishError(f"Could not inspect {repository}: {exc}") from exc
    if result.returncode == 0:
        try:
            return json.loads(result.stdout)
        except ValueError as exc:
            raise PublishError(f"Invalid repository response for {repository}") from exc
    if "HTTP 404" in result.stderr:
        return None
    raise PublishError(f"Could not inspect {repository}: {result.stderr.strip()[-500:]}")


def _description(meta: ProjectMeta, date: str) -> str:
    return f"{meta.summary[:280]} [Daily Projects {date}/{meta.slug}]"


def _owned_publication(info: dict, meta: ProjectMeta, date: str) -> bool:
    return info.get("visibility") == "public" and info.get("description") == _description(meta, date)


def reserve_repository(repo: Path, meta: ProjectMeta, date: str) -> str:
    """Choose a free name or reuse the repository marked for this run."""
    token = os.environ.get("DAILY_BOT_PAT")
    if not token:
        raise PublishError("DAILY_BOT_PAT is not available for repository publication")
    owner = _repository_owner(repo)
    for n in range(1, 21):
        repository = f"{owner}/{meta.slug}" + (f"-{n}" if n > 1 else "")
        info = _repository_info(repository, token)
        if info is None or _owned_publication(info, meta, date):
            return repository
    raise PublishError(f"No free repository name for {owner}/{meta.slug}")


def _push_existing(source: Path, repository: str, token: str, server_url: str) -> None:
    """Resume a marked repository using a normal, non-force push."""
    result = gitops.git(
        "-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential",
        "push", f"{server_url}/{repository}.git", "HEAD:refs/heads/main",
        cwd=source, check=False, env=dict(os.environ, GH_TOKEN=token, GIT_TERMINAL_PROMPT="0"),
    )
    if result.returncode:
        raise PublishError(f"Push to {repository} failed: {result.stderr.strip()[-500:]}")

def assert_gh_source_dir(path: Path) -> None:
    """Fail now, with the reason, if `gh repo create --source path` would reject `path`.

    `gh` accepts a source directory only when `git rev-parse --git-dir` prints exactly `.git`
    (cli/cli, `isLocalRepo`). A linked worktree prints an absolute path into the parent
    repository's `.git/worktrees/...`, so `gh` calls it "not a git repository" — the failure
    that lost the 2026-09-19 leafline publication after the whole build had been paid for.
    This check runs before `gh` so the same mistake is caught by a test, not by a daily run.
    """
    r = gitops.git("rev-parse", "--git-dir", cwd=path, check=False)
    git_dir = r.stdout.strip()
    if r.returncode != 0 or git_dir != ".git":
        printed = git_dir or r.stderr.strip() or f"exit {r.returncode}"
        raise PublishError(
            f"{path} is not a standalone git repository, so `gh repo create --source` would "
            f"reject it: `git rev-parse --git-dir` printed {printed!r}, expected '.git'. "
            "A linked git worktree is not acceptable here; clone instead."
        )
    if gitops.git("rev-parse", "--verify", "-q", "HEAD", cwd=path, check=False).returncode != 0:
        raise PublishError(f"{path} has no commit to push")


def build_history_checkout(
    repo: Path, project_rel: str, slug: str, run_dir: Path, ref: str = "HEAD"
) -> tuple[Path, str]:
    """Extract the project's commit history into a standalone repository, project folder at root.

    `git subtree split` keeps every commit that touched the folder, with the original author,
    committer, date, and message. The split branch is then *cloned* — not added as a worktree —
    because `gh repo create --source` only accepts a standalone repository (see
    `assert_gh_source_dir`). A final commit removes the orchestrator's metadata files.

    `ref` is where the history is read from. It matters when a project is republished after it
    was moved: `git subtree split` matches a literal prefix and does not follow renames, so a
    draft must be split at its pre-move prefix and pre-move commit.

    Returns the clone path and the temporary branch name left behind in `repo`.
    """
    branch = f"publish/{slug}"
    gitops.git("branch", "-D", branch, cwd=repo, check=False)

    # `git subtree split` verifies the prefix against HEAD of the checkout it runs in, not
    # against the ref it is given, so an older layout is read from a throwaway worktree at `ref`.
    split_cwd = repo
    split_wt: Path | None = None
    if ref != "HEAD":
        split_wt = Path(tempfile.mkdtemp(prefix=f"split-{slug}-", dir=run_dir))
        w = gitops.git("worktree", "add", "-q", "--detach", str(split_wt), ref, cwd=repo, check=False)
        if w.returncode != 0:
            raise PublishError(f"git worktree add at {ref} failed: {w.stderr.strip()[-800:]}")
        split_cwd = split_wt
    try:
        r = gitops.git("subtree", "split", f"--prefix={project_rel}", "-b", branch, cwd=split_cwd, check=False)
    finally:
        if split_wt is not None:
            gitops.git("worktree", "remove", "--force", str(split_wt), cwd=repo, check=False)
            if split_wt.exists():
                shutil.rmtree(split_wt, ignore_errors=True)
    if r.returncode != 0:
        raise PublishError(f"git subtree split failed: {r.stderr.strip()[-800:]}")

    dest = Path(tempfile.mkdtemp(prefix=f"publish-{slug}-", dir=run_dir))
    c = gitops.git(
        "clone", "--quiet", "--no-hardlinks", "--single-branch", "--branch", branch, str(repo), str(dest),
        cwd=repo, check=False,
    )
    if c.returncode != 0:
        raise PublishError(f"git clone of {branch} failed: {c.stderr.strip()[-800:]}")

    # The clone points at this repository and inherits none of its local config.
    gitops.git("remote", "remove", "origin", cwd=dest, check=False)
    gitops.git("branch", "-M", PUBLISHED_BRANCH, cwd=dest)
    gitops.git("config", "user.name", _git_identity(repo, "user.name", "Kazi Rezoanur Rahman"), cwd=dest)
    gitops.git("config", "user.email", _git_identity(repo, "user.email", "37733214+RezoanurRahman@users.noreply.github.com"), cwd=dest)

    gitops.git("rm", "-q", "-f", "--ignore-unmatch", "--", *METADATA_FILES, cwd=dest, check=False)
    if gitops.git("diff", "--staged", "--quiet", cwd=dest, check=False).returncode != 0:
        # Repeated splits of the same source must produce the same final commit.
        timestamp = gitops.git("show", "-s", "--format=%cI", "HEAD", cwd=dest).stdout.strip()
        gitops.git("commit", "-q", "--date", timestamp, "-m", "chore: remove orchestrator metadata files",
                   cwd=dest, env=dict(os.environ, GIT_COMMITTER_DATE=timestamp))

    assert_gh_source_dir(dest)
    return dest, branch


def _remove_checkout(path: Path) -> None:
    def retry_readonly(function, filename, exception):
        if not isinstance(exception, PermissionError):
            raise exception
        os.chmod(filename, stat.S_IREAD | stat.S_IWRITE)
        function(filename)

    shutil.rmtree(path, onexc=retry_readonly)


def _create_remote(repo: Path, source: Path, repository: str, description: str, token: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["gh", "repo", "create", repository, "--public", "--source", str(source),
         "--remote", "origin", "--push", "--description", description],
        cwd=repo, env=dict(os.environ, GH_TOKEN=token), text=True, capture_output=True, timeout=300,
    )


def publish_project(
    repo: Path,
    project_dir: Path,
    meta: ProjectMeta,
    run_dir: Path,
    date: str,
    history_prefix: str = "",
    history_ref: str = "HEAD",
    repository: str = "",
) -> str:
    """Create a public repository named after the slug and push the project's full commit history.

    `date` is kept in the signature for the commit trail; it is not part of the repository name.
    `history_prefix` and `history_ref` default to the project folder at HEAD. Override both to
    republish a project whose folder has since moved, e.g. an accepted build that was demoted to
    `draft/` because publication failed.
    """
    token = os.environ.get("DAILY_BOT_PAT")
    if not token:
        raise PublishError("DAILY_BOT_PAT is not available for repository publication")

    owner = _repository_owner(repo)
    repository = repository or reserve_repository(repo, meta, date)
    if not repository.startswith(f"{owner}/"):
        raise PublishError("Publication target is outside the configured owner")
    server_url = os.environ.get("GITHUB_SERVER_URL", "https://github.com").rstrip("/")
    public_url = f"{server_url}/{repository}"
    project_rel = history_prefix or project_dir.resolve().relative_to(repo.resolve()).as_posix()

    source: Path | None = None
    branch = f"publish/{meta.slug}"
    try:
        source, branch = build_history_checkout(repo, project_rel, meta.slug, run_dir, history_ref)
        info = _repository_info(repository, token)
        if info is not None:
            if not _owned_publication(info, meta, date):
                raise PublishError(f"Refusing to overwrite an unrelated repository: {repository}")
            _push_existing(source, repository, token, server_url)
        else:
            try:
                result = _create_remote(repo, source, repository, _description(meta, date), token)
            except subprocess.TimeoutExpired:
                result = subprocess.CompletedProcess([], 1, stderr="Repository creation timed out")
            if result.returncode != 0:
                # The create request can succeed even when the subsequent push fails.
                info = _repository_info(repository, token)
                if info is not None and _owned_publication(info, meta, date):
                    _push_existing(source, repository, token, server_url)
                else:
                    details = (result.stderr or result.stdout).strip()[-2000:]
                    raise PublishError(f"gh repo create {repository} failed: {details}")
        return public_url
    except PublishError:
        raise
    except Exception as e:  # noqa: BLE001
        raise PublishError(f"could not prepare {repository}: {type(e).__name__}: {e}") from e
    finally:
        if source is not None:
            _remove_checkout(source)
        if branch:
            gitops.git("branch", "-D", branch, cwd=repo, check=False)
