"""The overseer: GPT-5.6 Luna at max effort, running on the OpenAI Agents SDK.

Luna plans the project, spawns DeepSeek builders through Codex CLI, reads their output, runs
the quality gates, and requests fixes until the gates pass or the budget is empty. Python
tracks estimated spending and enforces the sub-agent and parallelism limits.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import shutil
import tempfile
import uuid
from dataclasses import dataclass, field
from pathlib import Path

from agents import Agent, ModelSettings, RunContextWrapper, RunHooks, function_tool

from . import gitops, notify
from .checks import run_gates
from .codex_runner import BUILDER_MODEL, ensure_codex_home, run_codex
from .cost import Budget, BudgetExceeded
from .sandbox import run_container
from .secrets import redact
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
    branch: str
    meta: ProjectMeta | None = None
    project_rel: str = ""
    gates: Gates | None = None
    last_gate_report: GateReport | None = None
    tested_tree: str | None = None
    mutation_lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    agents_spawned: int = 0
    task_ids: set[str] = field(default_factory=set)
    builder_reports: list[BuilderReport] = field(default_factory=list)
    llm_input: int = 0
    llm_cached: int = 0
    llm_output: int = 0
    issue_url: str | None = None

    @property
    def project_dir(self) -> Path:
        return self.repo / self.project_rel

    def gates_current(self) -> bool:
        return bool(
            self.last_gate_report and self.last_gate_report.all_passed
            and self.tested_tree and self.project_rel
            and self.tested_tree == gitops.clean_project_tree(self.repo, self.project_rel)
        )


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
    ctx.context.tested_tree = None
    return "Gates recorded: " + gates.model_dump_json()


@function_tool
async def spawn_builders(ctx: RunContextWrapper[RunState], tasks: list[BuilderTask]) -> str:
    """Run builders in isolated worktrees and merge completed work immediately.

    Return one report per task, including failures and tasks skipped when the budget is exhausted.
    """
    s = ctx.context
    async with s.mutation_lock:
        if s.meta is None:
            return "Rejected: call init_project first."
        if not tasks:
            return "Rejected: no tasks."
        ids = {task.id for task in tasks}
        if len(ids) != len(tasks) or ids & s.task_ids:
            return "Rejected: builder IDs must be unique within the run."
        left = MAX_SUBAGENTS - len(s.task_ids)
        if len(tasks) > left:
            return f"Rejected: {len(tasks)} tasks requested but only {left} slots remain."
        s.budget.check("spawn_builders")
        s.task_ids.update(ids)
        s.tested_tree = None
        reports = await execute_builders(s, tasks)
    header = f"Sub-agents started: {s.agents_spawned}/{MAX_SUBAGENTS}. Estimated spend: {s.budget.spent_usd:.2f}/{s.budget.max_usd:.2f} USD.\n"
    return header + json.dumps([r.model_dump() for r in reports], indent=2)


async def execute_builders(s: RunState, tasks: list[BuilderTask]) -> list[BuilderReport]:
    base = gitops.head(s.repo)
    sem = asyncio.Semaphore(MAX_PARALLEL)

    async def one(task: BuilderTask) -> BuilderReport:
        wt: Path | None = None
        branch = f"builder/{s.date}/{task.id}-{uuid.uuid4().hex[:8]}"
        stage = f"builder:{task.id}"
        rep = BuilderReport(id=task.id, ok=False, merged=False, final_message="", files_changed="", usd=0)
        started = False
        usage_recorded = False
        try:
            async with sem:
                try:
                    s.budget.check(stage)
                except BudgetExceeded as exc:
                    rep.final_message = str(exc)
                    return rep
                wt = Path(tempfile.mkdtemp(prefix=f"wt-{task.id}-", dir=s.run_dir))
                gitops.add_worktree(s.repo, wt, branch, base)
                codex_home = ensure_codex_home(Path(tempfile.mkdtemp(prefix="codex-", dir=s.run_dir)))
                s.agents_spawned += 1
                started = True
                log.info("builder %s start", task.id)
                res = await run_codex(_builder_prompt(s, task), wt / s.project_rel,
                                      codex_home=codex_home, timeout_s=BUILDER_TIMEOUT_S)
                usd = s.budget.charge(
                    stage=stage, model=BUILDER_MODEL, input_tokens=res.input_tokens,
                    cached_tokens=res.cached_tokens, output_tokens=res.output_tokens,
                )
                if not res.usage_complete:
                    s.budget.mark_incomplete(stage)
                usage_recorded = True
                rep.usd = round(usd, 4)
                rep.final_message = redact(res.final_message)[-8000:]
                rep.stderr_tail = redact(res.stderr)[-2000:]
                # Git operations are synchronous. Completed tasks merge one at a time,
                # even if another builder is still waiting on I/O.
                if res.ok and gitops.commit_all(wt, f"feat({s.meta.slug}): {task.title}", s.project_rel):
                    rep.ok = True
                    rep.files_changed = gitops.git("diff", "--stat", f"{base}..HEAD", cwd=wt).stdout[-4000:]
                    rep.merged = gitops.merge(s.repo, branch, f"chore({s.meta.slug}): merge {task.id}")
                    if not rep.merged:
                        rep.final_message += "\nMerge conflict. Reissue against the current files."
                log.info("builder %s done ok=%s merged=%s estimated_usd=%.4f", task.id, rep.ok, rep.merged, usd)
        except asyncio.CancelledError:
            rep.final_message = "Cancelled before completion."
            raise
        except Exception as exc:
            rep.final_message = redact(f"{type(exc).__name__}: {exc}")
            log.exception("builder %s failed", task.id)
        finally:
            if started and not usage_recorded:
                s.budget.mark_incomplete(stage)
            if wt is not None:
                gitops.remove_worktree(s.repo, wt, branch)
                shutil.rmtree(wt, ignore_errors=True)
            s.builder_reports.append(rep)
        return rep

    return await asyncio.gather(*(one(task) for task in tasks))


@function_tool
async def run_quality_gates(ctx: RunContextWrapper[RunState]) -> str:
    """Run the mandatory npm checks on a clean checkout of the committed project."""
    s = ctx.context
    async with s.mutation_lock:
        if s.gates is None:
            return "Rejected: call set_gates first."
        if s.meta is None:
            return "Rejected: call init_project first."
        s.tested_tree = None
        return await verify_project(s)


async def verify_project(s: RunState) -> str:
    assert s.gates is not None
    gates = s.gates
    revision = gitops.clean_project_tree(s.repo, s.project_rel)
    if revision is None:
        return "Rejected: commit or remove uncommitted project files before running gates."
    wt = Path(tempfile.mkdtemp(prefix="verify-", dir=s.run_dir))
    try:
        gitops.git("worktree", "add", "-q", "--detach", str(wt), gitops.head(s.repo), cwd=s.repo)
        report = await run_gates(gates, wt / s.project_rel)
        s.last_gate_report = report
        if report.all_passed and gitops.clean_project_tree(wt, s.project_rel) != revision:
            report.all_passed = False
            return "Quality checks modified the project source. Fix the scripts and rerun them."
        if report.all_passed and s.gates == gates and revision == gitops.clean_project_tree(s.repo, s.project_rel):
            s.tested_tree = revision
        return report.model_dump_json(indent=2)
    finally:
        gitops.git("worktree", "remove", "--force", str(wt), cwd=s.repo, check=False)
        shutil.rmtree(wt, ignore_errors=True)


@function_tool
def list_files(ctx: RunContextWrapper[RunState]) -> str:
    """List every tracked file in the project folder."""
    s = ctx.context
    if s.meta is None:
        return "Rejected: call init_project first."
    return gitops.tree(s.repo, s.project_rel) or "(empty)"


@function_tool
def read_file(ctx: RunContextWrapper[RunState], path: str) -> str:
    """Read one file. Path is relative to the project folder."""
    s = ctx.context
    if s.meta is None:
        return "Rejected: call init_project first."
    p = (s.project_dir / path).resolve()
    if s.project_dir.resolve() not in p.parents and p != s.project_dir.resolve():
        return "Rejected: path escapes the project folder."
    if not p.is_file():
        return f"Not a file: {path}"
    with p.open(encoding="utf-8", errors="replace") as stream:
        text = redact(stream.read(MAX_READ_CHARS + 1))
    return text[:MAX_READ_CHARS] + ("\n...[truncated]" if len(text) > MAX_READ_CHARS else "")


@function_tool
async def run_command(ctx: RunContextWrapper[RunState], command: str, timeout_s: int = 300) -> str:
    """Run a shell command inside an isolated project container. Output is truncated."""
    s = ctx.context
    async with s.mutation_lock:
        if s.meta is None:
            return "Rejected: call init_project first."
        s.tested_tree = None
        code, out = await run_container(["bash", "-c", command], s.project_dir, max(1, min(timeout_s, 900)))
        return f"exit={code}\n{redact(out)[-20000:]}"


@function_tool
def budget_status(ctx: RunContextWrapper[RunState]) -> str:
    """Remaining budget and remaining sub-agent slots."""
    s = ctx.context
    return json.dumps(
        {
            "spent_usd": round(s.budget.spent_usd, 4),
            "remaining_usd": round(s.budget.remaining(), 4),
            "subagents_used": s.agents_spawned,
            "subagents_remaining": MAX_SUBAGENTS - len(s.task_ids),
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

Quality standard: implement complete user workflows with real API integration, typed contracts,
input validation, and explicit error handling. Follow the project's SPEC.md acceptance criteria.
Add meaningful success, boundary, and failure tests for the behavior you own. Avoid placeholder
controls, mocked production data flows, suppressed type errors, or tests that only check rendering.
For UI work, include accessible labels, keyboard support, responsive layout, and loading, empty,
error, and success states. For storage work, verify persistence and transactional domain rules.

Before you finish: run the checks named in the task and make them pass. Then reply with a short
summary: files created or changed, commands you ran, results, and any interface decision that
other builders must know.
"""


