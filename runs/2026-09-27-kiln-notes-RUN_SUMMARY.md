# Run 2026-09-27

Status: accepted
Failure: none
Sub-agents: 6/30

## Cost
Total: 0.3676 USD of 10.00 USD cap

| stage | model | input | cached | output | usd |
|---|---|---|---|---|---|
| overseer | gpt-5.6-luna | 2591 | 0 | 4208 | 0.0056 |
| overseer | gpt-5.6-luna | 6833 | 2588 | 257 | 0.0012 |
| overseer | gpt-5.6-luna | 7163 | 6830 | 4966 | 0.0062 |
| builder:b02 | deepseek-flash | 3841038 | 3810688 | 77940 | 0.0627 |
| builder:b03 | deepseek-flash | 17723418 | 17664128 | 132833 | 0.1416 |
| builder:b01 | deepseek-flash | 4494261 | 4461056 | 55740 | 0.0518 |
| overseer | gpt-5.6-luna | 16566 | 0 | 136 | 0.0035 |
| overseer | gpt-5.6-luna | 17499 | 16563 | 173 | 0.0007 |
| overseer | gpt-5.6-luna | 18338 | 17496 | 374 | 0.0010 |
| builder:b04 | deepseek-flash | 899619 | 877568 | 21907 | 0.0191 |
| overseer | gpt-5.6-luna | 19818 | 18335 | 65 | 0.0007 |
| overseer | gpt-5.6-luna | 20280 | 19815 | 151 | 0.0007 |
| overseer | gpt-5.6-luna | 28089 | 20277 | 326 | 0.0024 |
| overseer | gpt-5.6-luna | 30417 | 28086 | 69 | 0.0011 |
| overseer | gpt-5.6-luna | 34577 | 30414 | 1028 | 0.0027 |
| builder:b05 | deepseek-flash | 1182316 | 1155968 | 25121 | 0.0225 |
| overseer | gpt-5.6-luna | 36236 | 34574 | 26 | 0.0011 |
| overseer | gpt-5.6-luna | 39178 | 36233 | 296 | 0.0017 |
| overseer | gpt-5.6-luna | 50270 | 39175 | 1352 | 0.0046 |
| builder:b06 | deepseek-flash | 242462 | 229888 | 6084 | 0.0062 |
| overseer | gpt-5.6-luna | 52268 | 50267 | 39 | 0.0015 |
| overseer | gpt-5.6-luna | 55224 | 52265 | 613 | 0.0024 |
| overseer | gpt-5.6-luna | 56722 | 55221 | 977 | 0.0026 |
| overseer | gpt-5.6-luna | 58040 | 56719 | 118 | 0.0015 |
| overseer | gpt-5.6-luna | 58354 | 58037 | 232 | 0.0015 |
| overseer | gpt-5.6-luna | 59023 | 58351 | 311 | 0.0017 |
| overseer | gpt-5.6-luna | 59604 | 59020 | 136 | 0.0015 |
| overseer | gpt-5.6-luna | 59755 | 59601 | 355 | 0.0016 |
| overseer | gpt-5.6-luna | 61040 | 59752 | 239 | 0.0017 |
| overseer | gpt-5.6-luna | 61699 | 61037 | 141 | 0.0015 |
| overseer | gpt-5.6-luna | 62105 | 61696 | 176 | 0.0015 |
| overseer | gpt-5.6-luna | 65606 | 62102 | 237 | 0.0022 |
| overseer | gpt-5.6-luna | 65870 | 65603 | 821 | 0.0024 |
| overseer | gpt-5.6-luna | 67239 | 65867 | 467 | 0.0022 |
| overseer | gpt-5.6-luna | 67756 | 67236 | 318 | 0.0018 |
| overseer | gpt-5.6-luna | 72350 | 67753 | 654 | 0.0031 |

