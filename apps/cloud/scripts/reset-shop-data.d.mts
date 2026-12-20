import type { Pool } from 'pg';

export declare const KEEP: readonly string[];
export declare function shopSummary(db: Pick<Pool, 'query'>): Promise<{ name: string; items: number; parties: number; documents: number; changes: number; tills: number; managers: number; owners: number }>;
export declare function resetShopData(pool: Pool, opts?: { removeManagers: boolean }): Promise<string[]>;
