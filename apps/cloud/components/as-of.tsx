import Link from 'next/link';
import { cache } from 'react';
import { Icon } from '@azizpos/ui/icons';
import { ago, fill, getLang, t } from '@/lib/i18n';
import { getPool } from '@/lib/db';
import { dateTime } from '@/lib/format';
import { can } from '@/lib/perms';
import { freshness } from '@/lib/queries';
import { requireUser } from '@/lib/session';

const read = cache(() => freshness(getPool(), Date.now()));

/**
 * "Updated 2 minutes ago", on top of every page with shop numbers (DECISIONS T87). Amber when the shop has been
 * silent: then these are the numbers of that moment, and what was sold since is not here. Rendered by each page,
 * not the layout, which Next keeps when moving between pages.
 */
export async function AsOf() {
  const [user, lang, f] = await Promise.all([requireUser(), getLang(), read()]);
  const d = t(lang);
  const now = Date.now();
  if (f.state === 'none') {
    return (
      <Bar>
        {d.noTillYet} {can(user, 'admin') && <Link href="/devices" className="font-bold underline">{d.connectTill}</Link>}
      </Bar>
    );
  }
  const quiet = f.quiet.map((q) => (q.at === null ? fill(d.tillNever, { name: q.name }) : fill(d.tillQuiet, { name: q.name, ago: ago(q.at, d, now, lang) })));
  if (f.state === 'old') {
    return (
      <Bar>
        <b>{fill(d.shopOffline, { ago: ago(f.at, d, now, lang) })}</b> {f.at !== null && fill(d.numbersUpTo, { at: dateTime(f.at, lang) })}
      </Bar>
    );
  }
  if (quiet.length > 0) return <Bar>{quiet.join(' ')} {d.quietHint}</Bar>;
  return <div className="mb-2 flex items-center gap-1.5 text-[12px] text-ink-500" data-testid="as-of"><span className="size-1.5 rounded-full bg-emerald-500" />{fill(d.updatedAgo, { ago: ago(f.at, d, now, lang) })}</div>;
}

function Bar({ children }: { children: React.ReactNode }) {
  return (
    <div className="mb-3 flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-[13px] text-amber-900" data-testid="as-of" role="status">
      <Icon name="cloudOff" className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