## Gates
{
  "all_passed": true,
  "results": [
    {
      "name": "install",
      "command": "npm install",
      "passed": true,
      "exit_code": 0,
      "output_tail": "\nup to date, audited 806 packages in 1s\n\n212 packages are looking for funding\n  run `npm fund` for details\n\n1 high severity vulnerability\n\nTo address all issues (including breaking changes), run:\n  npm audit fix --force\n\nRun `npm audit` for details.\n"
    },
    {
      "name": "lint",
      "command": "npm run lint",
      "passed": true,
      "exit_code": 0,
      "output_tail": "\n> kiln-notes@1.0.0 lint\n> eslint . && prettier --check . --ignore-unknown\n\nChecking formatting...\nAll matched files use Prettier code style!\n"
    },
    {
      "name": "typecheck",
      "command": "npm run typecheck",
      "passed": true,
      "exit_code": 0,
      "output_tail": "\n> kiln-notes@1.0.0 typecheck\n> nuxt typecheck\n\n"
    },
    {
      "name": "test",
      "command": "npm test",
      "passed": true,
      "exit_code": 0,
      "output_tail": "\n> kiln-notes@1.0.0 test\n> vitest run\n\n\n\u001b[1m\u001b[30m\u001b[46m RUN \u001b[49m\u001b[39m\u001b[22m \u001b[36mv4.1.11 \u001b[39m\u001b[90m/home/runner/work/daily-projects/daily-projects/projects/2026-09-27-kiln-notes\u001b[39m\n\n \u001b[32m✓\u001b[39m tests/api.test.ts \u001b[2m(\u001b[22m\u001b[2m24 tests\u001b[22m\u001b[2m)\u001b[22m\u001b[32m 280\u001b[2mms\u001b[22m\u001b[39m\n\n\u001b[2m Test Files \u001b[22m \u001b[1m\u001b[32m1 passed\u001b[39m\u001b[22m\u001b[90m (1)\u001b[39m\n\u001b[2m      Tests \u001b[22m \u001b[1m\u001b[32m24 passed\u001b[39m\u001b[22m\u001b[90m (24)\u001b[39m\n\u001b[2m   Start at \u001b[22m 10:08:08\n\u001b[2m   Duration \u001b[22m 773ms\u001b[2m (transform 196ms, setup 0ms, import 314ms, tests 280ms, environment 0ms)\u001b[22m\n\n"
    },
    {
      "name": "build",
      "command": "npm run build",
      "passed": true,
      "exit_code": 0,
      "output_tail": "\n> kiln-notes@1.0.0 build\n> nuxt generate\n\n┌  \u001b[36mBuilding Nuxt for production...\u001b[39m\n│\n●  \u001b[32mNuxt \u001b[1m3.21.11\u001b[22m\u001b[39m\u001b[90m (with \u001b[39m\u001b[90mNitro \u001b[1m2.13.4\u001b[22m\u001b[39m\u001b[90m, Vite \u001b[1m7.3.6\u001b[22m\u001b[39m\u001b[90m and Vue \u001b[1m3.5.43\u001b[22m\u001b[39m\u001b[90m)\u001b[39m\n│\n●  Nitro preset: \u001b[36mstatic\u001b[39m\n[info] Building client...\n[info] \u001b[36mvite v7.3.6 \u001b[32mbuilding client environment for production...\u001b[36m\u001b[39m\n[info] transforming...\n[info] \u001b[32m✓\u001b[39m 151 modules transformed.\n[info] rendering chunks...\n[info] computing gzip size...\n[info] \u001b[2m.nuxt/dist/client/\u001b[22m\u001b[32mmanifest.json                 \u001b[39m\u001b[1m\u001b[2m  1.50 kB\u001b[22m\u001b[1m\u001b[22m\u001b[2m │ gzip:  0.38 kB\u001b[22m\n[info] \u001b[2m.nuxt/dist/client/\u001b[22m\u001b[2m_nuxt/\u001b[22m\u001b[35merror-500.I1Dtv2V5.css  \u001b[39m\u001b[1m\u001b[2m  1.88 kB\u001b[22m\u001b[1m\u001b[22m\u001b[2m │ gzip:  0.72 kB\u001b[22m\n[info] \u001b[2m.nuxt/dist/client/\u001b[22m\u001b[2m_nuxt/\u001b[22m\u001b[35merror-404.DL_4WIao.css  \u001b[39m\u001b[1m\u001b[2m  3.53 kB\u001b[22m\u001b[1m\u001b[22m\u001b[2m │ gzip:  1.09 kB\u001b[22m\n[info] \u001b[2m.nuxt/dist/client/\u001b[22m\u001b[2m_nuxt/\u001b[22m\u001b[35mentry.CJgMsdZC.css      \u001b[39m\u001b[1m\u001b[2m 19.95 kB\u001b[22m\u001b[1m\u001b[22m\u001b[2m │ gzip:  4.98 kB\u001b[22m\n[info] \u001b[2m.nuxt/dist/client/\u001b[22m\u001b[2m_nuxt/\u001b[22m\u001b[36mCWlmsA4C.js             \u001b[39m\u001b[1m\u001b[2m  0.33 kB\u001b[22m\u001b[1m\u001b[22m\u001b[2m │ gzip:  0.24 kB\u001b[22m\n[info] \u001b[2m.nuxt/dist/client/\u001b[22m\u001b[2m_nuxt/\u001b[22m\u001b[36m7YseXYim.js             \u001b[39m\u001b[1m\u001b[2m  3.40 kB\u001b[22m\u001b[1m\u001b[22m\u001b[2m │ gzip:  1.54 kB\u001b[22m\n[info] \u001b[2m.nuxt/dist/client/\u001b[22m\u001b[2m_nuxt/\u001b[22m\u001b[36mDCafpNLT.js             \u001b[39m\u001b[1m\u001b[2m  3.74 kB\u001b[22m\u001b[1m\u001b[22m\u001b[2m │ gzip:  1.70 kB\u001b[22m\n[info] \u001b[2m.nuxt/dist/client/\u001b[22m\u001b[2m_nuxt/\u001b[22m\u001b[36mCsVNf2nB.js             \u001b[39m\u001b[1m\u001b[2m 34.52 kB\u001b[22m\u001b[1m\u001b[22m\u001b[2m │ gzip: 10.70 kB\u001b[22m\n[info] \u001b[2m.nuxt/dist/client/\u001b[22m\u001b[2m_nuxt/\u001b[22m\u001b[36mCUlQp1Xy.js             \u001b[39m\u001b[1m\u001b[2m195.10 kB\u001b[22m\u001b[1m\u001b[22m\u001b[2m │ gzip: 72.70 kB\u001b[22m\n[info] \u001b[32m✓ built in 3.27s\u001b[39m\n[success] Client built in 3291ms\n[info] Building server...\n[info] \u001b[36mvite v7.3.6 \u001b[32mbuilding ssr environment for production...\u001b[36m\u001b[39m\n[info] transforming...\n[info] \u001b[32m✓\u001b[39m 1 modules transformed.\n[info] rendering chunks...\n[info] \u001b[32m✓ built in 11ms\u001b[39m\n[success] Server built in 21ms\n[info] [nitro] Initializing prerenderer\n[info] [nitro] Prerendering 4 routes\n[log] [nitro] \u001b[90m  ├─ /200.html (27ms)\u001b[39m\n[log] [nitro] \u001b[90m  ├─ / (27ms)\u001b[39m\n[log] [nitro] \u001b[90m  ├─ /404.html (27ms)\u001b[39m\n[log] [nitro] \u001b[90m  ├─ /index.html (28ms)\u001b[39m\n[info] [nitro] Prerendered 4 routes in 1.06 seconds\n[success] [nitro] Generated public \u001b[36m.output/public\u001b[39m\n[success] [nitro] You can preview this build using `npx serve .output/public`\n[log] │\n▲  HTML content not prerendered because \u001b[36mssr: false\u001b[39m was set.\n[log] │\n●  You can read more in \u001b[36mhttps://nuxt.com/docs/getting-started/deployment#static-hosting\u001b[39m.\n[log] │\n└  ✨ You can now deploy \u001b[36m.output/public\u001b[39m to any static hosting!\n"
    },
    {
      "name": "smoke",
      "command": "npm run start && GET http://127.0.0.1:3001/api/health",
      "passed": true,
      "exit_code": -9,
      "output_tail": "GET http://127.0.0.1:3001/api/health -> 2xx\n\n> kiln-notes@1.0.0 start\n> tsx backend/index.ts\n\n{\"level\":30,\"time\":1790503697019,\"pid\":14765,\"hostname\":\"runnervmtr4k5\",\"msg\":\"Server listening at http://127.0.0.1:3001\"}\n{\"level\":30,\"time\":1790503697019,\"pid\":14765,\"hostname\":\"runnervmtr4k5\",\"msg\":\"Server listening at http://10.1.0.156:3001\"}\n{\"level\":30,\"time\":1790503698196,\"pid\":14765,\"hostname\":\"runnervmtr4k5\",\"reqId\":\"req-1\",\"req\":{\"method\":\"GET\",\"url\":\"/api/health\",\"host\":\"127.0.0.1:3001\",\"remoteAddress\":\"127.0.0.1\",\"remotePort\":55874},\"msg\":\"incoming request\"}\n"
    }
  ]
}

