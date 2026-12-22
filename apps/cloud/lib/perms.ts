/**
 * Who may open what on the dashboard (DECISIONS T76). Pure: no I/O, so pages, server actions,
 * menus and tests share one answer.
 *
 * - The owner sees everything and manages logins, tills and sync conflicts (`admin`).
 * - A manager sees only the areas the owner ticked for them.
 */
export const AREAS = ['stock', 'sales', 'costs', 'debts'] as const;
export type Area = (typeof AREAS)[number];
export type Perm = Area | 'admin';
export type Role = 'owner' | 'manager';

export interface DashUser {
  readonly id: string;
  readonly name: string;
  readonly login: string;
  readonly role: Role;
  /** Areas ticked for a manager; ignored for an owner. */
  readonly areas: readonly Area[];
}

/** Keep only known areas, in their fixed order (the stored JSON may hold anything). */
export function cleanAreas(raw: unknown): Area[] {
  const list = Array.isArray(raw) ? raw : [];
  return AREAS.filter((a) => list.includes(a));
}

export function can(user: Pick<DashUser, 'role' | 'areas'>, perm: Perm): boolean {
  if (user.role === 'owner') return true;
  return perm !== 'admin' && user.areas.includes(perm);
}

/** A username: 3-30 of a-z 0-9 _ . (Better Auth's username plugin rule, stored lower-case). */
export const USERNAME_RE = /^[a-z0-9_.]{3,30}$/;
export const MIN_PASSWORD = 10;

export interface NavItem {
  readonly href: string;
  readonly label: NavLabel;
  readonly icon: 'home' | 'scan' | 'box' | 'users' | 'trend' | 'exchange' | 'cloud' | 'alert' | 'key' | 'more' | 'banknote';
  /** Any of these opens the page; empty = every signed-in user. */
  readonly needs: readonly Perm[];
  readonly group: 'overview' | 'stock' | 'money' | 'admin';
  /** Shown in the phone's bottom bar (the rest go under "More"). */
  readonly tab?: boolean;
}

export type NavLabel = 'today' | 'scan' | 'stock' | 'debts' | 'sales' | 'rates' | 'users' | 'devices' | 'conflicts' | 'cash';

export const NAV: readonly NavItem[] = [
  { href: '/', label: 'today', icon: 'home', needs: [], group: 'overview', tab: true },
  { href: '/sales', label: 'sales', icon: 'trend', needs: ['sales'], group: 'overview' },
  { href: '/scan', label: 'scan', icon: 'scan', needs: ['stock'], group: 'stock', tab: true },
  { href: '/stock', label: 'stock', icon: 'box', needs: ['stock'], group: 'stock', tab: true },
  { href: '/debts', label: 'debts', icon: 'users', needs: ['debts'], group: 'money', tab: true },
  { href: '/cash', label: 'cash', icon: 'banknote', needs: ['admin'], group: 'money' },
  { href: '/rates', label: 'rates', icon: 'exchange', needs: [], group: 'money' },
  { href: '/users', label: 'users', icon: 'key', needs: ['admin'], group: 'admin' },
  { href: '/devices', label: 'devices', icon: 'cloud', needs: ['admin'], group: 'admin' },
  { href: '/conflicts', label: 'conflicts', icon: 'alert', needs: ['admin'], group: 'admin' },
];

export function allowedNav(user: Pick<DashUser, 'role' | 'areas'>): NavItem[] {
  return NAV.filter((n) => n.needs.length === 0 || n.needs.some((p) => can(user, p)));
}
