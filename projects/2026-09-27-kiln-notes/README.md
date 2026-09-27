# Kiln Notes

Kiln Notes is a local-first ceramics studio firing log. It helps a studio plan firings, track
kiln outcomes, and keep a calm record of every batch — with no accounts, no cloud, and no API
keys.

The project pairs a Nuxt 3 dashboard with a Fastify 5 API that stores everything in memory, so
you can clone it, run two commands, and immediately see a working studio log.

## Features

- **Studio overview** — firings this month, completion rate, pieces fired, and average peak
  temperature, plus the firings that are still upcoming.
- **Firing log** — create, edit, and delete firings with kiln, pyrometric cone, peak temperature,
  piece count, clay body, glaze list, start date, and free-form notes.
- **Status workflow** — move a firing through `planned`, `loading`, `firing`, `cooling`, and
  `complete`, or mark it `cancelled`.
- **Activity feed** — a chronological trail of `created`, `status`, `updated`, and `deleted`
  events for the studio.
- **Local-first storage** — the API keeps state in memory on your machine. Nothing is uploaded
  anywhere.

## Architecture

| Layer    | Technology                            | Notes                                                     |
| -------- | ------------------------------------- | --------------------------------------------------------- |
| Frontend | Nuxt 3 + Vite, Vue 3, TypeScript      | Single-page app (`ssr: false`), generated as static files |
| Backend  | Fastify 5, TypeScript, run with `tsx` | Lives in `backend/`, listens on port `3001`               |
| Storage  | Deterministic in-memory store         | Seeded on boot, resets on restart                         |
| Contract | `shared/types.ts`                     | Authoritative request/response types used by both sides   |

How the pieces fit together:

- **Development** — `nuxt dev` serves the UI on <http://localhost:3000> and proxies `/api/**` to
  the Fastify API on port `3001` (see `nitro.devProxy` in `nuxt.config.ts`).
- **Production** — `nuxt generate` writes static assets to `.output/public`, and
  `tsx backend/index.ts` starts Fastify on port `3001`, serving both the API under `/api` and the
  generated UI from the same origin.
- **Client-fetched data** — the UI loads data in the browser after mount. Static generation never
  needs a running API, and prerendering is limited to the shell route with link crawling disabled.
- **API base** — components read `useRuntimeConfig().public.apiBase`, which comes from the
  `NUXT_PUBLIC_API_BASE` environment variable and defaults to an empty string (same-origin
  requests).

## Deterministic in-memory limitation

There is no database, and that is deliberate: the store is deterministic and seeded with the same
sample firings on every boot, which keeps demos, screenshots, and tests reproducible.

The trade-offs are worth stating plainly:

- **Restarting the server resets all data.** Anything you create is gone once the process stops.
- **There is a single shared store.** Every browser session sees the same records, and the state
  lives only in the server process.
- **Not for real studio archives.** Treat Kiln Notes as a well-built reference app or a starting
  point; add a persistent store before relying on it for production data.

## Prerequisites

- **Node.js 20.19 or newer** (or 22.12+). Node 20 LTS is what CI uses.
- **npm 10 or newer**, which ships with Node 20.
- No database, container, or third-party account is required.

## Quick start

```bash
npm install
npm run dev
```

Then open <http://localhost:3000> in your browser. The command starts the Nuxt dev server on port
`3000` and the Fastify API on port `3001` together, and stops both when you press `Ctrl+C`.

## Production

```bash
npm run build
npm start
```

`npm run build` generates the static frontend into `.output/public`. `npm start` boots the Fastify
server on port `3001`, which serves the API and the generated frontend together — open
<http://localhost:3001> to use the app.

## Quality commands

| Command             | What it does                                                        |
| ------------------- | ------------------------------------------------------------------- |
| `npm run lint`      | ESLint 9 (flat config) over the repository, then `prettier --check` |
| `npm run typecheck` | `nuxt typecheck` — strict TypeScript and Vue SFC checks             |
| `npm test`          | `vitest run` — the test suite                                       |
| `npm run build`     | `nuxt generate` — static production build of the UI                 |

`.github/workflows/ci.yml` runs all of them on every push and pull request with Node 20, then
boots the API and curls `GET /api/health` to confirm the server really starts.

## API reference

All routes are served by Fastify under `/api` on port `3001`. The shared contract in
`shared/types.ts` is authoritative for every field and response shape.

| Method   | Route              | Returns                                                              |
| -------- | ------------------ | -------------------------------------------------------------------- |
| `GET`    | `/api/health`      | `HealthResponse` — `{ status, service }`, used as the liveness probe |
| `GET`    | `/api/firings`     | `FiringListResponse` — `{ firings, total }`                          |
| `POST`   | `/api/firings`     | The created `Firing`, from a `CreateFiring` body                     |
| `GET`    | `/api/firings/:id` | A single `Firing`                                                    |
| `PATCH`  | `/api/firings/:id` | The updated `Firing`                                                 |
| `DELETE` | `/api/firings/:id` | `204 No Content` once the firing is removed                          |
| `GET`    | `/api/overview`    | `Overview` — `{ stats, upcoming, recentActivity }`                   |
| `GET`    | `/api/activity`    | `ActivityListResponse` — `{ activity, total }`                       |

Example:

```bash
curl http://localhost:3001/api/health
# { "status": "ok", "service": "kiln-notes-api" }
```

CORS is enabled for local development, so the UI can also call the API directly if you point
`NUXT_PUBLIC_API_BASE` at `http://localhost:3001`.

## Configuration

| Variable               | Default | Purpose                                                 |
| ---------------------- | ------- | ------------------------------------------------------- |
| `NUXT_PUBLIC_API_BASE` | empty   | Prefix for API requests; empty means same-origin `/api` |
| `PORT`                 | `3001`  | Port the Fastify API listens on                         |

Copy nothing, sign up for nothing: **Kiln Notes requires no external services and no API keys**,
and it makes no outbound network calls at runtime.

## Project structure

```text
kiln-notes/
├── app.vue               # Nuxt entry component
├── pages/                # Dashboard, firing log, and detail routes
├── components/           # Reusable UI pieces
├── composables/          # API client and shared state
├── assets/main.css       # Design tokens and global styles
├── public/               # Static assets served as-is
├── backend/              # Fastify API, routes, in-memory store
├── shared/types.ts       # Authoritative API contract
├── tests/                # Vitest suites
└── nuxt.config.ts        # SPA, prerender, and dev-proxy configuration
```

## Design and accessibility notes

The interface is designed around the way a studio actually works: warm, low-contrast surfaces
that stay readable in a dim kiln room, one clear primary action per screen, and status colours
that are always paired with text labels so colour is never the only signal.

Accessibility is part of the definition of done: semantic landmarks and heading order, labelled
form fields, visible focus rings, keyboard-operable dialogs and menus, polite live-region
announcements for status changes, and text/background pairings that meet WCAG AA contrast. The
dashboard also respects `prefers-reduced-motion` for transitions and animated status changes.

## License

[MIT](./LICENSE) © 2026 Kiln Notes