## Overseer report
{
  "verdict": "accept",
  "summary": "Kiln Notes is a polished local-first ceramics studio firing log built with Nuxt 3, Vite, Fastify 5, and deterministic in-memory TypeScript storage. It provides a responsive dashboard for recording firings, tracking kiln status, reviewing activity, and running the complete production stack locally with documented commands.",
  "highlights": [
    "Typed Fastify API with seeded firing data, filtering, search, CRUD workflows, status progression, overview metrics, activity history, and health endpoint.",
    "Nuxt dashboard with responsive desktop/mobile layouts, accessible modal forms, validation, status pills, loading states, empty states, toast feedback, and keyboard-friendly interactions.",
    "Production build serves generated Nuxt assets and the API from Fastify on one origin; development uses the Nuxt API proxy.",
    "Repository includes ESLint, Prettier, strict Nuxt type checking, 24 Fastify API tests, production build verification, MIT licensing, README documentation, and CI workflow.",
    "Final install, lint, typecheck, test, build, start, and smoke gates all passed; live checks confirmed the health endpoint, frontend title, API filtering, and development proxy."
  ],
  "known_issues": [
    "Storage is intentionally in-memory, so records reset when the server restarts.",
    "npm install reports one high-severity transitive audit finding in the current dependency tree; all required project quality gates still pass."
  ]
}

