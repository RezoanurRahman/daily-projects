# Handoff: Daily Cloud Multi-Agent Project Generator

## Current policy (2026-10-05; supersedes the historical daily scope below)

- Build every two days at the existing 03:17 UTC time. The daily Actions trigger runs a cheap
  calendar job; `orchestrator.schedule` gates the build using elapsed days from 2026-10-05.
  The next build is October 7, then October 9. This preserves the interval across months and
  leap years. Manual `workflow_dispatch` bypasses the calendar.
- Raise scope to a substantial portfolio product: 4-6 connected workflows, several related
  entities, at least two useful domain capabilities beyond CRUD, and a polished accessible UI.
  Roughly 3000-6000 meaningful lines is guidance, never a quota.
- Prefer SQLite with initialization/seed data, relational integrity, transactional rules,
  and persistence tests. In-memory storage requires a product-specific justification.
- Require SPEC.md acceptance criteria and architecture decisions; review code, tests, docs,
  and desktop/mobile UI before accepting. Reserve capacity for integration and repair.
- All quality commands are mandatory and nonblank: install, lint/format, typecheck, unit
  tests, API/storage integration tests, production build, browser E2E, production start/smoke.
  Generated CI must execute the same checks, including browser setup.
- Retain the $10 per-run cost cap, model settings, agent caps, and five-hour build limit.
  Fewer scheduled builds reduce total usage; unfinished work is still preserved as a draft.
- Calendar and acceptance-gate regressions are covered by the orchestrator test suite.

Date: 2026-09-18
Status: Orchestrator built; accepted projects are published to standalone public repositories.

## Goal

A system that runs every day in the cloud, with no machine of mine running, and that:

1. Chooses a small software project.
2. Builds it with several coding agents working in parallel.
3. Reviews the result.
4. Commits the result to my GitHub repository.

## Decisions Made

### Orchestration framework: OpenAI Agents SDK

Chosen because I already use Codex. Codex CLI runs as an MCP server (`codex mcp`), and the
Agents SDK calls it. No glue layer is needed. The SDK supplies handoffs, guardrails, and
tracing.

Alternatives that were considered and rejected for this use case:

| Framework | Why not chosen |
|---|---|
| LangGraph | Better for explicit state graphs, cycles, and human-in-the-loop. Heavier than this task needs. |
| Temporal | A durability layer for long runs that must survive a crash. Overkill for a disposable daily project. |
| Claude Code Workflow tool / subagents | Good, but it needs Claude Code to be running. This task must run unattended in the cloud. |

### Execution platform: GitHub Actions scheduled workflow

The Actions runner is the cloud machine. Git and authentication are already present, secrets
storage is built in, and the virtual machine is thrown away after each run.

Alternatives that were considered:

| Option | When to switch to it |
|---|---|
| Codex Cloud (hosted by OpenAI) | If zero infrastructure matters more than control of the orchestration. |
| Modal or Fly Machines with cron | If a run needs more than 6 hours, needs a GPU, or needs long-lived state. |
| Temporal Cloud | If a run must resume exactly where it stopped after a crash. |

### Repository layout: private orchestrator plus public project repositories

The private `daily-projects` repository keeps drafts, root-level run metadata, and the portfolio
index. An accepted project is published to a new public repository owned by the user. The
`DAILY_BOT_PAT` secret creates and pushes that repository.

```
daily-projects/
  .github/workflows/daily.yml
  orchestrator/
    main.py
    publish.py
  runs/
    YYYY-MM-DD-project-PROJECT.json
    YYYY-MM-DD-project-RUN_SUMMARY.md
  draft/
    YYYY-MM-DD-project/
```

## Pipeline

