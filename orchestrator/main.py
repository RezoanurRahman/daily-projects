"""Entry point. One run = one substantial project, scheduled every two days.

Flow: load memory -> run the overseer under the budget and a wall-clock guard -> publish an
accepted project or preserve a draft -> write root metadata and README -> commit. The workflow pushes.
Exit code 0 when a commit was produced (accepted or draft). Exit code 1 on a crash.
"""

from __future__ import annotations

import asyncio
import datetime as dt
import logging
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from agents import Runner

from . import gitops, notify, portfolio, publish
from .cost import Budget, BudgetExceeded
from .codex_runner import BUILDER_MODEL, DEEPSEEK_BASE_URL
from .overseer import MAX_PARALLEL, MAX_SUBAGENTS, BudgetHooks, RunState, build_overseer
from .schemas import FinalReport
from .sandbox import IMAGE
from .secrets import redact

REPO = Path(os.environ.get("REPO_ROOT", Path(__file__).resolve().parent.parent))
MAX_USD = float(os.environ.get("MAX_USD", "10"))
RUN_TIMEOUT_S = int(os.environ.get("RUN_TIMEOUT_S", str(5 * 3600)))
MAX_TURNS = int(os.environ.get("MAX_TURNS", "400"))

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(name)s %(levelname)s %(message)s",
    handlers=[logging.StreamHandler(sys.stdout), logging.FileHandler(REPO / "run.log", mode="w")],
)
log = logging.getLogger("main")


def _initial_prompt(state: RunState) -> str:
    theme = os.environ.get("THEME", "").strip()
    return f"""Today is {state.date}. Build this run's substantial portfolio project.
The automation runs every two days. Prioritize complete workflows, domain depth, durable
storage, polished accessible UI, and executed integration/browser tests within the caps below.

Estimated spending threshold: {state.budget.max_usd:.2f} USD, including your own tokens. In-flight usage may exceed it.
Sub-agents: at most {MAX_SUBAGENTS}, at most {MAX_PARALLEL} in parallel.
Wall clock: about {RUN_TIMEOUT_S // 3600} hours.
{f'Theme hint from the owner: {theme}' if theme else ''}

Previous projects (do not repeat an idea or a frontend+backend combination):
{portfolio.past_projects_text(state.repo)}

Start with init_project.
"""


async def run() -> int:
    for k in ("OPENAI_API_KEY", "DEEPSEEK_API_KEY", "DAILY_BOT_PAT"):
        if not os.environ.get(k):
            log.error("missing %s", k)
            return 1
    if shutil.which("docker") is None:
        log.error("Docker CLI not found on PATH")
        return 1
    if subprocess.run(["docker", "image", "inspect", IMAGE], capture_output=True).returncode != 0:
        log.error("Build the isolated runner image first: %s", IMAGE)
        return 1
    if not _preflight_builder_model():
        return 1

    date = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d")
    run_dir = Path(tempfile.mkdtemp(prefix=f"daily-{date}-"))
    state = RunState(
        repo=REPO,
        date=date,
        budget=Budget(max_usd=MAX_USD),
        run_dir=run_dir,
        branch=gitops.current_branch(REPO),
    )
    log.info("run start date=%s branch=%s estimated_threshold=%.2f", date, state.branch, MAX_USD)

    report: FinalReport | None = None
    failure = ""
    try:
        result = await asyncio.wait_for(
            Runner.run(build_overseer(), _initial_prompt(state), context=state, hooks=BudgetHooks(), max_turns=MAX_TURNS),
            timeout=RUN_TIMEOUT_S,
        )
        report = result.final_output_as(FinalReport)
    except BudgetExceeded as e:
        failure = str(e)
    except asyncio.TimeoutError:
        state.budget.mark_incomplete("overseer (wall-clock timeout)")
        failure = f"wall clock limit {RUN_TIMEOUT_S}s reached"
    except Exception as e:  # noqa: BLE001
        state.budget.mark_incomplete("overseer (exception)")
        failure = redact(f"{type(e).__name__}: {e}")
        log.exception("overseer crashed")

    gates_ok = state.gates_current()
    accepted = report is not None and report.verdict == "accept" and gates_ok
    if report and report.verdict == "accept" and not gates_ok:
        failure = failure or "The final project tree has no current successful gate report."
    log.info("verdict=%s gates_ok=%s failure=%r", report.verdict if report else None, gates_ok, failure)

    if state.meta is None:
        log.error("no project was initialised. %s", failure)
        _write_summary(state, report, failure, accepted=False)
        gitops.commit_all(REPO, f"chore: record failed run {state.date}")
        shutil.rmtree(run_dir, ignore_errors=True)
        return 1

    publication_repository = ""
    publication_ref = gitops.head(REPO)
    publication_prefix = state.project_rel

    def meta_extra(status: str, repository_url: str = "") -> dict:
        return {
            "status": status,
            "verdict": report.verdict if report else "none",
            "summary": (report.summary if report and report.summary else state.meta.summary),
            "highlights": report.highlights if report else [],
            "known_issues": (report.known_issues if report else []) + ([failure] if failure else []),
            "gates_passed": gates_ok,
            "gates": state.gates.model_dump() if state.gates else {},
            "subagents": state.agents_spawned,
            "cost_usd": round(state.budget.spent_usd, 4),
            "cost_usage_incomplete": state.budget.incomplete_stages,
            "tested_tree": state.tested_tree,
            **({"publication_repository": publication_repository,
                "publication_ref": publication_ref,
                "publication_prefix": publication_prefix} if publication_repository else {}),
            **({"repository_url": repository_url} if repository_url else {}),
        }

    # Persist the intended remote and source revision before creating anything on GitHub.
    repository_url = ""
    publication_failed = False
    if accepted:
        try:
            publication_repository = publish.reserve_repository(REPO, state.meta, state.date)
        except publish.PublishError as exc:
            failure = f"publication planning failed: {exc}"
            accepted = False
            publication_failed = True

    portfolio.save_meta(REPO, state.date, state.meta, meta_extra("publishing" if accepted else "draft"))
    gitops.commit_all(REPO, f"chore: record {state.meta.slug} metadata", portfolio.RUNS_DIR)
    if accepted:
        try:
            repository_url = publish.publish_project(
                REPO, state.project_dir, state.meta, run_dir, state.date,
                history_prefix=publication_prefix, history_ref=publication_ref,
                repository=publication_repository,
            )
            log.info("published %s to %s", state.meta.slug, repository_url)
        except publish.PublishError as exc:
            failure = f"publication failed: {exc}"
            accepted = False
            publication_failed = True
            log.exception("project publication failed")

    _relocate_project(state, accepted)
    portfolio.save_meta(REPO, state.date, state.meta, meta_extra("accepted" if accepted else "draft", repository_url))
    _write_summary(state, report, failure, accepted)
    portfolio.write_readme(REPO)
    status = "accepted" if accepted else "draft"
    commit_type = "feat" if accepted else "chore"
    commit_description = f"publish {state.meta.slug}" if accepted else f"preserve {state.meta.slug} draft"
    gitops.commit_all(REPO, f"{commit_type}: {commit_description}")
    if state.issue_url:
        notify.close_proposal_issue(
            REPO,
            state.issue_url,
            status,
            state.budget.spent_usd,
            report.summary if report else failure or "no report",
            (report.known_issues if report else []) + ([failure] if failure else []),
        )
    shutil.rmtree(run_dir, ignore_errors=True)
    log.info("done status=%s spent=%.4f", status, state.budget.spent_usd)
    return 1 if publication_failed else 0


