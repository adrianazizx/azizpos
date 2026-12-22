'use client';

/**
 * Dashboard navigation. Wide screens: the till's dark sidebar (apps/desktop/src/renderer/src/screens/Shell.tsx).
 * Phones: a bottom tab bar; pages that are not tabs live under "More". Only links the user may open
 * are passed in (lib/perms.ts); the pages check again on the server.
 */
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Icon, type IconName } from '@azizpos/ui/icons';

export interface NavLink {
  readonly href: string;
  readonly label: string;
  readonly icon: IconName;
  readonly tab: boolean;
  readonly group: string;
}

const isActive = (path: string, href: string) => (href === '/' ? path === '/' : path === href || path.startsWith(`${href}/`));

/** Pages reached from a list keep their list's tab lit. */
function section(path: string): string {
  if (path.startsWith('/items/')) return '/stock';
  if (path.startsWith('/parties/')) return '/debts';
  if (path.startsWith('/invoices/')) return '/sales';
  return path;
}

export function SideNav({ groups, shopName, sub, user, signOut }: { groups: { title: string; links: NavLink[] }[]; shopName: string; sub: string; user: { name: string; role: string }; signOut: React.ReactNode }) {
  const path = section(usePathname());
  return (
    <aside className="sticky top-0 hidden h-dvh w-[236px] shrink-0 flex-col bg-ink-950 text-ink-300 md:flex">
      <div className="flex h-14 items-center gap-2.5 px-4">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-brand-500 text-white shadow-[inset_0_-2px_0_rgb(0_0_0/0.15)]"><Icon name="store" className="size-[18px]" /></span>
        <div className="min-w-0">
          <div className="truncate text-[14px] font-bold text-white">{shopName}</div>
          <div className="text-[11px] text-ink-400">{sub}</div>
        </div>
      </div>
      <nav className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-3 pt-3 pb-3">
        {groups.map((g) => (
          <div key={g.title}>
            <div className="mb-1 px-2.5 text-[11px] font-semibold tracking-wide text-ink-500">{g.title}</div>
            <div className="flex flex-col gap-0.5">
              {g.links.map((l) => {
                const active = isActive(path, l.href);
                return (
                  <Link key={l.href} href={l.href} className={`group relative flex h-9 items-center gap-3 rounded-lg px-2.5 text-[13.5px] font-medium transition ${active ? 'bg-white/[0.09] text-white' : 'text-ink-300 hover:bg-white/[0.05] hover:text-white'}`}>
                    {active && <span className="absolute inset-y-2 start-0 w-[3px] rounded-full bg-brand-400" />}
                    <Icon name={l.icon} className={`size-[18px] ${active ? 'text-brand-300' : 'text-ink-400 group-hover:text-ink-200'}`} />
                    <span className="truncate">{l.label}</span>
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </nav>
      <div className="border-t border-white/[0.07] p-3">
        <div className="flex items-center gap-2.5">
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-white/10 text-[13px] font-bold text-white">{initials(user.name)}</span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-semibold text-white">{user.name}</div>
            <div className="truncate text-[11px] text-ink-400">{user.role}</div>
          </div>
          {signOut}
        </div>
      </div>
    </aside>
  );
}

export function BottomNav({ tabs, more }: { tabs: NavLink[]; more: { href: string; label: string } }) {
  const path = section(usePathname());
  const tabActive = tabs.some((t) => isActive(path, t.href));
  const items = [...tabs, { href: more.href, label: more.label, icon: 'more' as IconName, tab: true, group: '' }];
  return (
    <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-ink-150 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden">
      <div className="mx-auto flex max-w-lg">
        {items.map((l) => {
          const active = l.href === more.href ? !tabActive : isActive(path, l.href);
          return (
            <Link key={l.href} href={l.href} className={`flex h-[60px] flex-1 flex-col items-center justify-center gap-1 text-[11px] font-semibold ${active ? 'text-brand-700' : 'text-ink-500'}`}>
              <span className={`grid h-7 w-12 place-items-center rounded-full transition ${active ? 'bg-brand-50' : ''}`}><Icon name={l.icon} className="size-[22px]" /></span>
              {l.label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return parts.length === 0 ? '?' : parts.length === 1 ? (parts[0] as string).slice(0, 2) : `${(parts[0] as string)[0]}${(parts[1] as string)[0]}`;
}