```
GitHub Actions cron (daily, UTC)
  └─ ubuntu-latest runner (4 vCPU / 16 GB, 6 h maximum)
       ├─ npm i -g @openai/codex
       ├─ python orchestrator/main.py   (Agents SDK)
       │     ├─ idea      -> choose the project
       │     ├─ planner   -> specification plus 2-4 independent tasks
       │     ├─ builder xN -> Codex CLI through MCP, one git worktree each, in parallel
       │     └─ reviewer  -> review the diff
       ├─ accepted -> gh repo create + push standalone public repository
       └─ draft/metadata -> commit and push daily-projects
```

Design rules agreed:

- One git worktree for each builder. This prevents file collisions during parallel work.
- Structured output between stages, with a Pydantic schema. The orchestrator must not parse prose.
- A hard cost cap for each day, inside the orchestrator.

## Draft Workflow File

```yaml
name: daily-project
on:
  schedule:
    - cron: "0 3 * * *"   # 03:00 UTC
  workflow_dispatch:       # manual trigger

permissions:
  contents: write

jobs:
  build:
    runs-on: ubuntu-latest
    timeout-minutes: 120
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: "22" }
      - uses: actions/setup-python@v5
        with: { python-version: "3.12" }

      - run: npm i -g @openai/codex
      - run: pip install openai-agents

      - name: Run orchestrator
        env:
          OPENAI_API_KEY: ${{ secrets.OPENAI_API_KEY }}
          MAX_USD: "5"
        run: python orchestrator/main.py

      - name: Commit result
        run: |
          git config user.name "daily-bot"
          git config user.email "bot@users.noreply.github.com"
          git add projects/
          git diff --staged --quiet || git commit -m "feat: publish daily project"
          git push
```

## Draft Orchestrator Core

```python
from agents import Agent, Runner
from agents.mcp import MCPServerStdio

codex = MCPServerStdio(params={"command": "codex", "args": ["mcp"]})

builder = Agent(
    name="builder",
    instructions="Implement the assigned task in the given worktree. Run tests.",
    mcp_servers=[codex],
)
planner = Agent(
    name="planner",
    instructions="Pick one small project. Emit a spec and 2-4 independent tasks.",
    output_type=Plan,        # pydantic
)

plan = (await Runner.run(planner, "Pick today's project.")).final_output
results = await asyncio.gather(*[Runner.run(builder, t.prompt) for t in plan.tasks])
```

## Known Problems To Handle

- GitHub disables a scheduled workflow after 60 days without repository activity. The bot
  commits count as activity, so the loop sustains itself once it runs. But a run of continuous
  failures stops the commits and the workflow dies silently. Add a failure notification.
- Actions cron is best-effort. At peak hours a run starts 10 to 60 minutes late. Do not
  schedule on the hour.
- A commit made with `GITHUB_TOKEN` does not trigger other workflows. This is loop protection.
  It is acceptable here. It matters only if the generated project also needs its own CI run.
  In that case use a personal access token or a `workflow_dispatch` chain.
- Actions minutes: a public repository has no limit. A private repository has 2000 free minutes
  each month. A 2-hour run each day is about 3600 minutes. Make the repository public or accept
  the cost.
- The real cost is the API, not the runner. Cap the cost in the orchestrator and also set a
  spend limit in the OpenAI dashboard as a second defence.
- The runner is thrown away after the run. Therefore
  `codex exec --dangerously-bypass-approvals-and-sandbox` is acceptable inside the runner and
  avoids sandbox problems. Do not use that flag on a local machine.

## Environment Note

In the session that produced this document, the local `codex` MCP server failed to connect with
the error `CONNECTION_CLOSED`. Fix that before any local testing of the Codex MCP path.

## Next Step

Scaffold the repository: the workflow file, the orchestrator, the agent definitions, and the
cost cap.

## Functional Concept (agreed 2026-09-18, grill-me session)