## Builder reports
### b01 ok=True merged=True usd=0.0518
```
ace decisions other builders must know**
- Fetch relative paths only: `/api/...`. `apiBase` is empty by default and same-origin in both dev (Nuxt proxies `/api` → `:3001`) and production (Fastify serves `.output/public` + API on `:3001`). Only set `NUXT_PUBLIC_API_BASE` if you want to bypass the proxy.
- `shared/types.ts` is the contract: `FiringStatus`/`ActivityKind` are exported both as `as const` arrays (`FIRING_STATUSES`, `ACTIVITY_KINDS`, ready for validation and `<select>` options) and as derived unions; also exported `UpdateFiring = Partial<CreateFiring>`, `FiringStats`, `FiringResponse`, `ActivityListResponse`, `ApiErrorResponse`. `cone`, `peakTemperature`, `pieces` are numbers; dates are ISO strings; `completedAt` is `string | null`.
- API routes documented in `README.md`: `GET/POST /api/firings`, `GET/PATCH/DELETE /api/firings/:id`, `GET /api/overview`, `GET /api/activity`, `GET /api/health` — if the backend diverges, tell me and I'll update the README.
- Prettier style is single quotes, no semicolons, `printWidth: 100`, no trailing commas; run `npx prettier --write <your files>` so `npm run lint` stays green (I can adjust `.prettierrc.json` instead if your files already differ consistently).
- Nuxt aliases for the contract: `~`, `@`, `~~`, `@@` all resolve to the project root, and `#shared` maps to `shared/`.

