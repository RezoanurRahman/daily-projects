# Architecture and operations

Daily Projects is a Python orchestration program that runs on a GitHub-hosted Linux runner. A scheduled or manual build chooses one application, assigns implementation tasks, verifies the result and publishes the accepted project in its own repository.

## Where to start

| File | Responsibility |
|---|---|
| [main.py](orchestrator/main.py) | Run deadline, acceptance decision, draft and metadata persistence |
| [overseer.py](orchestrator/overseer.py) | Agent tools, task allocation, Git worktrees and review |
| [codex_runner.py](orchestrator/codex_runner.py) | Codex JSON event parsing and DeepSeek configuration |
| [sandbox.py](orchestrator/sandbox.py) | Container boundaries, environment and subprocess cleanup |
| [checks.py](orchestrator/checks.py) | Required npm scripts, production dependency audit and smoke test |
| [cost.py](orchestrator/cost.py) | Estimated usage accounting |
| [publish.py](orchestrator/publish.py) | Git subtree extraction and GitHub publication |
| [portfolio.py](orchestrator/portfolio.py) | Run records and generated README index |
| [schemas.py](orchestrator/schemas.py) | Structured agent inputs and reports |

## Building and reviewing an app

The overseer uses the OpenAI Agents SDK and Pydantic tool schemas. It chooses the stack, defines the application specification and delegates work to DeepSeek through the Codex CLI. The limits are 30 builder tasks per run, six concurrent builders, a 45-minute builder timeout and a five-hour overall deadline.

Each task gets a worktree from the same starting commit. The builder receives a container with just its project directory and its own Codex configuration mounted. The host handles Git commits and merges. A finished task merges immediately while the other builders continue running. Conflicting merges are reported to the overseer for a new attempt.

The acceptance process creates a separate, detached Git worktree from the committed project, then runs the required checks in containers. A successful report is bound to the Git tree that passed. Changes to the project or check configuration require another successful report before publication.

The standard npm scripts are:

```bash
npm ci
npx playwright install chromium
npm audit --omit=dev --audit-level=high
npm run lint && npm run format:check
npm run typecheck
npm test
npm run test:integration
npm run build
npm run test:e2e
npm start
```

The smoke check starts a fresh container, starts the production server and checks its HTTP health endpoint on `127.0.0.1`. Browser and application tests use loopback networking. The runner image installs Chromium's OS dependencies. Generated app CI must install them too.

The checks establish that the registered scripts exit successfully, that the server starts, and that the source tree tested matches the source selected for publication. The overseer also reads the specification and tests to judge their coverage. Automated checks and code review cannot guarantee the absence of bugs.

## Credential and runtime boundaries

The trusted orchestrator receives the OpenAI API key, the builder's DeepSeek key and the credentials needed for GitHub publication. A builder container receives only the DeepSeek key. Installation, tests, production smoke and inspection containers receive no API or GitHub credentials. They do not mount the parent Git checkout, the Docker socket or the host home directory.

The builder uses Codex's unrestricted execution mode inside its container. The container runs as the host's unprivileged user, with capabilities dropped and no added privileges. A builder can still use its own provider key. Use a dedicated credential with provider-side limits, and rotate it before resuming the schedule. The host checks staged files for literal runner credentials and redacts known credential values from recorded output.

Installation and dependency audits require network access. The remaining check containers use isolated networking. The GitHub workflow uses a non-persisted repository token for checkout and a token supplied to the trusted publication process for cross-repository writes.

## Estimated spending

`MAX_USD` defaults to 10 USD. The program checks completed usage before starting another call or queued builder. API providers charge during execution, and concurrent calls can finish after the threshold has been reached. Interrupted calls may also lack a complete usage report.

Set provider-level spending limits before enabling the workflow. The local ledger measures estimated cost and records stages with incomplete usage. It cannot enforce a hard external billing cap.

## Publication and recovery

Accepted code lives in a separate repository. The orchestrator extracts the project history with `git subtree split` and clones it into a standalone repository. This avoids the GitHub CLI rejecting a linked Git worktree as its source.

The orchestrator records the intended repository, source commit and project path before creating the remote. A repository marked for the same run can be retried with a normal Git push. Existing unrelated repositories are refused and unrelated name collisions get a numeric suffix. If publication fails, the run record preserves the target and the pre-move source revision so the operator can retry against the saved source.

After acceptance, the main repository keeps the run metadata and summary. Drafts retain completed merged code when available. Run records are in [runs/](runs/); they preserve the acceptance criteria and reported failures from the original experiment. Commit references within those historical records may refer to the original history before repository cleanup.

## Test locally

The offline suite requires Python 3.12 and Git.

```bash
uv run --no-project --python 3.12 --with-requirements orchestrator/requirements.lock.txt python -m pytest -q
```

The container integration tests also require Docker. Run them on Linux:

```bash
docker build -t daily-projects-runner:local orchestrator
RUN_CONTAINER_TESTS=1 uv run --no-project --python 3.12 --with-requirements orchestrator/requirements.lock.txt python -m pytest -q
```

## Restore scheduled generation

The daily workflow is manually disabled. The last six scheduled build attempts failed during checkout, starting October 19, 2026. The code review and offline regression tests do not establish that the model endpoints and publishing credentials work today.

Before re-enabling it:

1. Verify the provider/model IDs and configure restricted `OPENAI_API_KEY` and `DEEPSEEK_API_KEY` credentials with provider-side usage limits. Set `PRICES_JSON` to current token prices if needed.
2. Configure a dedicated `DAILY_BOT_PAT` permitted to create and push the intended public project repositories, including workflow files. Confirm the checkout and publication authentication paths. Set `PUBLISH_OWNER` as appropriate.
3. Review the current dependency audit findings for any application you intend to deploy.
4. Run CI, then enable and manually dispatch one low-budget build. Check the resulting project, run record and public repository before letting the calendar run unattended.

The calendar checks the UTC date against October 5, 2026 and builds every other day. A manual dispatch bypasses the calendar. Actual start times depend on GitHub Actions scheduling.
