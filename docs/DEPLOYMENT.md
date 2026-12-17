# Deployment and accounts

Everything below needs the owner's accounts; nothing here can be done from the code alone.
Vendor facts marked **(verify)** could not be checked against the vendor's site while building
(neon.com was unreachable from the build machine) — confirm them in the console.

## 1. GitHub (code, CI, releases)

1. Create a **public** repository `azizpos` (DECISIONS D1). Do not add a README or licence there.
2. On this computer: `git remote add origin git@github.com:<you>/azizpos.git && git push -u origin main`.
3. Settings → Actions → General: allow GitHub Actions; workflow permissions "Read and write"
   (the release workflow publishes a draft release with the built-in `GITHUB_TOKEN`).
4. Settings → Branches: protect `main`, require the "CI" checks.
5. Commits made here use the git identity configured on this Mac. In a public repo the commit
   e-mail is visible; to hide it, use your GitHub `…@users.noreply.github.com` address
   (`git config user.email …`) before pushing, and rewrite existing commits if you care.

No GitHub secrets are needed: CI uses a Postgres service container, releases use `GITHUB_TOKEN`.

## 2. Neon (cloud Postgres), created from Vercel

The database is created from the Vercel project, so Vercel holds the connection strings and
nothing has to be copied by hand:

1. Vercel → project **`sync`** → **Storage** → Create Database → **Neon** (Marketplace). Region
   **AWS Europe Central 1 (Frankfurt)**, next to the functions (`fra1`). Postgres 16 or newer.
2. Connect it to the **Production** and **Development** environments only, **not Preview**, with no
   variable prefix. It then provides `DATABASE_URL` (pooled, host contains `-pooler`) and
   `DATABASE_URL_UNPOOLED` (direct), the names this code expects.
   Previews have no database on purpose: they are built from unmerged pull requests, and the build
   runs migrations. `scripts/migrate.mjs` also refuses to migrate when `VERCEL_ENV=preview`
   (DECISIONS T73), so a misconfigured variable cannot change production from a pull request.
3. In the Neon console add a branch **`development`** for tests (sync simulation, HTTP end to end).
   Never point the sync simulation at production: it drops and rebuilds the schema.
4. Point-in-time restore window on your plan **(verify)**: the free plan's window is short; a paid
   plan gives days. Record the value here once checked: `PITR window: ____`.

## 3. Vercel (sync API + dashboard)

1. The project imports the GitHub repository with **root directory `apps/cloud`**, framework
   Next.js. `apps/cloud/vercel.json` sets the region (`fra1`), the install command and a build
   command that runs migrations on the direct string before `next build`.
2. Settings → General → **Node.js version 24.x** (the repository's `engines`).
3. **Address for tills and the owner: `https://azizpos-sync.vercel.app`** (Settings → Domains).
   The till has it built in (`apps/desktop/src/shared/cloud.ts`) and fills it in when enrolling.
   Do not use the team URL `sync-<team>.vercel.app` or a deployment's own URL: Vercel's Deployment
   Protection (Standard) puts them behind a Vercel login, which a till cannot pass. Previews stay
   protected too; only the project's production domains are public.
4. Environment variables:

| Variable | Environments | Value |
|---|---|---|
| `DATABASE_URL` | Production, Development | Neon **pooled** string (set by the Neon integration) |
| `DATABASE_URL_UNPOOLED` | Production, Development | Neon **direct** string (migrations, owner script) |
| `BETTER_AUTH_SECRET` | Production | `openssl rand -base64 32`; paste it, never commit it |
| `BETTER_AUTH_URL` | Production | `https://azizpos-sync.vercel.app` (the dashboard only accepts logins from this address) |
| `TEST_DATABASE_URL` | your shell only | Postgres for the sync simulation (local, or the Neon `development` branch) |

5. Redeploy production after adding the database. The build log must show
   `applied 0000_init.sql` and the later files; then `https://azizpos-sync.vercel.app/api/health`
   returns `{"ok":true,…,"region":"fra1"}`. "No database URL: skipping migrations" means the
   database is not connected to Production. The health page only says "Database unavailable" on
   failure; the real error is in the function logs.
6. Plan: the Hobby plan is meant for personal, non-commercial use. Move to **Pro** before the shop
   relies on sync or the dashboard (pilot checklist).
7. Create the dashboard owner on your computer. The script asks for the **direct** connection
   string (Vercel → Storage → the Neon database → `.env.local` tab → show secret →
   `DATABASE_URL_UNPOOLED`) and the password, both hidden, so neither lands in shell history:
   ```
   pnpm --filter @azizpos/cloud create-owner you@example.com "Your name"
   ```
   Run it again with the same e-mail to reset the password.
8. Test from the shop: open `https://azizpos-sync.vercel.app/api/health` on the shop's own
   connection. `{"ok":true,…}` means the till will be able to sync from there.

## 4. Tills

1. Download the installer from the GitHub Release (or the CI artifact) and run it.
2. First till: **New shop** (works offline). Later: Settings → Sync → the server address is
   filled in; enter an enrolment code from the dashboard's Devices page (valid 24 h, once).
3. More tills: **Join an existing shop** on the setup screen with a new enrolment code; the till
   downloads the shop and is ready to log in with the same users. The cloud refuses this until the
   first till has synced (an empty cloud has no users to log in with; DECISIONS T71).
4. Settings → Backup: choose a folder on a **second disk or a USB stick**.

## 5. Code signing (open decision)

Unsigned installers show Windows SmartScreen's "Windows protected your PC" warning (users click
"More info → Run anyway"), and some antivirus products are more suspicious of unsigned apps. Options:

* **Stay unsigned** — free; acceptable for a single shop where you install it yourself.
* **Azure Trusted Signing** — Microsoft's signing service, a low monthly fee **(verify price and
  eligibility for your country/business)**; integrates with electron-builder.
* **OV/EV certificate** from a certificate authority — typically a few hundred USD per year; EV
  gains SmartScreen reputation immediately, OV builds it over time. Requires identity verification
  that may be hard to complete from Syria.

Recommendation: stay unsigned for the pilot; revisit if more shops will install it.
