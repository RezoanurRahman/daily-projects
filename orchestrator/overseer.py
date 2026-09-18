"""The overseer: GPT-5.6 Luna at max effort, running on the OpenAI Agents SDK.

Luna plans the project, spawns DeepSeek builders through Codex CLI, reads their output, runs
the quality gates, and requests fixes until the gates pass or the budget is empty. Python
enforces the cost cap, the sub-agent cap, and the parallelism cap. The model cannot bypass them.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import shutil
import tempfile
from dataclasses import dataclass, field
from pathlib import Path

from agents import Agent, ModelSettings, RunContextWrapper, RunHooks, function_tool

from . import gitops, notify
from .checks import run_gates
from .codex_runner import BUILDER_MODEL, ensure_codex_home, run_codex
from .cost import Budget, BudgetExceeded
from .schemas import BuilderReport, BuilderTask, FinalReport, GateReport, Gates, ProjectMeta

log = logging.getLogger("overseer")

OVERSEER_MODEL = os.environ.get("OVERSEER_MODEL", "gpt-5.6-luna")
OVERSEER_EFFORT = os.environ.get("OVERSEER_EFFORT", "max")
MAX_SUBAGENTS = int(os.environ.get("MAX_SUBAGENTS", "30"))
MAX_PARALLEL = int(os.environ.get("MAX_PARALLEL", "6"))
BUILDER_TIMEOUT_S = int(os.environ.get("BUILDER_TIMEOUT_S", "2700"))
MAX_READ_CHARS = 200_000


@dataclass
class RunState:
    repo: Path
    date: str
    budget: Budget
    run_dir: Path
    codex_home: Path
    branch: str
    meta: ProjectMeta | None = None
    project_rel: str = ""
    gates: Gates | None = None
    last_gate_report: GateReport | None = None
    agents_spawned: int = 0
    builder_reports: list[BuilderReport] = field(default_factory=list)
    llm_input: int = 0
    llm_cached: int = 0
    llm_output: int = 0
    issue_url: str | None = None

    @property
    def project_dir(self) -> Path:
        return self.repo / self.project_rel


# --------------------------------------------------------------------------- tools


@function_tool
def init_project(ctx: RunContextWrapper[RunState], meta: ProjectMeta) -> str:
    """Create today's project folder and record its metadata. Call exactly once, before spawn_builders."""
    s = ctx.context
    if s.meta is not None:
        return f"Project already initialised at {s.project_rel}."
    if meta.storage not in ("sqlite", "in-memory"):
        return "Rejected: storage must be 'sqlite' or 'in-memory'."
    s.meta = meta
    s.project_rel = f"projects/{s.date}-{meta.slug}"
    s.project_dir.mkdir(parents=True, exist_ok=False)
    (s.project_dir / "PROJECT.json").write_text(meta.model_dump_json(indent=2) + "\n", encoding="utf-8")
    gitops.commit_all(s.repo, f"chore: initialize {meta.slug}", s.project_rel)
    run_url = os.environ.get("RUN_URL", "")
    s.issue_url = notify.open_proposal_issue(s.repo, s.date, meta, run_url)
    return f"Created {s.project_rel}. Builders must work only inside this folder."


@function_tool
def set_gates(ctx: RunContextWrapper[RunState], gates: Gates) -> str:
    """Define the quality gate commands for the project. Call before run_quality_gates. May be called again to correct them."""
    ctx.context.gates = gates
    return "Gates recorded: " + gates.model_dump_json()