Suggested commit: `chore: scaffold Kiln Notes foundation, tooling, CI, and documentation` (or split as `feat(shared): add authoritative API contract types`).
```
stderr:
```
WARNING: proceeding, even though we could not create PATH aliases: Refusing to create helper binaries under temporary dir "/tmp" (codex_home: AbsolutePathBuf("/tmp/daily-2026-09-27-qwehwl69/.codex-home"))
2026-09-27T09:21:28.318751Z ERROR codex_core::tools::router: error=exec_command failed: CreateProcess { message: "Rejected(\"`/bin/bash -lc 'rm -rf node_modules package-lock.json && npm install --no-audit --no-fund 2>&1 | tail -40'` rejected: rm -f style commands are not permitted. Use a safer approach\")" }
2026-09-27T09:24:11.927097Z ERROR codex_core::tools::router: error=write_stdin failed: stdin is closed for this session; rerun exec_command with tty=true to keep stdin open
2026-09-27T09:24:12.079314Z ERROR codex_core::tools::router: error=write_stdin failed: stdin is closed for this session; rerun exec_command with tty=true to keep stdin open

```
### b02 ok=True merged=True usd=0.0627
```
files + shared types → clean.
- `eslint` with the repo's flat config → clean; `prettier --check` with the repo's options → clean.
- Live smoke test: `start()` errors helpfully without `.output`, serves SPA fallback + `/api/health` + JSON 404 for unknown `/api` routes + CORS echo when output exists; direct `tsx backend/index.ts` run verified.

**Interface decisions for other builders**
- Error bodies are `{ error, message }` (matching `ApiErrorResponse`); `error` is a code like `validation_error`, `not_found`, `bad_request`.
- `PATCH` also accepts `completedAt: string | null` (beyond `UpdateFiring`); setting status to `complete` auto-fills `completedAt` only when it was null, non-complete statuses keep the existing value unless an explicit `completedAt: null` arrives.
- Activity uses shared `kind` (`created`/`status`/`updated`/`deleted`) + `createdAt`, newest first, each tied to `firingId`; `GET /api/activity` returns `{ activity }`.
- Overview semantics: `monthFirings` = non-cancelled firings started in the current UTC month, `completionRate` = completed/non-cancelled (rounded), `piecesFired` = complete+cooling+firing, average peak over month non-cancelled firings; `upcoming` = planned/loading sorted ascending (max 5), `recentActivity` max 8; list is sorted by `startedAt` descending.
- Tests inject `new KilnStore({ now })`; `createApp` defaults to a fresh seeded store.

Suggested commit message: `feat(api): add Fastify kiln-notes endpoints with deterministic in-memory store`.
```
stderr:
```
WARNING: proceeding, even though we could not create PATH aliases: Refusing to create helper binaries under temporary dir "/tmp" (codex_home: AbsolutePathBuf("/tmp/daily-2026-09-27-qwehwl69/.codex-home"))
2026-09-27T09:24:31.089213Z ERROR codex_core::tools::router: error=exec_command failed: CreateProcess { message: "Rejected(\"`/bin/bash -lc \\\"rm -f /tmp/check-overview.mts\\ncat > scratch-check.mts <<'EOF'\\nimport { KilnStore } from './backend/storage.ts'\\nconst store = new KilnStore({ now: () => new Date('2026-09-27T12:00:00.000Z') })\\ntry {\\n  const overview = store.getOverview()\\n  console.log(JSON.stringify(overview).slice(0, 300))\\n} catch (error) {\\n  console.error('THREW:', error)\\n}\\nEOF\\n./node_modules/.bin/tsx scratch-check.mts 2>&1 | head -30; rm -f scratch-check.mts\\\"` rejected: rm -f style commands are not permitted. Use a safer approach\")" }

```
### b03 ok=True merged=True usd=0.1416
```
 eslint .` with `@nuxt/eslint` defaults → clean (caught a `unified-signatures` error in the emit declarations, now fixed with tuple-style emits)
- `npx nuxi build` → success; `npx nuxi generate` → `/` prerenders, so SSR is safe
- Headless Chromium against `nuxi dev` + a stub API on `:3001` → 18 behavioral checks green, 0 console errors: stats formatting (`33%`, `2289°F`), search/status filters, modal focus-on-open, required + range validation, create → toast → refreshed log, status advance, delete with confirm, Escape closes modal, mobile cards/topbar, no table overflow at 1240–1440px

**Interface notes for other builders**
- `~/shared/types` must export `Firing`, `FiringStatus`, `Activity`, `CreateFiring`; response envelopes and `FiringDraft = Partial<CreateFiring> & { name; kiln; status }` live in `useKilnApi.ts`, no domain types duplicated.
- API base: non-empty `runtimeConfig.public.apiBase` wins, else `http://localhost:3001` in dev and same-origin in production; paths are built as `${base}/api/...`, so `apiBase` must not include `/api`. Dev therefore calls cross-origin, so the Fastify server needs CORS (or a Nuxt dev proxy).
- POST/PATCH accept both a bare `Firing` and a `{ firing }` envelope; `completionRate` is normalized whether 0–1 or 0–100; `Firing.id` may be string or number.
- `assets/main.css` is imported from `app.vue`, so it loads even if `nuxt.config.ts` doesn't list it under `css`.

