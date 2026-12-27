# Allotly

A weekly calorie budget. The budget is set for the week, not the day: log food
and workouts, and today's target rebalances from whatever is left.

## What it does

- **Weekly budget** from the Mifflin-St Jeor formula, your goal and activity level.
- **Entries, not totals.** Each thing you log is its own dated entry, so you can
  remove one item, see what a day was made of, and the week starts over by itself
  on Monday. Earlier weeks are kept.
- **Type to log.** "lunch 600", "ran 2 miles", or with Grok connected, "chicken burrito and a coke".
- **Log with Grok.** Tell your Grok bot what you ate and it logs it here. See [docs/GROK.md](docs/GROK.md).
- **Plan a big day**, **move calories between upcoming days**, and **weigh-ins**.
- **Sync** across devices behind a passcode. The app and a bot can write at the same time without losing either change.

A past day with nothing logged counts as an average day, not as a day of eating
nothing, so skipping the log never inflates the rest of the week.

## Run it locally

```bash
npm install
npm run dev:api   # the /api functions, on :3001, passcode "dev"
npm run dev       # the app, on :5173
npm test          # unit and API tests
npm run build     # typecheck + production build
```

Local data is kept in `.allotly-dev.json`.

## Deploy (Vercel)

Connect a Vercel Blob store (private) to the project and set `ALLOTLY_PASSCODE`.
Optional settings are in [.env.example](.env.example).

## How it's put together

| Path | What's there |
| --- | --- |
| `shared/` | The data model, every allowed change ("ops"), the week math, dates, and the no-AI text reader. Used by both the app and the API. |
| `api/state.ts` | The app's endpoint: read the state, or apply ops to it. |
| `api/log.ts`, `api/summary.ts`, `api/mcp.ts` | Bot endpoints (plain HTTP and MCP). |
| `api/parse.ts` | Turns typed text into items, with Grok when a key is set. |
| `api/_lib/store.ts` | One private JSON file in Vercel Blob, written only if it hasn't changed since it was read, with a daily backup. |
| `src/` | The React app: sidebar and dashboard on desktop, tabs on mobile. |
| `tests/` | Model, migration, auth, concurrency, bot and MCP tests. |

Data saved by the earlier version (one total per weekday) is converted on first
load. Its weekday totals had no dates, so they land in the current week and the
app asks once whether to keep or remove them.