| # | Topic | Decision |
|---|---|---|
| 1 | Purpose | Build a public portfolio of small tools. Generated projects are the product. |
| 2 | Audience | Public GitHub visitors. Each project needs a good README and a working run command. |
| 3 | Idea source | Planner agent chooses at random. No input from the user. |
| 4 | Size | Medium: 1000-3000 lines, several hours of agent time. |
| 5 | Kind | Web apps. Planner rotates FE frameworks, BE frameworks, and tooling. Lint, type check, CI config, and best practices are part of every project. |
| 6 | Languages | TypeScript and JavaScript. Python only when necessary. |
| 7 | Reject path | Fix rounds until the reviewer accepts or the budget is empty. |
| 8 | Verification | The orchestrator executes the checks. Reviewer opinion alone is not enough. |
| 9 | App shape | Full stack in one folder: FE + BE + shared types. Task split: FE, BE, shared contract and tests. |
| 10 | Storage | Planner decides per project (SQLite, in-memory, or a real DB). |
| 11, 13 | Hard gates | All four block the commit: unit tests, lint and format, type check, end-to-end smoke (start server, hit one endpoint or page). |
| 12 | Project CI | Push with a fine-grained PAT so each project's own GitHub workflow really runs. |
| 14 | Builders | Codex CLI only. |
| 15, 17 | Budget | Hard cap 10 USD per project per day, inside the orchestrator. Second defence: OpenAI dashboard spend limit. |
| 16 | Memory | Repository is the memory. Planner reads projects/ folder names and summaries from git. |
| 18 | Partial result | Budget empty before accept: commit to draft/, not to projects/. A later run may resume a draft. |
| 19 | Presentation | Root README with a generated table: name, date, stack, summary, status, link. |
| 20 | Notification | GitHub issue on failure only. |

### Consequences for the build

- New secret required: a fine-grained PAT with `contents: write` and `workflows: write`. The
  push step must use it instead of `GITHUB_TOKEN`, or project workflows stay silent.
- The Codex sandbox flag in `codex_runner.py` stays. It is acceptable on the disposable runner.
- If the planner picks a real database, the runner must start it. Add Docker (`services:` or
  `docker compose`) to the smoke step, or constrain the planner to SQLite or in-memory until
  this exists. Decision open.
- Cost model change: `MAX_USD` default becomes `10`. Fix rounds loop until `Budget.check` raises.
- Draft resume: the planner prompt must list `draft/` entries with their review verdict, so a
  run can pick "finish draft X" instead of a new idea.
- Timeouts: `timeout-minutes: 120` in `daily.yml` is too low for a medium app plus fix rounds.
  Raise toward the 6-hour runner limit and match `timeout_s` in the Codex runner.

### Open points not covered by the 20 questions

- Real database in the runner (see above).
- License for generated projects (MIT is the usual public choice).
- Whether a run should skip when a draft exists, or always create a new idea and only sometimes resume.

## Architecture Correction (2026-09-18, after the interview)

Two models, two providers, one control loop in Python:

| Role | Model | Provider | Effort | How it runs |
|---|---|---|---|---|
| Overseer | gpt-5.6-luna | api.openai.com | max | OpenAI Agents SDK agent with tools. Plans, delegates, verifies, drives fixes. Never writes code. |
| Builders | deepseek-flash | api.deepseek.com, OpenAI-compatible | max | `codex exec --json` subprocess, one git worktree each, run-local CODEX_HOME with a DeepSeek provider. |

Caps enforced in Python, not by the model: 10 USD per run, 30 sub-agents per run, 6 in parallel,
5 h overseer wall clock, 45 min per builder. Storage is SQLite or in-memory only for now.

Files:

```
orchestrator/
  main.py         entry point, publish-or-draft decision, root metadata, commit
  overseer.py     Luna agent, tools (init_project, set_gates, spawn_builders, run_quality_gates,
                  list_files, read_file, run_command, budget_status), budget hooks
  codex_runner.py codex exec wrapper + DeepSeek provider config
  checks.py       executed gates: install, lint, typecheck, test, build, smoke
  cost.py         USD cap; prices for both models are PLACEHOLDERS, set PRICES_JSON
  portfolio.py    root metadata and run summaries; regenerates root README table
  publish.py      accepted-project history via git subtree split, clone, public repo creation, push
  gitops.py       worktree, merge, commit helpers
  schemas.py      Pydantic models at every boundary
tests/
  conftest.py     throwaway repository that looks like a finished run, plus a fake `gh`
  test_publish.py publish path, offline. Runs in CI and before every daily run.
```

