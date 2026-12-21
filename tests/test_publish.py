"""Regression tests for publishing an accepted project.

The 2026-09-19 leafline run built a project that passed every gate and then lost the
publication: `gh repo create --source` was handed a linked git worktree, which `gh` reports as
"not a git repository". These tests exercise the publish path without a network call, so that
failure mode cannot reach a daily run again.
"""

from __future__ import annotations

import subprocess
from pathlib import Path

import pytest

from orchestrator import publish
from orchestrator.schemas import ProjectMeta

from tests.conftest import PROJECT_REL, git, log_subjects

META = ProjectMeta(
    name="Leafline",
    slug="leafline",
    summary="A plant-care dashboard.",
    frontend="SolidJS 1.9 + Vite",
    backend="Koa 3",
    storage="in-memory",
)


def git_dir_of(path: Path) -> str:
    return subprocess.run(
        ["git", "rev-parse", "--git-dir"], cwd=path, check=True, text=True, capture_output=True
    ).stdout.strip()


class TestBuildHistoryCheckout:
    def test_is_a_standalone_repository_gh_accepts(self, repo: Path, run_dir: Path) -> None:
        """The exact leafline failure: a linked worktree reports an absolute git dir, gh refuses."""
        source, _ = publish.build_history_checkout(repo, PROJECT_REL, "leafline", run_dir)
        assert git_dir_of(source) == ".git"
        assert (source / ".git").is_dir()

    def test_keeps_the_project_commits_and_drops_the_rest(self, repo: Path, run_dir: Path) -> None:
        source, _ = publish.build_history_checkout(repo, PROJECT_REL, "leafline", run_dir)
        subjects = log_subjects(source)
        assert "feat(leafline): Scaffold Leafline project" in subjects
        assert "feat(leafline): Implement Koa API" in subjects
        assert "chore: orchestrator" not in subjects
        assert "docs: portfolio table" not in subjects

    def test_project_folder_becomes_the_repository_root(self, repo: Path, run_dir: Path) -> None:
        source, _ = publish.build_history_checkout(repo, PROJECT_REL, "leafline", run_dir)
        assert (source / "package.json").is_file()
        assert (source / "src" / "index.ts").is_file()
        assert not (source / "projects").exists()

    def test_removes_orchestrator_metadata(self, repo: Path, run_dir: Path) -> None:
        source, _ = publish.build_history_checkout(repo, PROJECT_REL, "leafline", run_dir)
        for name in publish.METADATA_FILES:
            assert not (source / name).exists()
        assert log_subjects(source)[0] == "chore: remove orchestrator metadata files"

    def test_default_branch_is_main_not_the_split_branch(self, repo: Path, run_dir: Path) -> None:
        """GitHub makes the first pushed branch the default; pushing `publish/leafline` is wrong."""
        source, _ = publish.build_history_checkout(repo, PROJECT_REL, "leafline", run_dir)
        head = subprocess.run(
            ["git", "rev-parse", "--abbrev-ref", "HEAD"], cwd=source, check=True, text=True, capture_output=True
        ).stdout.strip()
        assert head == publish.PUBLISHED_BRANCH == "main"

    def test_no_remote_points_back_at_the_orchestrator_repository(self, repo: Path, run_dir: Path) -> None:
        source, _ = publish.build_history_checkout(repo, PROJECT_REL, "leafline", run_dir)
        remotes = subprocess.run(
            ["git", "remote"], cwd=source, check=True, text=True, capture_output=True
        ).stdout.split()
        assert remotes == []

    def test_can_commit_without_inheriting_repository_config(self, repo: Path, run_dir: Path) -> None:
        """A clone gets none of the source repository's local config, so identity must be copied."""
        source, _ = publish.build_history_checkout(repo, PROJECT_REL, "leafline", run_dir)
        name = subprocess.run(
            ["git", "config", "user.name"], cwd=source, check=True, text=True, capture_output=True
        ).stdout.strip()
        assert name == "Run Bot"

    def test_rejects_a_project_folder_with_no_history(self, repo: Path, run_dir: Path) -> None:
        with pytest.raises(publish.PublishError, match="subtree split failed"):
            publish.build_history_checkout(repo, "projects/does-not-exist", "ghost", run_dir)

    def test_a_moved_draft_keeps_its_history_when_split_at_the_old_prefix(
        self, repo: Path, run_dir: Path
    ) -> None:
        """`git subtree split` matches a literal prefix and does not follow renames.

        A failed publication moves the project to `draft/`, so republishing it must read the
        history at the pre-move prefix and commit, or the new repository gets one commit.
        """
        before_move = subprocess.run(
            ["git", "rev-parse", "HEAD"], cwd=repo, check=True, text=True, capture_output=True
        ).stdout.strip()
        (repo / "draft").mkdir()
        git("mv", PROJECT_REL, "draft/2026-09-19-leafline", cwd=repo)
        git("commit", "-q", "-m", "chore: preserve leafline draft", cwd=repo)

        moved, _ = publish.build_history_checkout(repo, "draft/2026-09-19-leafline", "leafline", run_dir)
        assert "feat(leafline): Scaffold Leafline project" not in log_subjects(moved)  # rename reads as a new folder

        full, _ = publish.build_history_checkout(repo, PROJECT_REL, "leafline", run_dir, ref=before_move)
        assert "feat(leafline): Scaffold Leafline project" in log_subjects(full)
        assert "feat(leafline): Implement Koa API" in log_subjects(full)