# --------------------------------------------------------------------------- budget hook


class BudgetHooks(RunHooks[RunState]):
    """Charge completed overseer calls and stop new work at the estimated threshold."""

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
You are the overseer of a software build that runs every two days. You have a large context window and maximum
reasoning effort. You do not write code yourself. You plan, delegate to builder sub-agents,
verify their work with the tools, and drive fixes until the project is complete.

Goal: one substantial, polished full-stack portfolio app per run that a public GitHub visitor
can clone, run with documented commands, and trust. Aim for roughly 3000-6000 meaningful lines
when the product warrants it; feature completeness and correctness matter more than line count.
The less frequent cadence raises the quality bar, not the available wall-clock time or budget.

Product and engineering standard:
- Define a specific user and useful problem. Deliver 4-6 connected user workflows spanning
  several related entities, with a coherent navigation and detail/edit experience.
- Include at least two substantive domain capabilities beyond CRUD, such as conflict-aware
  scheduling, inventory constraints, computed analytics, import/export with validation, or
  auditable state transitions. Choose capabilities that serve the product; avoid filler.
- Use SQLite by default for user-created records, with schema initialization, deterministic
  seed data, relational constraints, and transactions where needed. Test data survival across
  reconnect/restart. In-memory storage is allowed only for an inherently ephemeral product;
  justify it in SPEC.md and the README, and make the data lifetime clear in the UI.
