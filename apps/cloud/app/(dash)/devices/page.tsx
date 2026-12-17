import { getLang, t, ago } from '@/lib/i18n';
import { requirePerm } from '@/lib/session';
import { getPool } from '@/lib/db';
import { devices } from '@/lib/queries';
import { Badge, Empty, PageTitle, Section } from '@/components/ui';
import { revokeDevice } from '../../actions';
import { EnrolForm } from './enrol-form';

/** The tills that sync with this shop, and a code to connect another (owner only). */
export default async function Devices() {
  await requirePerm('admin');
  const lang = await getLang();
  const d = t(lang);
  const list = await devices(getPool());
  return (
    <>
      <PageTitle title={d.devices} />
      <div className="grid gap-4 lg:grid-cols-5">
        <Section flush className="lg:col-span-3" icon="cloud" title={d.devices}>
          {list.length === 0 ? (
            <Empty icon="cloudOff" text={d.noDevices} />
          ) : (
            list.map((x) => (
              <div key={x.deviceId} className="flex items-center gap-3 border-b border-ink-100 px-4 py-3 last:border-b-0 sm:px-5">
                <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-ink-100 text-ink-500"><span className="num text-[12px] font-bold">{x.code}</span></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-semibold text-ink-900">{x.name}</span>
                  <span className="block text-xs text-ink-500">
                    {d.lastSync} {ago(x.lastPushAt ?? x.lastSeenAt, d)} · {d.version} <span className="num">{x.appVersion ?? '?'}</span>
                    {x.pending > 0 && <> · {d.pending} <span className="num">{x.pending}</span></>}
                  </span>
                </span>
                {x.revokedAt ? (
                  <Badge tone="red">{d.revoked}</Badge>
                ) : (
                  <form action={revokeDevice}>
                    <input type="hidden" name="deviceId" value={x.deviceId} />
                    <button className="btn btn-sm border-red-200 text-red-700 hover:bg-red-50">{d.revoke}</button>
                  </form>
                )}
              </div>
            ))
          )}
        </Section>
        <div className="flex flex-col gap-4 lg:col-span-2">
          <EnrolForm labels={{ newCode: d.newCode, deviceName: d.deviceName, create: d.create, codeShown: d.codeShown }} />
          <Section icon="info" title={d.howToConnect}>
            <ol className="list-decimal space-y-1.5 ps-5 text-[13.5px] text-ink-700">
              <li>{d.connect1}</li>
              <li>{d.connect2}</li>
              <li>{d.connect3}</li>
            </ol>
          </Section>
        </div>
      </div>
    </>
  );
}
