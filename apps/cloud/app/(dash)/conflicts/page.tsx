import { getLang, t } from '@/lib/i18n';
import { requirePerm } from '@/lib/session';
import { getPool } from '@/lib/db';
import { conflicts } from '@/lib/queries';
import { dateTime } from '@/lib/format';
import { Badge, Empty, PageTitle, Section } from '@/components/ui';

/** Sync conflicts recorded by the cloud (owner only); a manager resolves them on a till. */
export default async function Conflicts() {
  await requirePerm('admin');
  const lang = await getLang();
  const d = t(lang);
  const list = await conflicts(getPool());
  return (
    <>
      <PageTitle title={d.conflicts} />
      <Section flush icon="alert" title={d.conflicts}>
        {list.length === 0 ? (
          <Empty icon="checkCircle" text={d.none} />
        ) : (
          list.map((c, i) => (
            <div key={i} className="flex items-start gap-3 border-b border-ink-100 px-4 py-3 last:border-b-0 sm:px-5">
              <span className="min-w-0 flex-1">
                <span className="block text-[13.5px] font-semibold text-ink-800">{c.kind} <span className="text-ink-500">· {c.entity}</span></span>
                <span className="num block truncate text-xs text-ink-500">{JSON.stringify(c.details)}</span>
                <span className="block text-xs text-ink-400">{dateTime(c.at, lang)}</span>
              </span>
              <Badge tone={c.resolved ? 'green' : 'amber'}>{c.resolved ? d.resolved : d.open}</Badge>
            </div>
          ))
        )}
      </Section>
    </>
  );
}