Run them with `pip install -r orchestrator/requirements-dev.txt && python -m pytest tests -q`.

Secrets required in the GitHub repository: `OPENAI_API_KEY`, `DEEPSEEK_API_KEY`, `DAILY_BOT_PAT`
(fine-grained, repository Administration:write + Contents:write + Workflows:write), optional
`PRICES_JSON`.

## Next Steps

1. `git init`, create the public GitHub repository, add the four secrets.
2. Set real prices in `PRICES_JSON`. Until then the cap uses placeholder prices.
3. Run once with `workflow_dispatch` and `max_usd=3` as a smoke test of the pipeline itself.
4. Confirm the Codex CLI accepts `wire_api = "chat"` with the DeepSeek endpoint and that the
   `-m deepseek-flash` model id is correct for that provider.
5. Later: Docker in the runner so the overseer may choose Postgres; draft resume rule.

## Review Fixes (2026-09-19)

- Draft path crashed: a tracked `PROJECT.json` was deleted from disk before `git mv`, and git
  refused with "bad source". Metadata files are now removed with `git rm` in `_relocate_project`.
- Published repositories are named `<slug>` only (owner decision 2026-09-19). A taken name gets a `-2`, `-3`, ... suffix.
- Metadata is committed under `runs/` before publishing, then updated with the repository URL.
  A crash after publishing can no longer hide a published project from the memory list.
- Metadata and run summaries moved from the repository root to `runs/`.
- Leftover `PROJECT.json` and `RUN_SUMMARY.md` deleted from the GearLoop repository.
- Kept by decision of the owner: PAT with Administration write, and the owner's own git identity
  on bot commits.
- Publishing carries the commit history (owner decision 2026-09-19): `git subtree split` on the
  project folder, then one extra commit that removes PROJECT.json and RUN_SUMMARY.md, then
  `gh repo create --push`. Authors stay as committed on the runner.

## Leafline Publication Failure (2026-09-19)

Leafline passed every gate and was then demoted to a draft by the publish step:

```
gh repo create RezoanurRahman/leafline failed: <run dir>/publish-leafline-wkjhdoik
is not a git repository. Run `git -C "<run dir>/publish-leafline-wkjhdoik" init` to initialize it
```

Cause: the commit-history change (fc011b2) handed `gh repo create --source` a **linked git
worktree**. `gh` accepts a source directory only when `git rev-parse --git-dir` prints exactly
`.git`; a linked worktree prints an absolute path into the parent repository's
`.git/worktrees/...`, so `gh` calls it "not a git repository". The version before fc011b2 passed
a `git init` directory, which is why the earlier shelfmark publication worked.

Fixed, and guarded against a repeat:

- `build_history_checkout` **clones** the split branch instead of adding a worktree. A clone is a
  standalone repository, so `gh` accepts it.
- The clone drops the inherited `origin`, copies the repository's git identity (a clone inherits
  no local config), and renames the split branch to `main` — GitHub makes the first pushed branch
  the default, so the old code would have published a repository whose default branch was
  `publish/<slug>`.
- `assert_gh_source_dir` re-checks gh's own precondition before gh is called, so the failure is
  reported as a precondition, not as a confusing gh message at the end of a paid run.
- `tests/` exercises the whole publish path offline, with a fake `gh` that enforces the same
  `--source` rule. The end-to-end test reproduces the leafline error against fc011b2's code and
  passes against the fix.
- CI (`.github/workflows/ci.yml`) runs the tests on every push and pull request, and `daily.yml`
  runs them before the orchestrator starts spending money.
