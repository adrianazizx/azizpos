import { Icon } from '@azizpos/ui/icons';
import { getLang, t } from '@/lib/i18n';
import { requireUser } from '@/lib/session';
import { allowedNav } from '@/lib/perms';
import { PageTitle, RowLink } from '@/components/ui';
import { signOut, toggleLanguage } from '../../actions';

/** The phone's "More" tab: the pages that are not bottom tabs, the language and signing out. */
export default async function More() {
  const user = await requireUser();
  const d = t(await getLang());
  const links = allowedNav(user).filter((n) => !n.tab);
  return (
    <>
      <PageTitle title={d.more} sub={`${user.name} · ${user.role === 'owner' ? d.owner : d.manager}`} />
      {links.length > 0 && (
        <section className="card-flush mb-4">
          {links.map((n) => (
            <RowLink key={n.href} href={n.href} icon={n.icon} title={d[n.label]} />
          ))}
        </section>
      )}
      <section className="card-flush">
        <form action={toggleLanguage}>
          <button className="flex w-full items-center gap-3 border-b border-ink-100 px-4 py-3 text-start hover:bg-ink-25 sm:px-5">
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-ink-100 text-ink-500"><Icon name="globe" /></span>
            <span className="flex-1 text-[14px] font-semibold text-ink-900">{d.language}</span>
          </button>
        </form>
        <form action={signOut}>
          <button className="flex w-full items-center gap-3 px-4 py-3 text-start text-red-700 hover:bg-red-50 sm:px-5">
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-red-50"><Icon name="logout" /></span>
            <span className="flex-1 text-[14px] font-semibold">{d.signOut}</span>
          </button>
        </form>
      </section>
    </>
  );
}