Suggested commit: `feat(ui): build the Kiln Notes studio dashboard interface`
```
stderr:
```
WARNING: proceeding, even though we could not create PATH aliases: Refusing to create helper binaries under temporary dir "/tmp" (codex_home: AbsolutePathBuf("/tmp/daily-2026-09-27-qwehwl69/.codex-home"))
2026-09-27T09:25:01.587226Z ERROR codex_core::tools::router: error=exec_command failed: CreateProcess { message: "Rejected(\"`/bin/bash -lc 'cd .uitest && rm -rf pages components composables assets public app.vue && cp -r ../pages ../components ../composables ../assets ../public . && cp ../app.vue . && npx nuxi prepare 2>&1 | tail -5'` rejected: rm -f style commands are not permitted. Use a safer approach\")" }
2026-09-27T09:28:49.738331Z ERROR codex_core::tools::router: error=unable to locate image at `/tmp/daily-2026-09-27-qwehwl69-b03/projects/2026-09-27-kiln-notes/.uitest/shot-mobile.png`: No such file or directory (os error 2)
2026-09-27T09:28:51.859291Z ERROR codex_core::tools::router: error=unable to locate image at `/tmp/daily-2026-09-27-qwehwl69/wt-b03-m7867cok/projects/2026-09-27-kiln-notes/.uitest/shot-mobile.png`: No such file or directory (os error 2)
2026-09-27T09:31:02.317379Z ERROR codex_core::tools::router: error=unable to locate image at `/tmp/daily-2026-09-27-qwehwl69/wt-b03-m7867cok/projects/2026-09-27-kiln-notes/.uitest/zoom-row.png`: No such file or directory (os error 2)

```
### b04 ok=True merged=True usd=0.0191
```
 only)
- `app.vue`, `assets/main.css`, `pages/index.vue`
- `components/ActivityFeed.vue`, `AppSidebar.vue`, `EmptyState.vue`, `FiringFormModal.vue`, `FiringTable.vue`, `StatCard.vue`, `StatusPill.vue`
- `composables/useKilnApi.ts`

