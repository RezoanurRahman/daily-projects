# Daily Projects

[![CI](https://github.com/RezoanurRahman/daily-projects/actions/workflows/ci.yml/badge.svg)](https://github.com/RezoanurRahman/daily-projects/actions/workflows/ci.yml)

I started this project to see whether I could run a multi-agent software development workflow on a schedule, with GitHub Actions doing the work while I was away from my computer. I built the orchestration in Python. GPT-5.6 Luna planned and reviewed the work through the OpenAI Agents SDK, and DeepSeek builders generated the application code through the Codex CLI.

The experiment ran from September to October 2026. It produced 24 public full-stack applications and two drafts. The generation workflow is currently paused.

## Results

| | Recorded result |
|---|---:|
| Published applications | 24 |
| Drafts | 2 |
| Published apps using SQLite, integration tests and browser tests | 5 |
| Recorded API cost estimate across 26 projects | $15.88 |

I checked the published repositories on December 21, 2026. All 24 had successful latest CI runs. The cost figure comes from the pipeline's token ledger and excludes usage it could not account for during interrupted runs.

## Two applications from the experiment

| [Wallwise](https://github.com/RezoanurRahman/wallwise) | [Inkline](https://github.com/RezoanurRahman/inkline) |
|---|---|
| ![Wallwise dashboard showing exhibition planning metrics](docs/images/wallwise.png) | ![Inkline materials view showing stock and reservations](docs/images/inkline.png) |
| React, Elysia, SQLite. Exhibition scheduling, artwork placement and lifecycle rules. | Vue, Koa, SQLite. Press scheduling conflicts and transactional material reservations. |
| [Specification](https://github.com/RezoanurRahman/wallwise/blob/main/SPEC.md) / [CI](https://github.com/RezoanurRahman/wallwise/actions) | [Specification](https://github.com/RezoanurRahman/inkline/blob/main/SPEC.md) / [CI](https://github.com/RezoanurRahman/inkline/actions) |

These screenshots came from fresh local builds of the public repositories using their demo data. To try either app, clone its repository and run `npm ci`, `npm run build` and `npm start`.

## How the pipeline works

```mermaid
flowchart TD
    A["GitHub Actions / calendar"] --> B["Python overseer"]
    B --> C["Plan and specification"]
    C --> D["Parallel builders in Git worktrees"]
    D --> E["Merge completed changes"]
    E --> F["Quality checks on a clean checkout"]
    F -->|Fixes needed| D
    F -->|Accepted| G["Publish separate GitHub repository"]
    F -->|Budget or time expires| H["Preserve completed work as a draft"]
    G --> I["Run records and portfolio index"]
    H --> I
```

A builder works in its own Git worktree so agents can implement different parts of the same application without sharing a working directory. The overseer reads the results and requests fixes. Python controls the acceptance decision, tracks estimated usage and calls GitHub to publish the tested application.

The December review identified a real failure in the Fundstead run: four builders finished, one hung, and the orchestrator discarded all completed work when the deadline expired. I updated the pipeline to merge completed tasks as they finish and added regression tests for cancellation, stale gate reports, budget tracking and publication retries. Generated code now runs in containers with limited access to the runner.

See [the architecture and operations notes](ARCHITECTURE.md) for the execution model, its limits and how to resume generation.

## Run the orchestrator tests

The tests use temporary Git repositories and simulate the model and GitHub calls. No API credentials are required. With Python 3.12, Git and [uv](https://docs.astral.sh/uv/) installed:

```bash
uv run --no-project --python 3.12 --with-requirements orchestrator/requirements.lock.txt python -m pytest -q
```

To run the container integration tests as well, use the commands in [ARCHITECTURE.md](ARCHITECTURE.md). GitHub Actions runs them in CI.

## Project history

The acceptance standard changed during the experiment. The initial 19 accepted apps had install, lint, type, unit, build and smoke checks registered. The five accepted apps from October 7 onward also had API/storage integration and browser end-to-end gates. Each run record describes the actual commands and limitations.

The December pipeline adds a production dependency audit and checks the committed source tree from a fresh checkout. The historical applications were accepted under the criteria in effect when they were built.

<!-- projects:begin -->
| Date | Project | Stack | Storage | Checks | Run record |
|---|---|---|---|---|---|
| 2026-10-17 | [Wallwise](https://github.com/RezoanurRahman/wallwise) | React 19 + Vite + Elysia 1 + @elysiajs/node | sqlite | Extended | [Record](runs/2026-10-17-wallwise-RUN_SUMMARY.md) |
| 2026-10-15 | [Fundstead](runs/2026-10-15-fundstead-PROJECT.json) | React 19 + Vite 7 + Koa 3 + @koa/router | sqlite | Draft | [Record](runs/2026-10-15-fundstead-RUN_SUMMARY.md) |
| 2026-10-13 | [Benchflow](https://github.com/RezoanurRahman/benchflow) | Preact 10 + Vite 7 + Hapi 21 | sqlite | Extended | [Record](runs/2026-10-13-benchflow-RUN_SUMMARY.md) |
| 2026-10-11 | [Inkline](https://github.com/RezoanurRahman/inkline) | Vue 3 + Vite + Koa 3 + @koa/router | sqlite | Extended | [Record](runs/2026-10-11-inkline-RUN_SUMMARY.md) |
| 2026-10-09 | [Nightward](https://github.com/RezoanurRahman/nightward) | SolidJS 1.9 + Vite + Express 5 | sqlite | Extended | [Record](runs/2026-10-09-nightward-RUN_SUMMARY.md) |
| 2026-10-07 | [Caregrid](https://github.com/RezoanurRahman/caregrid) | Lit 3 + Vite + Fastify 5 | sqlite | Extended | [Record](runs/2026-10-07-caregrid-RUN_SUMMARY.md) |
| 2026-10-05 | [Wingbeat](https://github.com/RezoanurRahman/wingbeat) | Preact 10 + Vite 7 + Elysia 1 + Node adapter | in-memory | Initial | [Record](runs/2026-10-05-wingbeat-RUN_SUMMARY.md) |
| 2026-10-04 | [Probehouse](https://github.com/RezoanurRahman/probehouse) | Vue 3 + Vite + Fastify 5 | in-memory | Initial | [Record](runs/2026-10-04-probehouse-RUN_SUMMARY.md) |
| 2026-10-03 | [Grantlane](https://github.com/RezoanurRahman/grantlane) | Preact 10 + Vite 7 + Hono 4 + Node adapter | in-memory | Initial | [Record](runs/2026-10-03-grantlane-RUN_SUMMARY.md) |
| 2026-10-02 | [Batchday](https://github.com/RezoanurRahman/batchday) | React 19 + Vite + Polka 1 + Node HTTP | in-memory | Initial | [Record](runs/2026-10-02-batchday-RUN_SUMMARY.md) |
| 2026-10-01 | [Stallmate](https://github.com/RezoanurRahman/stallmate) | Hyperapp 2 + Vite + Express 5 | in-memory | Initial | [Record](runs/2026-10-01-stallmate-RUN_SUMMARY.md) |
| 2026-09-30 | [Rallyboard](https://github.com/RezoanurRahman/rallyboard) | Vanilla TypeScript + Vite + Node HTTP | in-memory | Initial | [Record](runs/2026-09-30-rallyboard-RUN_SUMMARY.md) |
| 2026-09-29 | [Waypoint](https://github.com/RezoanurRahman/waypoint) | Svelte 5 + Vite + Koa 3 + @koa/router | in-memory | Initial | [Record](runs/2026-09-29-waypoint-RUN_SUMMARY.md) |
| 2026-09-28 | [Harborlog](https://github.com/RezoanurRahman/harborlog) | Qwik 1 + Vite + Elysia 1 + Node adapter | in-memory | Initial | [Record](runs/2026-09-28-harborlog-RUN_SUMMARY.md) |
| 2026-09-27 | [Kiln Notes](https://github.com/RezoanurRahman/kiln-notes) | Nuxt 3 + Vite + Fastify 5 | in-memory | Initial | [Record](runs/2026-09-27-kiln-notes-RUN_SUMMARY.md) |
| 2026-09-26 | [Mendery](https://github.com/RezoanurRahman/mendery) | Alpine.js 3 + Vite 7 + h3 1 + Node HTTP | in-memory | Initial | [Record](runs/2026-09-26-mendery-RUN_SUMMARY.md) |
| 2026-09-25 | [Shiftwell](https://github.com/RezoanurRahman/shiftwell) | React 19 + Vite + Fastify 5 | in-memory | Initial | [Record](runs/2026-09-25-shiftwell-RUN_SUMMARY.md) |
| 2026-09-24 | [Cuecraft](https://github.com/RezoanurRahman/cuecraft) | Astro 5 + Vite + Express 5 | in-memory | Initial | [Record](runs/2026-09-24-cuecraft-RUN_SUMMARY.md) |
| 2026-09-23 | [Tableline](https://github.com/RezoanurRahman/tableline) | Mithril 2 + Vite + Polka 1 + Node HTTP | in-memory | Initial | [Record](runs/2026-09-23-tableline-RUN_SUMMARY.md) |
| 2026-09-22 | [Briefwell](https://github.com/RezoanurRahman/briefwell) | Angular 19 + Vite + NestJS 11 | in-memory | Initial | [Record](runs/2026-09-22-briefwell-RUN_SUMMARY.md) |
| 2026-09-21 | [Parcel Pilot](https://github.com/RezoanurRahman/parcel-pilot) | Preact 10 + Vite 7 + Restify 11 | in-memory | Initial | [Record](runs/2026-09-21-parcel-pilot-RUN_SUMMARY.md) |
| 2026-09-20 | [Signal Ledger](https://github.com/RezoanurRahman/signal-ledger) | Lit 3 + Vite + Hapi 21 + Node adapter | in-memory | Initial | [Record](runs/2026-09-20-signal-ledger-RUN_SUMMARY.md) |
| 2026-09-19 | [Leafline](https://github.com/RezoanurRahman/leafline) | SolidJS 1.9 + Vite + Koa 3 + @koa/router | in-memory | Initial | [Record](runs/2026-09-19-leafline-RUN_SUMMARY.md) |
| 2026-09-18 | [Workshop Flow](draft/2026-09-18-workshop-flow/) | Svelte 5 + Vite + Fastify 5 | in-memory | Draft | [Record](runs/2026-09-18-workshop-flow-RUN_SUMMARY.md) |
| 2026-09-18 | [Shelfmark](https://github.com/RezoanurRahman/shelfmark) | Vue 3 + Vite + Express 5 | in-memory | Initial | [Record](runs/2026-09-18-shelfmark-RUN_SUMMARY.md) |
| 2026-09-18 | [GearLoop](https://github.com/RezoanurRahman/gearloop) | React 19 + Vite + Hono 4 + Node adapter | in-memory | Initial | [Record](runs/2026-09-18-gearloop-RUN_SUMMARY.md) |
<!-- projects:end -->

The apps are local-first demos. Review their individual deployment limitations before using them with real user data. The December production dependency audit found one moderate advisory for Wallwise and two moderate advisories for Inkline. The full development dependency trees also have open advisories. Benchflow, Nightward and Caregrid had high-severity production advisories, so I have left them out of the featured examples.

## License

[MIT](LICENSE)
