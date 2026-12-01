import { getLang, t, ago } from '@/lib/i18n';
import { devices } from '@/lib/queries';
import { revokeDevice } from '../../actions';
import { EnrolForm } from './enrol-form';

export default async function Devices() {
  const lang = await getLang();
  const d = t(lang);
  const list = await devices();
  return (
    <>
      <section className="card">
        <table className="tbl">
          <thead><tr><th>{d.device}</th><th>{d.lastSync}</th><th className="text-end">{d.pending}</th><th>{d.status}</th><th /></tr></thead>
          <tbody>
            {list.map((x) => (
              <tr key={x.deviceId}>
                <td>{x.code} — {x.name}<div className="text-xs text-slate-500">{d.version} {x.appVersion ?? '?'}</div></td>
                <td>{ago(x.lastPushAt ?? x.lastSeenAt, d)}</td>
                <td className="num text-end">{x.pending}</td>
                <td>{x.revokedAt ? d.revoked : d.active}</td>
                <td>
                  {!x.revokedAt && (
                    <form action={revokeDevice}>
                      <input type="hidden" name="deviceId" value={x.deviceId} />
                      <button className="rounded border border-red-300 px-2 py-0.5 text-red-700">{d.revoke}</button>
                    </form>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <EnrolForm labels={{ newCode: d.newCode, deviceName: d.deviceName, create: d.create, codeShown: d.codeShown }} />
    </>
  );
}