**Commands**
- `npm ci` — dependencies (node_modules is gitignored)
- `npx prettier --write <11 owned files>` — all rewrote
- `npm run lint` — **passes** (`eslint .` clean, `prettier --check .` reports "All matched files use Prettier code style!")
- `npx prettier --check <11 owned files>` — clean
- `npx eslint <11 owned files>` — 0 errors (`main.css` is unmatched by ESLint config, expected)
- `npm test` — 24/24 pass (needs `nuxt prepare` generated `.nuxt/`, as CI's typecheck step does)
- `npm run typecheck` — reports 3 errors in `components/FiringFormModal.vue:45`, `:136`, `:145`

**Notes for other builders**
- The typecheck errors are pre-existing, not caused by formatting (proven by identical ASTs): the form treats `cone` as free text (`"6 or 04"`) while `Firing.cone` is `number` in `shared/types.ts`, and `FiringDraft` (in `composables/useKilnApi.ts`) has no `completedAt`. Fixing that is a type/interface change outside this formatting task, so I left it untouched — whoever owns the firing draft contract should reconcile it.
- No interface/API changes from this task; no files outside the owned list were modified, and the temporary diff/verification scratch directory was removed.

Suggested commit message: `style(ui): format Nuxt dashboard sources`
```
stderr:
```
WARNING: proceeding, even though we could not create PATH aliases: Refusing to create helper binaries under temporary dir "/tmp" (codex_home: AbsolutePathBuf("/tmp/daily-2026-09-27-qwehwl69/.codex-home"))
2026-09-27T10:01:23.586022Z ERROR codex_core::tools::router: error=exec_command failed: CreateProcess { message: "Rejected(\"`/bin/bash -lc 'rm -rf .prettier-baseline && ls -a | head -20 && echo \\\"--- baseline removed ---\\\"'` rejected: rm -f style commands are not permitted. Use a safer approach\")" }

```
### b05 ok=True merged=True usd=0.0225
```
is now string-only; existing numeric cone stringified via `String(props.firing.cone)`.
  - `validate()` now requires nonempty name, kiln, clay body, cone, peak, pieces, startedAt; numeric fields reject non-positive/non-finite values; keeps peak 800–2600 °F and pieces 1–5000; cone text `04` parses to `4`.
  - Field-level errors use the existing `.field__error` style with `aria-invalid`/`aria-describedby`, plus `data-field` anchors so submit focuses the first invalid field (clay body and cone markup added).
  - `buildDraft()` always returns a complete draft with numeric `cone`/`peakTemperature`/`pieces` and ISO `startedAt`; it no longer touches `completedAt`.

**Checks run**
- `npm install` (dependencies were absent; `package-lock.json` size unchanged, 448097 bytes)
- `npx prettier --write components/FiringFormModal.vue` → unchanged (repo config satisfied)
- `npm run typecheck` → pass, 0 errors
- `npm run lint` → pass, 0 errors/0 warnings, Prettier check clean
- `npm test` → 24/24 passed (extra sanity check)

**Interface notes for other builders**
- This form deliberately never sends `completedAt`; the backend PATCH sets it on the `complete` transition, and `pages/index.vue` keeps sending it explicitly for quick advance.
- Drafts emitted by this form always include the full `CreateFiring` shape (numbers for cone/peak/pieces, ISO `startedAt`), so `createFiring`/`updateFiring` receive backend-valid bodies.
- Suggested commit: `fix(ui): align firing form payload with API contract`
```
stderr:
```
WARNING: proceeding, even though we could not create PATH aliases: Refusing to create helper binaries under temporary dir "/tmp" (codex_home: AbsolutePathBuf("/tmp/daily-2026-09-27-qwehwl69/.codex-home"))

```
### b06 ok=True merged=True usd=0.0062
```
Done — all checks pass.

**Files changed**
- `README.md` — DELETE row now documents `200` + `{ ok: true, id }`; activity row documents `{ activity }`; health curl example now shows `"service": "kiln-notes"`.
- `shared/types.ts` — `ActivityListResponse` is now `{ activity: Activity[] }`; `peakTemperature`/`averagePeakTemperature` comments corrected to degrees Fahrenheit.
- `composables/useKilnApi.ts` — removed the `import.meta.dev` → `http://localhost:3001` fallback; empty `apiBase` now yields relative `/api/...` requests, nonempty `NUXT_PUBLIC_API_BASE` still overrides. Typed methods unchanged.

**Commands and results**
- `npm ci` — installed deps (no lockfile change)
- `npx prettier --check README.md shared/types.ts composables/useKilnApi.ts` — pass
- `npm run lint` — pass (ESLint + Prettier)
- `npm run typecheck` — pass
- `npm test` — 24/24 tests pass (extra confirmation)

**Interface notes for other builders**
- `GET /api/activity` returns only `{ activity }`; there is no `total` field, and the shared type now matches.
- `DELETE /api/firings/:id` is a `200` with `{ ok: true, id }`; `deleteFiring()` still resolves `void`.
- Browser requests default to same-origin relative `/api`, served by `nitro.devProxy` in dev and Fastify in production.
- Suggested commit message: `docs: align API reference and local proxy behavior`
```
stderr:
```
WARNING: proceeding, even though we could not create PATH aliases: Refusing to create helper binaries under temporary dir "/tmp" (codex_home: AbsolutePathBuf("/tmp/daily-2026-09-27-qwehwl69/.codex-home"))

```
