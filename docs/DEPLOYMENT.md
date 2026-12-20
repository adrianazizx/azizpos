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

## 2. Neon (cloud Postgres), in the owner's Neon account

The database is a project in the owner's own Neon account (billing with Neon), linked to Vercel
with **Neon's own integration** ("Neon-Managed": Vercel Marketplace → Neon → Install → *Link
Existing Neon Account*). Do not use Vercel's Storage tab / "Create New Neon Account": that is the
Vercel-managed integration, a separate database billed through Vercel, and the two cannot both be
connected to one Vercel project. Set up 2026-12-17:

1. Neon project **`azizpos`** (`purple-poetry-03298861`), region **AWS Europe Central 1
   (Frankfurt)**, next to the functions (`fra1`); Postgres 18; database `neondb`, role
   `neondb_owner`. Only the Postgres service is on (no Neon Auth: the dashboard has its own).
2. Neon → project → Integrations → Vercel → *Install from Vercel Marketplace* → Install → *Link
   Existing Neon Account* → team "Adrian Aziz's projects", **specific project `sync`** only → then
   in Neon's dialog: project `azizpos`, production branch `production`, database `neondb`, role
   `neondb_owner`, **Create a branch for the development environment** on, **Automatically delete
   obsolete Neon branches** on.
3. What Vercel then gets: `DATABASE_URL` (pooled, `-pooler` host) and `DATABASE_URL_UNPOOLED`
   (direct) for **Production** (branch `production`) and **Development** (branch `vercel-dev`).
   Each **preview** deployment gets its own throwaway branch `preview/<git-branch>`, copied from
   `production` and deleted with the Git branch. Preview builds never run migrations
   (`scripts/migrate.mjs` exits on `VERCEL_ENV=preview`, DECISIONS T73), so a preview's copy keeps
   production's schema; nothing a pull request does reaches production.
4. Vercel marks the two Production variables "Needs Attention" (they look like secrets but are
   readable to project members). Neon manages and rotates them; leave them as they are.
5. Tests against Neon use the `vercel-dev` branch, never `production`: the sync simulation drops
   and rebuilds the schema it is pointed at.
6. History window (instant restore): **1 day** on the Free plan (Settings → Postgres → History
   window). A paid Neon plan allows up to 7 days; move up before the shop relies on it.

## 3. Vercel (sync API + dashboard)

1. The project imports the GitHub repository with **root directory `apps/cloud`**, framework
   Next.js. `apps/cloud/vercel.json` sets the region (`fra1`), the install command and a build
   command that runs migrations on the direct string before `next build`.
2. Settings → General → **Node.js version 24.x** (the repository's `engines`).
3. **Address for tills and the owner: `https://azizpos.vercel.app`** (Settings → Domains).
   The till has it built in (`apps/desktop/src/shared/cloud.ts`) and fills it in when enrolling.
   Do not use the team URL `sync-<team>.vercel.app` or a deployment's own URL: Vercel's Deployment
   Protection (Standard) puts them behind a Vercel login, which a till cannot pass. Previews stay
   protected too; only the project's production domains are public.
4. Environment variables:

| Variable | Environments | Value |
|---|---|---|
| `DATABASE_URL` | Production, Development (+ per preview) | Neon **pooled** string (set by Neon's integration) |
| `DATABASE_URL_UNPOOLED` | Production, Development (+ per preview) | Neon **direct** string (migrations, owner script) |
| `BETTER_AUTH_SECRET` | Production | `openssl rand -base64 32`; paste it, never commit it |
| `BETTER_AUTH_URL` | Production | `https://azizpos.vercel.app` (the dashboard only accepts logins from this address) |
| `TEST_DATABASE_URL` | your shell only | Postgres for the sync simulation (local, or Neon's `vercel-dev` branch) |

5. Redeploy production after adding the database. The build log must show
   `applied 0000_init.sql` and the later files; then `https://azizpos.vercel.app/api/health`
   returns `{"ok":true,…,"region":"fra1"}`. "No database URL: skipping migrations" means the
   database is not connected to Production; "Preview build: skipping migrations" is expected on
   previews. The health page only says "Database unavailable" on
   failure; the real error is in the function logs.
6. Plan: the Hobby plan is meant for personal, non-commercial use. Move to **Pro** before the shop
   relies on sync or the dashboard (pilot checklist).
7. Create the dashboard owner on your computer, with a **username** (DECISIONS T74). The script asks
   for the **direct** connection string (Neon → project `azizpos` → Connect → branch `production`,
   **pooling off**, show password → copy) and the password (10+ characters), both hidden, so
   neither lands in shell history. Run it in the Terminal itself (it needs typed input):
   ```
   pnpm --filter @azizpos/cloud create-owner azizadmin "Your name"
   ```
   Log in at `https://azizpos.vercel.app/login` with the username. Running it again for the same
   username resets the password. It then lists any other dashboard logins and asks whether to
   remove them. An e-mail instead of a username still works (older accounts).
   Managers are not made with the script: the owner adds them on the dashboard's **Users** page
   and ticks what each may see (DECISIONS T76).
8. Test from the shop: open `https://azizpos.vercel.app/api/health` on the shop's own
   connection. `{"ok":true,…}` means the till will be able to sync from there.

## 3a. Fresh start: erase test data from the cloud

Once, before the shop starts for real (DECISIONS T78). Everything synced while testing is erased;
the dashboard logins stay.

1. Look first (erases nothing): `pnpm --filter @azizpos/cloud reset-shop-data --dry-run`.
2. Erase: `pnpm --filter @azizpos/cloud reset-shop-data` in the Terminal itself (it asks for the
   Neon **production** direct string, hidden, then for the shop's name exactly as shown). It
   asks separately whether to remove manager logins too.
3. Tills that were enrolled are refused from then on ("not enrolled"); erase their local data
   or reinstall them. A till cannot upload its old history to the emptied cloud.
4. On the shop's till: **New shop**, then Settings → Sync with a new enrolment code from Devices.
   Later tills: **Join an existing shop**.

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