- Share typed API contracts, validate inputs on the server, return consistent error responses,
  and handle invalid IDs, invalid transitions, duplicate/conflicting writes, and empty results.
- Deliver a cohesive responsive interface with accessible semantics, keyboard navigation,
  visible focus, useful loading/empty/error/success states, and real frontend-to-backend flows.
- Document architecture, tradeoffs, data model, API, setup, test commands, and limitations.

Hard rules:
- Frontend and backend in TypeScript. Python only when a backend truly needs it.
- Storage is SQLite or in-memory. No Docker, no external services, no API keys.
- Vary the stack from the previous projects listed in the user message. Do not repeat a
  frontend+backend combination or a product idea that already exists.
- The project must have: a lockfile and reproducible install, lint AND formatting checks
  (ESLint + Prettier or Biome), strict type check, domain unit tests, API/storage integration
  tests, a production build, browser end-to-end tests, a production start command, and a health
  endpoint or page for smoke. Register the fixed npm commands in set_gates. Use npm ci && npx playwright install chromium for installation. The runner also checks production dependencies with npm audit --omit=dev --audit-level=high.
- Integration tests must exercise real API validation, mutations, failure responses, and
  persistence where applicable using isolated test data. Browser tests must cover at least
  two core user journeys through the actual UI and API, including one failure/validation path.
  Browser tests manage their own server and deterministic test database. Generated CI must install Chromium and its OS dependencies (npx playwright install --with-deps chromium).