@function_tool
async def spawn_builders(ctx: RunContextWrapper[RunState], tasks: list[BuilderTask]) -> str:
    """Run builder sub-agents in parallel, one git worktree each, then merge their commits in order.

    Each task must own disjoint files. Returns one report per task with the merged status,
    the builder's final message, and the changed files. Check the reports before the next step.
    """
    s = ctx.context
    if s.meta is None:
        return "Rejected: call init_project first."
    if not tasks:
        return "Rejected: no tasks."
    left = MAX_SUBAGENTS - s.agents_spawned
    if len(tasks) > left:
        return f"Rejected: {len(tasks)} tasks requested but only {left} sub-agents remain of {MAX_SUBAGENTS}."
    s.budget.check("spawn_builders")

    base = gitops.head(s.repo)
    sem = asyncio.Semaphore(MAX_PARALLEL)
    s.agents_spawned += len(tasks)

    async def one(task: BuilderTask) -> tuple[BuilderTask, Path, str, BuilderReport]:
        wt = Path(tempfile.mkdtemp(prefix=f"wt-{task.id}-", dir=s.run_dir))
        branch = f"builder/{s.date}/{task.id}"
        gitops.add_worktree(s.repo, wt, branch, base)
        prompt = _builder_prompt(s, task)
        async with sem:
            log.info("builder %s start", task.id)
            res = await run_codex(prompt, wt / s.project_rel, codex_home=s.codex_home, timeout_s=BUILDER_TIMEOUT_S)
        usd = s.budget.charge(
            stage=f"builder:{task.id}",
            model=BUILDER_MODEL,
            input_tokens=res.input_tokens,
            cached_tokens=res.cached_tokens,
            output_tokens=res.output_tokens,
        )
        committed = gitops.commit_all(wt, f"feat({s.meta.slug}): {task.title}", s.project_rel)
        stat = gitops.git("diff", "--stat", f"{base}..HEAD", cwd=wt, check=False).stdout if committed else "(no changes)"
        rep = BuilderReport(
            id=task.id,
            ok=res.ok and committed,
            merged=False,
            final_message=res.final_message[-8000:],
            files_changed=stat[-4000:],
            stderr_tail=res.stderr[-2000:],
            usd=round(usd, 4),
        )
        log.info("builder %s done ok=%s usd=%.4f", task.id, rep.ok, usd)
        return task, wt, branch, rep

    outcomes = await asyncio.gather(*(one(t) for t in tasks))
    for task, wt, branch, rep in outcomes:
        if rep.ok:
            rep.merged = gitops.merge(s.repo, branch, f"chore({s.meta.slug}): merge {task.id}")
            if not rep.merged:
                rep.final_message += "\n\n[orchestrator] MERGE CONFLICT. Changes discarded. Re-issue as a fix task against current files."
        gitops.remove_worktree(s.repo, wt, branch)
        shutil.rmtree(wt, ignore_errors=True)
        s.builder_reports.append(rep)

    reports = [o[3] for o in outcomes]
    header = f"Sub-agents used: {s.agents_spawned}/{MAX_SUBAGENTS}. Budget spent: {s.budget.spent_usd:.2f}/{s.budget.max_usd:.2f} USD.\n"
    return header + json.dumps([r.model_dump() for r in reports], indent=2)


@function_tool
async def run_quality_gates(ctx: RunContextWrapper[RunState]) -> str:
    """Execute install, lint, typecheck, test, build, and the smoke test in the project folder. Returns each result with output."""
    s = ctx.context
    if s.gates is None:
        return "Rejected: call set_gates first."
    if s.meta is None:
        return "Rejected: call init_project first."
    report = await run_gates(s.gates, s.project_dir)
    s.last_gate_report = report
    return report.model_dump_json(indent=2)


@function_tool
def list_files(ctx: RunContextWrapper[RunState]) -> str:
    """List every tracked file in the project folder."""
    s = ctx.context
    return gitops.tree(s.repo, s.project_rel) or "(empty)"


@function_tool
def read_file(ctx: RunContextWrapper[RunState], path: str) -> str:
    """Read one file. Path is relative to the project folder."""
    s = ctx.context
    p = (s.project_dir / path).resolve()
    if s.project_dir.resolve() not in p.parents and p != s.project_dir.resolve():
        return "Rejected: path escapes the project folder."
    if not p.is_file():
        return f"Not a file: {path}"
    text = p.read_text(errors="replace")
    return text[:MAX_READ_CHARS] + ("\n...[truncated]" if len(text) > MAX_READ_CHARS else "")


@function_tool
async def run_command(ctx: RunContextWrapper[RunState], command: str, timeout_s: int = 300) -> str:
    """Run one shell command inside the project folder for inspection, e.g. 'git diff HEAD~1' or 'npx tsc --noEmit'. Output is truncated."""
    s = ctx.context
    proc = await asyncio.create_subprocess_shell(
        command, cwd=s.project_dir, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT
    )
    try:
        out, _ = await asyncio.wait_for(proc.communicate(), timeout=min(timeout_s, 900))
    except asyncio.TimeoutError:
        proc.kill()
        return "timed out"
    text = out.decode(errors="replace")
    return f"exit={proc.returncode}\n{text[-20000:]}"


@function_tool
def budget_status(ctx: RunContextWrapper[RunState]) -> str:
    """Remaining budget and remaining sub-agent slots."""
    s = ctx.context
    return json.dumps(
        {
            "spent_usd": round(s.budget.spent_usd, 4),
            "remaining_usd": round(s.budget.remaining(), 4),
            "subagents_used": s.agents_spawned,
            "subagents_remaining": MAX_SUBAGENTS - s.agents_spawned,
        }
    )