class TestAssertGhSourceDir:
    def test_accepts_a_plain_repository(self, repo: Path) -> None:
        publish.assert_gh_source_dir(repo)

    def test_rejects_a_linked_worktree(self, repo: Path, tmp_path: Path) -> None:
        """This is what the broken publish handed to gh."""
        wt = tmp_path / "linked-worktree"
        git("worktree", "add", "-q", "-b", "wt", str(wt), "HEAD", cwd=repo)
        with pytest.raises(publish.PublishError, match="not a standalone git repository"):
            publish.assert_gh_source_dir(wt)

    def test_rejects_a_plain_directory(self, tmp_path: Path) -> None:
        plain = tmp_path / "plain"
        plain.mkdir()
        with pytest.raises(publish.PublishError, match="not a standalone git repository"):
            publish.assert_gh_source_dir(plain)

    def test_rejects_a_repository_with_no_commit(self, tmp_path: Path) -> None:
        empty = tmp_path / "empty"
        empty.mkdir()
        git("init", "-q", "-b", "main", ".", cwd=empty)
        with pytest.raises(publish.PublishError, match="no commit to push"):
            publish.assert_gh_source_dir(empty)


class TestPublishProject:
    def test_creates_the_repository_and_returns_its_url(
        self, repo: Path, project_dir: Path, run_dir: Path, fake_gh: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setenv("DAILY_BOT_PAT", "token")
        monkeypatch.setenv("PUBLISH_OWNER", "RezoanurRahman")
        url = publish.publish_project(repo, project_dir, META, run_dir, "2026-09-19")
        assert url == "https://github.com/RezoanurRahman/leafline"
        assert "repo create RezoanurRahman/leafline" in fake_gh.read_text(encoding="utf-8")

    def test_reports_the_gh_failure_instead_of_crashing(
        self, repo: Path, project_dir: Path, run_dir: Path, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ) -> None:
        monkeypatch.setattr(publish, "_repository_info", lambda *_: None)
        monkeypatch.setattr(publish, "_create_remote",
                            lambda *_: subprocess.CompletedProcess([], 1, stderr="HTTP 403"))
        monkeypatch.setenv("DAILY_BOT_PAT", "token")
        monkeypatch.setenv("PUBLISH_OWNER", "RezoanurRahman")
        with pytest.raises(publish.PublishError, match="HTTP 403"):
            publish.publish_project(repo, project_dir, META, run_dir, "2026-09-19")

    def test_requires_a_token(
        self, repo: Path, project_dir: Path, run_dir: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.delenv("DAILY_BOT_PAT", raising=False)
        with pytest.raises(publish.PublishError, match="DAILY_BOT_PAT"):
            publish.publish_project(repo, project_dir, META, run_dir, "2026-09-19")

    def test_leaves_no_split_branch_or_temporary_clone_behind(
        self, repo: Path, project_dir: Path, run_dir: Path, fake_gh: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setenv("DAILY_BOT_PAT", "token")
        monkeypatch.setenv("PUBLISH_OWNER", "RezoanurRahman")
        publish.publish_project(repo, project_dir, META, run_dir, "2026-09-19")
        branches = subprocess.run(
            ["git", "branch", "--list", "publish/*"], cwd=repo, check=True, text=True, capture_output=True
        ).stdout.strip()
        assert branches == ""
        assert list(run_dir.iterdir()) == []


def test_partial_create_resumes_same_repository(repo, project_dir, run_dir, monkeypatch):
    monkeypatch.setenv("DAILY_BOT_PAT", "dummy-token")
    monkeypatch.setenv("PUBLISH_OWNER", "RezoanurRahman")
    repository = "RezoanurRahman/leafline"
    description = publish._description(META, "2026-09-19")
    states = iter([None, {"visibility": "public", "description": description}])
    monkeypatch.setattr(publish, "_repository_info", lambda name, token: next(states))
    monkeypatch.setattr(publish, "_create_remote",
                        lambda *_: subprocess.CompletedProcess([], 1, stderr="push failed"))
    pushes = []
    monkeypatch.setattr(publish, "_push_existing", lambda source, name, *_: pushes.append(name))
    url = publish.publish_project(repo, project_dir, META, run_dir, "2026-09-19", repository=repository)
    assert pushes == [repository]
    assert url.endswith(repository)


def test_refuses_unrelated_repository(repo, project_dir, run_dir, monkeypatch):
    monkeypatch.setenv("DAILY_BOT_PAT", "dummy-token")
    monkeypatch.setenv("PUBLISH_OWNER", "RezoanurRahman")
    monkeypatch.setattr(publish, "_repository_info",
                        lambda *_: {"visibility": "public", "description": "Unrelated project"})
    with pytest.raises(publish.PublishError, match="unrelated"):
        publish.publish_project(repo, project_dir, META, run_dir, "2026-09-19",
                                repository="RezoanurRahman/leafline")


def test_reserves_existing_marked_target(repo, monkeypatch):
    monkeypatch.setenv("DAILY_BOT_PAT", "dummy-token")
    monkeypatch.setenv("PUBLISH_OWNER", "RezoanurRahman")
    info = {"visibility": "public", "description": publish._description(META, "2026-09-19")}
    monkeypatch.setattr(publish, "_repository_info", lambda *_: info)
    assert publish.reserve_repository(repo, META, "2026-09-19") == "RezoanurRahman/leafline"


def test_owner_from_https_origin(repo, monkeypatch):
    monkeypatch.delenv("PUBLISH_OWNER", raising=False)
    monkeypatch.delenv("GITHUB_REPOSITORY_OWNER", raising=False)
    git("remote", "set-url", "origin", "https://github.com/RezoanurRahman/daily-projects.git", cwd=repo)
    assert publish._repository_owner(repo) == "RezoanurRahman"
