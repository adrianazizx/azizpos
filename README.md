# AzizPOS

Offline-first point of sale and accounting for a retail shop in Syria: sells in US dollars and Syrian
pounds at hand-set exchange rates, keeps double-entry books in USD, and syncs to the cloud when the
internet is available. Arabic (right-to-left) first, English second.

| Part | What it is |
|---|---|
| `apps/desktop` | Windows app (Electron + React + SQLite). Works fully offline. |
| `apps/cloud` | Sync API and owner dashboard (Next.js on Vercel, Postgres on Neon). |
| `packages/core` | Money, rates, pricing, costing, posting rules. Pure and fully tested. |
| `packages/db`, `schema`, `sync` | Table definitions, Zod validators, sync reducer/engine/server. |

Start with [docs/STATUS.md](docs/STATUS.md), [docs/CURRENCY_RULES.md](docs/CURRENCY_RULES.md) and
[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). The Arabic user manual is [docs/MANUAL_AR.md](docs/MANUAL_AR.md).

```
pnpm install
pnpm check
pnpm --filter @azizpos/desktop dev
```
