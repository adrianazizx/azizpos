import { Icon } from '@azizpos/ui/icons';
import { requireUser } from '@/lib/session';
import { getLang, t } from '@/lib/i18n';
import { allowedNav } from '@/lib/perms';
import { shopSettings } from '@/lib/queries';
import { getPool } from '@/lib/db';
import { BottomNav, SideNav, type NavLink } from '@/components/nav';
import { signOut, toggleLanguage } from '../actions';

export const dynamic = 'force-dynamic';

/**
 * The dashboard frame, mobile first (DECISIONS T76): on a phone a top bar and a bottom tab bar;
 * from `md` up the till's dark sidebar. Links are the ones this user may open.
 */
export default async function DashLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const lang = await getLang();
  const d = t(lang);
  const shop = await shopSettings(getPool());
  const nav = allowedNav(user);
  const link = (n: (typeof nav)[number]): NavLink => ({ href: n.href, label: d[n.label], icon: n.icon, tab: !!n.tab, group: n.group });
  const groupTitle = { overview: d.groupOverview, stock: d.groupStock, money: d.groupMoney, admin: d.groupAdmin } as const;
  const groups = (['overview', 'stock', 'money', 'admin'] as const)
    .map((g) => ({ title: groupTitle[g], links: nav.filter((n) => n.group === g).map(link) }))
    .filter((g) => g.links.length > 0);
  const shopName = shop.name || d.app;
  const role = user.role === 'owner' ? d.owner : d.manager;

  const signOutButton = (
    <form action={signOut}>
      <button className="grid size-8 place-items-center rounded-lg text-ink-400 hover:bg-white/10 hover:text-white" title={d.signOut} aria-label={d.signOut}>
        <Icon name="logout" />
      </button>
    </form>
  );

  return (
    <div className="flex min-h-dvh">
      <SideNav groups={groups} shopName={shopName} sub={d.appSub} user={{ name: user.name, role }} signOut={signOutButton} />
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Phone header (the sidebar carries this on wide screens). */}
        <header className="sticky top-0 z-20 flex h-14 items-center gap-2.5 border-b border-ink-150 bg-white/95 px-4 backdrop-blur md:hidden">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-brand-500 text-white shadow-[inset_0_-2px_0_rgb(0_0_0/0.15)]"><Icon name="store" className="size-[18px]" /></span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[14px] font-bold text-ink-900">{shopName}</div>
            <div className="truncate text-[11px] text-ink-500">{user.name} · {role}</div>
          </div>
          <form action={toggleLanguage}>
            <button className="btn btn-sm btn-ghost">{d.language}</button>
          </form>
        </header>
        {/* Wide-screen top bar: language only (the title is in the page). */}
        <div className="hidden items-center justify-end gap-2 px-6 pt-4 md:flex">
          <form action={toggleLanguage}>
            <button className="btn btn-sm">{d.language}</button>
          </form>
        </div>
        <main className="mx-auto w-full max-w-5xl flex-1 px-4 pt-4 pb-28 md:px-6 md:pt-2 md:pb-10">{children}</main>
      </div>
      <BottomNav tabs={nav.filter((n) => n.tab).map(link)} more={{ href: '/more', label: d.more }} />
    </div>
  );
}
