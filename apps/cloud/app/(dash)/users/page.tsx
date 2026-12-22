import { Icon } from '@azizpos/ui/icons';
import { getLang, t, ago } from '@/lib/i18n';
import { requirePerm } from '@/lib/session';
import { getPool } from '@/lib/db';
import { listLogins } from '@/lib/owners';
import { Badge, PageTitle, Section } from '@/components/ui';
import { AddManagerForm, ManagerEditor, type UserLabels } from './forms';

/** Dashboard logins (owner only): add managers and choose what each may see (DECISIONS T76). */
export default async function Users() {
  const me = await requirePerm('admin');
  const lang = await getLang();
  const d = t(lang);
  const logins = await listLogins(getPool());
  const area = { stock: d.areaStock, sales: d.areaSales, costs: d.areaCosts, debts: d.areaDebts };
  const labels: UserLabels = {
    username: d.username,
    usernameHint: d.usernameHint,
    displayName: d.displayName,
    password: d.password,
    newPassword: d.newPassword,
    passwordHint: d.passwordHint,
    areas: d.areas,
    area,
    addManager: d.addManager,
    save: d.save,
    saved: d.saved,
    setPassword: d.setPassword,
    passwordSet: d.passwordSet,
    remove: d.remove,
    removeConfirm: d.removeConfirm,
    cancel: d.back,
    errors: { username: d.errUsername, password: d.errPassword, taken: d.errTaken, generic: d.errGeneric },
  };
  return (
    <>
      <PageTitle title={d.users} />
      <div className="grid gap-4 lg:grid-cols-5">
        <Section flush className="lg:col-span-3" icon="users" title={d.users} sub={d.ownersByScript}>
          {logins.map((l) => (
            <details key={l.id} className="group border-b border-ink-100 last:border-b-0">
              <summary className={`flex list-none items-center gap-3 px-4 py-3 sm:px-5 ${l.role === 'manager' ? 'cursor-pointer hover:bg-ink-25' : 'pointer-events-none'}`}>
                <span className={`grid size-9 shrink-0 place-items-center rounded-full text-[13px] font-bold ${l.role === 'owner' ? 'bg-brand-600 text-white' : 'bg-ink-100 text-ink-600'}`}>{l.name.slice(0, 2)}</span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2 text-[14px] font-semibold text-ink-900">
                    <span className="truncate">{l.name}</span>
                    <Badge tone={l.role === 'owner' ? 'brand' : 'neutral'}>{l.role === 'owner' ? d.owner : d.manager}</Badge>
                    {l.id === me.id && <Badge tone="blue">✓</Badge>}
                  </span>
                  <span className="block truncate text-xs text-ink-500">
                    <span className="num">{l.login}</span> · {d.lastSeen} {ago(l.lastSeenAt, d, Date.now(), lang)}
                  </span>
                  <span className="mt-1 flex flex-wrap gap-1">
                    {l.role === 'owner' ? <span className="text-xs text-ink-500">{d.ownerSeesAll}</span> : l.areas.map((a) => <Badge key={a} tone="green">{area[a]}</Badge>)}
                  </span>
                </span>
                {l.role === 'manager' && <Icon name="chevronDown" className="size-4 text-ink-400 transition group-open:rotate-180" />}
              </summary>
              {l.role === 'manager' && <ManagerEditor id={l.id} name={l.name} areas={l.areas} labels={labels} />}
            </details>
          ))}
        </Section>
        <Section className="lg:col-span-2" icon="plus" title={d.addManager}>
          <AddManagerForm labels={labels} />
        </Section>
      </div>
    </>
  );
}
