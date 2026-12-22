# Sync protocol

Goal: a till can be offline for weeks, then catch up over a poor connection without losing or
duplicating anything. Transport-independent (a LAN hub can serve the same API later).

## Records

**Outbox (till):** `seq` (local sequence), `changeId` (UUIDv7), `entity`, `entityId`, `op`
(`insert` | `update` | `delete`), `payload`, `deviceTime`, `pushedAt`, `serverSeq`.
Every write to a synced table appends one in the same transaction (repository layer).

* insert: the full row (camelCase keys).
* update: only the changed fields plus `updatedAt` (field-level last-writer-wins).
* delete: `{ deletedAt, updatedAt }` — deletes are soft.

**Change log (cloud):** `serverSeq` (bigserial), the change, `receivedAt`. Unique on `changeId` and
on `(deviceId, localSeq)`.

## Push — `POST /api/sync/push` (gzip JSON, ≤ 500 changes, ≲ 1 MB)

One transaction: `pg_advisory_xact_lock(org)` (transaction-scoped, works through PgBouncer in
transaction mode) so `serverSeq` order equals commit order. For each change, in local order:
duplicate `(device, localSeq)` or `changeId` → `duplicate` with its original `serverSeq`; otherwise
take `nextval`, decide with the **shared reducer**, apply inside a SAVEPOINT, append to the change
log. A change that cannot be applied is stored as a `sync_conflicts` row (with the full change) and
answered `rejected` — never silently dropped, and it never blocks the queue.

Response: `ackedLocalSeq` and, per change, `{ localSeq, status, serverSeq }`. The till marks those
outbox records pushed and **keeps their `serverSeq`**.

## Pull — `GET /api/sync/pull?since=N&limit=500`

Changes with `serverSeq > N`, excluding those that came from the caller. `nextSince` is the last
sequence scanned (including the caller's own), so the cursor always moves. The till applies a batch
and moves its cursor in **one SQLite transaction**.

**Field protection (change from the spec, DECISIONS T19).** Because a till does not receive its own
changes back, it must not let an *older* remote change overwrite a field it changed *later*. A
pulled change for `(entity, id)` at sequence `s` skips every field that appears in one of the till's
outbox records for that row that is still pending, or whose `serverSeq > s`. Pushed records are
pruned once the cursor has passed them (after 7 days).

## Bootstrap — `GET /api/sync/snapshot?pinnedSeq&entity&after&limit`

A new till downloads every synced table, master data first, keyset-paginated by id, pinned to the
`serverSeq` at the start; then it pulls from that sequence. Rows that changed during the download
are delivered again by the pull (idempotent).

## Conflict rules (the reducer)

* Insert-only entities — documents, lines, payments, stock movements, journal entries/lines,
  exchange rates, audit rows, cash counts — accept inserts only; an identical replay is ignored;
  anything else is rejected (kept as a conflict).
* Master data — last writer wins **per field**, in server arrival order. Device clocks are never
  compared. Identity columns (`id`, `branchId`, `createdAt`, `createdBy`, `originDeviceId`) never change.
* Two tills creating the same item code, barcode, party code or username offline: both rows are kept
  and a `duplicate_*` conflict is recorded for a manager.

## Devices

The owner creates a one-time enrolment code in the dashboard (valid 24 h, stored hashed). The till
exchanges it for a 256-bit token (stored hashed on the server, in `safeStorage` on the till). A till
that was set up offline keeps its device id and code; a fresh till receives them and bootstraps.
Revoked tokens get 401 and the till shows "disconnected from the cloud". A revoked till that sends its
own identity with a new code is let back in on the same row with a new token (DECISIONS T86): its cursor
and outbox carry on, and the old token stays dead. A till that is still connected gets 409
`enrol_device_enrolled`. A fresh till (no identity sent) is refused
with 409 `enrol_no_shop` while the cloud has no users, and the code stays unused (DECISIONS T71).
Every error body is `{ error, code }`; the till translates `code` (T72).

## Engine behaviour

Runs on a timer (60 s), on reconnect, and from "Sync now"; exponential backoff with full jitter (5 s
→ 15 min) after failures; 60 s request timeout (Neon cold starts). Never blocks a sale.

## Verified by

`apps/desktop/test/sync-sim.test.ts`: three real tills + real Postgres, random offline edits, lost
responses, duplicate deliveries, server crashes before commit; all copies converge table by table,
every outbox change is in the change log, replaying everything changes nothing, books balance.
`apps/desktop/test/http-sync.test.ts`: the same over real HTTP against `next start`.
