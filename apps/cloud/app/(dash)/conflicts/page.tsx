import { fill, getLang, t } from '@/lib/i18n';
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
  /** "Same barcode … on two records": what happened, without table names (the raw record is one tap away). */
  const say = (c: (typeof list)[number]) => {
    const entity = d.entities[c.entity] ?? c.entity;
    const field = /^duplicate_(.+)$/.exec(c.kind)?.[1];
    return field ? fill(d.sameField, { field: d.fields[field] ?? field, value: String(c.details?.[field] ?? ''), entity }) : fill(d.refused, { entity });
  };
  return (
    <>
      <PageTitle title={d.conflicts} sub={d.conflictsHint} />
      <Section flush icon="alert" title={d.conflicts}>
        {list.length === 0 ? (
          <Empty icon="checkCircle" text={d.none} />
        ) : (
          list.map((c, i) => (
            <div key={i} className="flex items-start gap-3 border-b border-ink-100 px-4 py-3 last:border-b-0 sm:px-5">
              <span className="min-w-0 flex-1">
                <span className="block text-[13.5px] font-semibold text-ink-800">{say(c)}</span>
                <span className="block text-xs text-ink-500">{dateTime(c.at, lang)}</span>
                <details className="mt-1 text-xs text-ink-500">
                  <summary className="cursor-pointer select-none">{d.technical}</summary>
                  <pre dir="ltr" className="mt-1 max-h-40 overflow-auto text-start text-[11px] whitespace-pre-wrap break-all">{JSON.stringify(c.details, null, 2)}</pre>
                </details>
              </span>
              <Badge tone={c.resolved ? 'green' : 'amber'}>{c.resolved ? d.resolved : d.open}</Badge>
            </div>
          ))
        )}
      </Section>
    </>
  );
}
