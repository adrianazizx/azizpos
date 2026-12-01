import { v5 as uuidv5, v7 as uuidv7 } from 'uuid';

/** Namespace for deterministic ids of seed rows (same on every till). */
const SEED_NAMESPACE = 'a2f1c6de-5b1e-4f1a-9a77-3d8e7c2b9f10';

/**
 * Deterministic id for shop-wide seed rows (main branch, chart of accounts, roles, price
 * levels, default warehouse, settings). Two tills set up offline create the SAME ids, so
 * when they sync the rows merge (last-writer-wins) instead of duplicating.
 */
export function seedId(name: string): string {
  return uuidv5(name, SEED_NAMESPACE);
}

export function newId(): string {
  return uuidv7();
}

export const MAIN_BRANCH_ID = seedId('branch:main');