def _relocate_project(state: RunState, accepted: bool) -> None:
    """Accepted: remove the code from this repository (it lives in its own repository now).
    Draft: move the folder to draft/. Metadata files are removed through git first, so the
    index and the disk agree before `git mv`."""
    portfolio.remove_project_metadata(REPO, state.project_rel)
    if accepted:
        gitops.git("rm", "-r", "-q", "-f", "--ignore-unmatch", "--", state.project_rel, cwd=REPO, check=False)
        shutil.rmtree(state.project_dir, ignore_errors=True)
        return
    draft_rel = f"draft/{state.date}-{state.meta.slug}"
    (REPO / "draft").mkdir(exist_ok=True)
    if gitops.tree(REPO, state.project_rel).strip():
        gitops.git("mv", "-k", state.project_rel, draft_rel, cwd=REPO)
    elif state.project_dir.is_dir() and any(state.project_dir.iterdir()):
        shutil.move(str(state.project_dir), str(REPO / draft_rel))
    else:
        shutil.rmtree(state.project_dir, ignore_errors=True)
    state.project_rel = draft_rel


def _preflight_builder_model() -> bool:
    """Ask the builder provider for its model list and confirm BUILDER_MODEL is on it.

    A wrong model id otherwise fails every builder silently and wastes the overseer's budget.
    """
    import json
    import urllib.request

    url = DEEPSEEK_BASE_URL.rstrip("/") + "/models"
    req = urllib.request.Request(url, headers={"Authorization": f"Bearer {os.environ['DEEPSEEK_API_KEY']}"})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:  # noqa: S310
            ids = sorted(m.get("id", "") for m in json.load(r).get("data", []))
    except Exception as e:  # noqa: BLE001
        log.warning("could not list builder models at %s: %s. Continuing.", url, e)
        return True
    log.info("builder provider models: %s", ", ".join(ids) or "(none listed)")
    if ids and BUILDER_MODEL not in ids:
        log.error("BUILDER_MODEL=%r is not offered by the provider. Set BUILDER_MODEL to one of the ids above.", BUILDER_MODEL)
        return False
    return True


def _write_summary(state: RunState, report: FinalReport | None, failure: str, accepted: bool) -> None:
    lines = [
        f"# Run {state.date}",
        "",
        f"Status: {'accepted' if accepted else 'draft'}",
        f"Failure: {failure or 'none'}",
        f"Sub-agents: {state.agents_spawned}/{MAX_SUBAGENTS}",
        "",
        "## Cost",
        state.budget.report(),
        "",
        "## Gates",
        state.last_gate_report.model_dump_json(indent=2) if state.last_gate_report else "(never run)",
        "",
        "## Overseer report",
        report.model_dump_json(indent=2) if report else "(none)",
        "",
        "## Builder reports",
        *[f"### {r.id} ok={r.ok} merged={r.merged} usd={r.usd}\n```\n{r.final_message[-1500:]}\n```\nstderr:\n```\n{r.stderr_tail}\n```" for r in state.builder_reports],
    ]
    slug = state.meta.slug if state.meta else "run"
    portfolio.summary_path(state.repo, state.date, slug).write_text(redact("\n".join(lines) + "\n"), encoding="utf-8")
    summary_path = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary_path:
        Path(summary_path).write_text(redact("\n".join(lines[:9]) + "\n"), encoding="utf-8")


if __name__ == "__main__":
    sys.exit(asyncio.run(run()))
