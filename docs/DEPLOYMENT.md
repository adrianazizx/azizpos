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

## 2. Neon (cloud Postgres)

1. Create a project in **AWS Frankfurt (eu-central-1)**, Postgres 16 or newer.
2. Branches: `production` (default) and `development`. Preview deployments get their own branch
   through the Neon–Vercel integration (below).
3. Copy two connection strings for each branch: **pooled** (host contains `-pooler`) and **direct**.
4. Point-in-time restore window on your plan **(verify)**: the free plan's window is short; a paid
   plan gives days. Record the value here once checked: `PITR window: ____`.

## 3. Vercel (sync API + dashboard)

1. Import the GitHub repository. **Root directory: `apps/cloud`**. Framework: Next.js.
   `apps/cloud/vercel.json` sets the region (`fra1`), the install command and a build command that
   runs migrations on the direct connection string before `next build`.
2. Install the **Neon integration** for the project (Marketplace) so production uses the
   `production` branch and each preview deployment gets its own branch **(verify the variable names
   it creates; this code expects `DATABASE_URL` pooled and `DATABASE_URL_UNPOOLED` direct)**.
3. Environment variables:

| Variable | Where | Value |
|---|---|---|
| `DATABASE_URL` | Vercel (Production, Preview) | Neon **pooled** string (set by the integration) |
| `DATABASE_URL_UNPOOLED` | Vercel (Production, Preview) | Neon **direct** string (migrations only) |
| `BETTER_AUTH_SECRET` | Vercel (Production, Preview) | `openssl rand -base64 32`, different per environment |
| `BETTER_AUTH_URL` | Vercel (Production) | `https://<your-project>.vercel.app` (or your domain) |
| `TEST_DATABASE_URL` | your shell only | local Postgres for the sync simulation |

4. Plan: the Hobby plan is meant for personal, non-commercial use. Move to **Pro** before the shop
   relies on sync or the dashboard (pilot checklist).
5. After the first production deploy, create the dashboard owner (password from an environment
   variable, never the command line):
   ```
   cd apps/cloud
   DATABASE_URL_UNPOOLED='<direct string>' OWNER_PASSWORD='<10+ characters>' node scripts/create-owner.mjs you@example.com "Your name"
   ```
6. Test from the shop: open `https://<project>.vercel.app/api/health` on the shop's own connection.
   `{"ok":true,…}` means the till will be able to sync from there.

## 4. Tills

1. Download the installer from the GitHub Release (or the CI artifact) and run it.
2. First till: **New shop** (works offline). Later: Settings → Sync → server address + an enrolment
   code from the dashboard's Devices page.
3. More tills: **Join an existing shop** on the setup screen with a new enrolment code; the till
   downloads the shop and is ready to log in with the same users.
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
