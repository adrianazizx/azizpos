/**
 * How old the numbers on the dashboard are (DECISIONS T87). The cloud only knows what the tills have sent: with
 * the shop offline, yesterday's rate and half a day's sales used to look like the present. Pure, so pages and
 * tests share one answer; `freshness` in queries.ts reads the rows.
 */

/** A till syncs every minute. This much silence means it is off or has no internet. */
export const QUIET_MS = 15 * 60_000;
/** A till silent this long is probably put away: no longer mentioned next to one that is up to date. */
export const RETIRED_MS = 7 * 86_400_000;
/** The customer's price page: after this, the price comes with a warning… */
export const PRICE_DOUBT_MS = 30 * 60_000;
/** …and after this no price at all: ask the cashier. */
export const PRICE_HIDE_MS = 12 * 3_600_000;

export interface TillContact {
  readonly name: string;
  readonly code: string;
  /** Last time it reached the cloud; null = connected but never synced. */
  readonly at: number | null;
  readonly revoked: boolean;
}

export interface Freshness {
  /** none: no till was ever connected. live: at least one is up to date. old: all are silent. */
  readonly state: 'none' | 'live' | 'old';
  /** When the newest data arrived. */
  readonly at: number | null;
  /** Tills that have been silent for a while: what they sold since is not here. */
  readonly quiet: readonly { readonly name: string; readonly at: number | null }[];
}

export function freshnessOf(tills: readonly TillContact[], now: number): Freshness {
  if (tills.length === 0) return { state: 'none', at: null, quiet: [] };
  const at = tills.reduce<number | null>((m, t) => (t.at !== null && (m === null || t.at > m) ? t.at : m), null);
  const connected = tills.filter((t) => !t.revoked);
  const live = connected.some((t) => t.at !== null && now - t.at <= QUIET_MS);
  const quiet = connected.filter((t) => (t.at === null ? live : now - t.at > QUIET_MS && (!live || now - t.at <= RETIRED_MS))).map((t) => ({ name: t.name, at: t.at }));
  return { state: live ? 'live' : 'old', at, quiet };
}

/** What a customer may be told: the price, the price with a warning, or to ask. */
export function priceTrust(f: Pick<Freshness, 'state' | 'at'>, now: number): 'sure' | 'doubt' | 'ask' {
  if (f.state === 'none' || f.at === null) return 'sure'; // no tills on record (tests, a restored copy): nothing to compare with
  const age = now - f.at;
  return age <= PRICE_DOUBT_MS ? 'sure' : age <= PRICE_HIDE_MS ? 'doubt' : 'ask';
}