def _builder_prompt(s: RunState, task: BuilderTask) -> str:
    assert s.meta is not None
    return f"""You are one builder in a team. Other builders work on other files at the same time.

Project: {s.meta.name}
Stack: {s.meta.frontend} frontend, {s.meta.backend} backend, storage {s.meta.storage}.
You are inside the project folder. Do not create or modify anything outside it. Do not run git.
The orchestrator creates the commits. Use Conventional Commits (type, optional scope, colon,
short description) for any commit message or release note you suggest, for example
`feat(api): add health endpoint` or `fix: handle an empty result`.
Do not create `PROJECT.json` or `RUN_SUMMARY.md`; the orchestrator stores both files in the
daily-projects repository root.

Your task: {task.title}
Files you own (do not touch other files): {', '.join(task.files) or 'as named below'}

{task.prompt}

Before you finish: run the checks named in the task and make them pass. Then reply with a short
summary: files created or changed, commands you ran, results, and any interface decision that
other builders must know.
"""


# --------------------------------------------------------------------------- budget hook


class BudgetHooks(RunHooks[RunState]):
    """Charge overseer tokens after every LLM call and stop the run when the cap is hit."""

    async def on_llm_end(self, context: RunContextWrapper[RunState], agent: Agent[RunState], response) -> None:  # type: ignore[override]
        s = context.context
        u = context.usage
        d_in = u.input_tokens - s.llm_input
        d_out = u.output_tokens - s.llm_output
        cached = getattr(getattr(u, "input_tokens_details", None), "cached_tokens", 0) or 0
        d_cached = cached - s.llm_cached
        s.llm_input, s.llm_output, s.llm_cached = u.input_tokens, u.output_tokens, cached
        if d_in or d_out:
            s.budget.charge(stage="overseer", model=OVERSEER_MODEL, input_tokens=d_in, cached_tokens=d_cached, output_tokens=d_out)
        s.budget.check("overseer")

    async def on_tool_start(self, context: RunContextWrapper[RunState], agent: Agent[RunState], tool) -> None:  # type: ignore[override]
        context.context.budget.check(f"tool:{getattr(tool, 'name', '?')}")


# --------------------------------------------------------------------------- agent

OVERSEER_INSTRUCTIONS = """
You are the overseer of a daily software build. You have a large context window and maximum
reasoning effort. You do not write code yourself. You plan, delegate to builder sub-agents,
verify their work with the tools, and drive fixes until the project is complete.

Goal: one medium full-stack web app (about 1000-3000 lines) that a public GitHub visitor can
clone, run with documented commands, and trust. It is a portfolio piece.

Hard rules:
- Frontend and backend in TypeScript. Python only when a backend truly needs it.
- Storage is SQLite or in-memory. No Docker, no external services, no API keys.
- Vary the stack from the previous projects listed in the user message. Do not repeat a
  frontend+backend combination or a product idea that already exists.
- The project must have: lint (ESLint + Prettier or Biome), type check, unit tests, a build,
  a start command, a health endpoint or page for the smoke test, a README that lets a stranger
  run it in three commands, an MIT LICENSE, and a .github/workflows/ci.yml that runs the same
  gates.
- Use Conventional Commits for all commit-oriented descriptions: `feat:`, `fix:`, `test:`,
  `docs:`, `chore:`, or another valid type, with an optional scope.
- Do not add `PROJECT.json` or `RUN_SUMMARY.md` to the project; the orchestrator manages those
  files outside the published project repository.
- You are done only when run_quality_gates reports all_passed=true AND you have read enough of
  the code to confirm it matches the spec. Then return verdict 'accept'.
- If the budget or the sub-agent cap runs out, return verdict 'reject' with honest known_issues.

Method:
1. Decide the product, the stack, the folder layout, the shared API contract, and the gate
   commands. Call init_project, then set_gates.
2. Spawn a first wave of builders. Tasks must own disjoint files. Put package.json, tsconfig,
   lint config, README, LICENSE, and the CI workflow in exactly one task. Give every task the
   full contract it needs. Builders cannot see each other.
3. Read the reports. Inspect with list_files, read_file, run_command. Run run_quality_gates.
4. For every failure, spawn focused fix builders with exact file names and exact errors.
   Repeat 3 and 4. Prefer several small parallel fixes over one large task.
5. Before accepting, read the README and the CI workflow yourself and verify the commands match
   the gates that passed.

Be economical with tokens: read only what you need, and give builders precise prompts.
"""


def build_overseer() -> Agent[RunState]:
    return Agent[RunState](
        name="overseer",
        instructions=OVERSEER_INSTRUCTIONS,
        model=OVERSEER_MODEL,
        model_settings=ModelSettings(extra_body={"reasoning": {"effort": OVERSEER_EFFORT}}),
        tools=[init_project, set_gates, spawn_builders, run_quality_gates, list_files, read_file, run_command, budget_status],
        output_type=FinalReport,
    )


__all__ = ["RunState", "BudgetHooks", "build_overseer", "ensure_codex_home", "BudgetExceeded"]
