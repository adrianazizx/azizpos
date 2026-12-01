import Link from 'next/link';
import { requireOwner } from '@/lib/session';
import { getLang, t } from '@/lib/i18n';
import { signOut, toggleLanguage } from '../actions';

export const dynamic = 'force-dynamic';

export default async function DashLayout({ children }: { children: React.ReactNode }) {
  await requireOwner();
  const d = t(await getLang());
  const links = [
    ['/', d.today],
    ['/trends', d.trends],
    ['/stock', d.stock],
    ['/balances', d.balances],
    ['/rates', d.rates],
    ['/devices', d.devices],
    ['/conflicts', d.conflicts],
  ] as const;
  return (
    <div className="mx-auto max-w-3xl p-3">
      <header className="mb-3 flex items-center justify-between gap-2">
        <h1 className="text-lg font-bold">{d.app}</h1>
        <div className="flex gap-2 text-sm">
          <form action={toggleLanguage}><button className="rounded-lg border px-2 py-1">{d.language}</button></form>
          <form action={signOut}><button className="rounded-lg border px-2 py-1">{d.signOut}</button></form>
        </div>
      </header>
      <nav className="mb-4 flex gap-1 overflow-x-auto text-sm">
        {links.map(([href, label]) => (
          <Link key={href} href={href} className="whitespace-nowrap rounded-full bg-white px-3 py-1.5 shadow-sm ring-1 ring-slate-200">
            {label}
          </Link>
        ))}
      </nav>
      <main className="space-y-4">{children}</main>
    </div>
  );
}