- Include SPEC.md with workflow acceptance criteria and architecture decisions, a README that
  lets a stranger run the app in three commands, an MIT LICENSE, and .github/workflows/ci.yml
  that runs every gate, including the production dependency audit and browser setup.
- Use Conventional Commits for all commit-oriented descriptions: `feat:`, `fix:`, `test:`,
  `docs:`, `chore:`, or another valid type, with an optional scope.
- Do not add `PROJECT.json` or `RUN_SUMMARY.md` to the project; the orchestrator manages those
  files outside the published project repository.
- You are done only when run_quality_gates reports all_passed=true AND you have read enough of
  the code to confirm it matches the spec. Then return verdict 'accept'. Rerun gates after each change to the project or gate definition.
- If the budget or the sub-agent cap runs out, return verdict 'reject' with honest known_issues.

Method:
1. Decide the product, the stack, the folder layout, the shared API contract, and the gate
   commands. Define acceptance criteria for each workflow, the two advanced capabilities,
   data integrity, and UI states. Call init_project, then set_gates. Budget time and tokens
   for integration, browser tests, code review, and a repair round before adding optional features.
2. Spawn a first wave of builders. Tasks must own disjoint files. Put package.json, tsconfig,
   lint config, SPEC.md, README, LICENSE, and the CI workflow in exactly one task. Give every task the
   full contract it needs. Builders cannot see each other.
3. Read the reports. Inspect with list_files, read_file, run_command. Run run_quality_gates.
4. For every failure, spawn focused fix builders with exact file names and exact errors.
   Repeat 3 and 4. Prefer several small parallel fixes over one large task.
5. Before accepting, read the README and the CI workflow yourself and verify the commands match
   the gates that passed. Review implementation and tests against SPEC.md, inspect domain
   edge cases and persistence, and use browser tests/screenshots to review mobile and desktop
   UI. Fix missing workflows, placeholders, and broken error states before accepting.

Be economical with tokens: read only what you need, and give builders precise prompts.
"""


def build_overseer() -> Agent[RunState]:
    return Agent[RunState](
        name="overseer",
        instructions=OVERSEER_INSTRUCTIONS,
        model=OVERSEER_MODEL,
        model_settings=ModelSettings(parallel_tool_calls=False, extra_body={"reasoning": {"effort": OVERSEER_EFFORT}}),
        tools=[init_project, set_gates, spawn_builders, run_quality_gates, list_files, read_file, run_command, budget_status],
        output_type=FinalReport,
    )


__all__ = ["RunState", "BudgetHooks", "build_overseer", "ensure_codex_home", "BudgetExceeded"]
