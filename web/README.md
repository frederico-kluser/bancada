# Bancada web UI

The browser interface of Bancada, the local benchmark lab for tiny LLMs and decision
models. It is a static single-page app: `bancada serve` (FastAPI, port 7531) serves the
built files from `web/dist` and the JSON/SSE API under `/api`.

Stack: Vite, React 19, TypeScript (strict), React Router 7, TanStack Query 5,
lucide-react, motion. Charts are hand-written SVG. The Inter font is bundled, so the
app makes no request outside its own origin.

## Develop

Requires Node.js 20.19 or newer.

```bash
npm install
npm run dev          # http://localhost:5173, proxies /api to http://127.0.0.1:7531
```

Start the server first with `bancada serve`. To use another address, set `BANCADA_URL`
(for example `BANCADA_URL=http://127.0.0.1:7600 npm run dev`).

**Demo mode** needs no server: open `http://localhost:5173/?mock=1` (the choice is kept
for the browser tab; `?mock=0` turns it off) or run with `VITE_MOCK=1`. It serves
realistic fixtures from `src/api/mock/` and simulates a running benchmark, live GPU
telemetry, downloads and engine start-up over a fake event stream.

## Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | Dev server with hot reload and the `/api` proxy (SSE included) |
| `npm run build` | Production build into `dist/` (no source maps) |
| `npm run preview` | Serves `dist/` on port 4173 |
| `npm run lint` | ESLint, zero warnings allowed |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Vitest: formatters, i18n completeness, live-event reducer, run estimates, chart scales |
| `npm run check` | All of the above, in order |

## How it is organised

```
src/
  api/          types.ts (the server contract), client.ts (fetch), events.ts (SSE),
                liveState.ts (event reducer), queries.ts (TanStack Query), mock/
  app/          shell, live store, toasts, the bridge from live events to the query cache
  components/   ui/ (buttons, fields, tabs, dialogs), charts/ (SVG), domain/ (tables, cards)
  pages/        Overview, Models, Run (wizard), RunDetail, Results, Settings, NotFound
  lib/          formatting, estimates, presets, leaderboard and Pareto helpers
  i18n/         en.ts and pt-BR.ts dictionaries, typed
  styles/       tokens (light and dark), base, layout, components, charts, pages
```

- **Data.** REST reads go through TanStack Query. One `EventSource` on `/api/events`
  (reconnects with backoff from 1 s to 15 s) feeds a small store read with
  `useSyncExternalStore`. Live events update the open screens and the query cache;
  after a reconnect every query is refetched.
- **Security.** Every mutating request sends `Content-Type: application/json`, which the
  server requires. The build has no inline scripts, no `eval` and no remote URLs. It
  works under `style-src 'self'` (styles are set through the CSSOM).
- **Languages.** English and Brazilian Portuguese, detected from the browser and
  changeable in Settings. A test fails if the dictionaries differ in keys or
  placeholders. To add a language, copy `en.ts`, then extend `Locale` in `lib/format.ts` and the
  `dictionaries` map and `detectLocale` in `i18n/core.ts`.
- **Accessibility.** 44 px hit targets and visible focus. Every chart can be used with
  the keyboard and has a data-table twin. Status is shown with an icon and a label.
  Reduced motion is respected, light and dark are both checked for AA contrast, and
  focus moves to the page title after navigation.

## UX evaluation

`UX_EVALUATION.json` holds the uxui-evaluator report. A first pass over the running app
scored 20 and found the following, all of them fixed:

- **1 critical:** with the server down, the Overview blamed a missing GPU.
- **5 warnings:**
  - The leaderboard overflowed.
  - The scatter axis claimed a log scale while drawing a linear one.
  - Live run charts showed only the last seconds.
  - Duration and title labels were inconsistent.
  - The switch had a 2.2:1 on-state contrast.
- **Smaller issues.**

The score after the fixes is 88 (excellent). Four suggestions remain.
