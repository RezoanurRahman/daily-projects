"""Exercise the failure paths that previously cost completed work."""

import asyncio
from pathlib import Path
from unittest.mock import AsyncMock

import pytest

from orchestrator import gitops, overseer
from orchestrator.codex_runner import CodexResult
from orchestrator.cost import Budget
from orchestrator.schemas import BuilderTask, GateReport, Gates, ProjectMeta
from tests.conftest import PROJECT_REL
from tests.test_checks import COMMANDS


def state(repo, run_dir, max_usd=10):
    return overseer.RunState(
        repo=repo, run_dir=run_dir, date="2026-09-19", branch="main",
        budget=Budget(max_usd=max_usd),
        meta=ProjectMeta(name="Leafline", slug="leafline", summary="Demo", frontend="Solid",
                         backend="Koa", storage="in-memory"),
        project_rel=PROJECT_REL, gates=Gates(**COMMANDS),
    )


def test_completed_builder_survives_cancellation(repo, run_dir, monkeypatch):
    s = state(repo, run_dir)
    monkeypatch.setattr(overseer, "MAX_PARALLEL", 2)

    async def scenario():
        hanging = asyncio.Event()
        completed = asyncio.Event()

        async def fake_builder(prompt, cwd, **kwargs):
            if "finished task" in prompt:
                (cwd / "finished.ts").write_text("export const finished = true;")
                completed.set()
                return CodexResult(ok=True, final_message="done", output_tokens=100, usage_complete=True)
            hanging.set()
            await asyncio.Event().wait()

        monkeypatch.setattr(overseer, "run_codex", fake_builder)
        tasks = [BuilderTask(id="b01", title="finished task", prompt="finish"),
                 BuilderTask(id="b02", title="hanging task", prompt="hang")]
        wave = asyncio.create_task(overseer.execute_builders(s, tasks))
        await asyncio.wait_for(hanging.wait(), 10)
        await asyncio.wait_for(completed.wait(), 10)
        wave.cancel()
        with pytest.raises(asyncio.CancelledError):
            await wave

    asyncio.run(scenario())
    assert (s.project_dir / "finished.ts").is_file()
    assert any(r.id == "b01" and r.merged for r in s.builder_reports)
    assert any(r.id == "b02" and "Cancelled" in r.final_message for r in s.builder_reports)
    assert "builder:b02" in s.budget.incomplete_stages
    assert "builder/" not in gitops.git("branch", "--list", cwd=repo).stdout


def test_budget_checked_again_before_queued_builder_starts(repo, run_dir, monkeypatch):
    s = state(repo, run_dir, max_usd=0.1)
    monkeypatch.setattr(overseer, "MAX_PARALLEL", 1)
    fake_run = AsyncMock(return_value=CodexResult(ok=False, final_message="done",
                                                output_tokens=500000, usage_complete=True))
    monkeypatch.setattr(overseer, "run_codex", fake_run)
    tasks = [BuilderTask(id="b01", title="one", prompt="first"),
             BuilderTask(id="b02", title="two", prompt="second")]
    reports = asyncio.run(overseer.execute_builders(s, tasks))
    assert fake_run.await_count == 1
    assert s.agents_spawned == 1
    assert s.budget.spent_usd > s.budget.max_usd
    assert "Budget exhausted" in reports[1].final_message


def test_acceptance_bound_to_committed_tree(repo, run_dir, monkeypatch):
    s = state(repo, run_dir)
    check = AsyncMock(return_value=GateReport(all_passed=True, results=[]))
    monkeypatch.setattr(overseer, "run_gates", check)
    asyncio.run(overseer.verify_project(s))
    assert s.gates_current()
    assert check.await_args.args[1] != s.project_dir
    (s.project_dir / "src" / "index.ts").write_text("export const modified = true;")
    assert not s.gates_current()
    gitops.commit_all(repo, "change source", PROJECT_REL)
    assert not s.gates_current()


def test_gate_that_mutates_checked_out_source_does_not_pass(repo, run_dir, monkeypatch):
    s = state(repo, run_dir)

    async def modifying_gates(gates, cwd):
        (cwd / "src" / "index.ts").write_text("mutated while testing")
        return GateReport(all_passed=True, results=[])

    monkeypatch.setattr(overseer, "run_gates", modifying_gates)
    result = asyncio.run(overseer.verify_project(s))
    assert "modified" in result
    assert not s.gates_current()
    assert "mutated while testing" not in (s.project_dir / "src" / "index.ts").read_text()


@pytest.mark.parametrize("slug", ["../../escape", "a/b", "-invalid", "invalid_slug"])
def test_slug_cannot_escape_worktree(slug):
    with pytest.raises(ValueError):
        ProjectMeta(name="App", slug=slug, summary="Demo", frontend="React",
                    backend="Koa", storage="in-memory")


def test_runner_credential_cannot_be_committed(repo, monkeypatch):
    monkeypatch.setenv("DEEPSEEK_API_KEY", "dummy-secret-that-must-not-be-committed")
    target = repo / PROJECT_REL / "secret.txt"
    target.write_text("invalid: dummy-secret-that-must-not-be-committed")
    original_head = gitops.head(repo)
    with pytest.raises(ValueError, match="credential"):
        gitops.commit_all(repo, "attempt secret", PROJECT_REL)
    assert gitops.head(repo) == original_head
