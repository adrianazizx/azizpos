import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { call } from '../api';
import { useApp } from '../state';
import { money, moneyInput, parseAmount, parseQty, qty as fmtQty, unitPrice } from '../lib/format';
import { Check, Dialog, Field, useAction, useToast, useWithApproval } from '../components/ui';

interface Invoice {
  document: { id: string; number: string; currency: 'USD' | 'SYP'; partyId: string | null; total: number; rateE4: number };
  lines: { id: string; nameAr: string; code: string; unitNameAr: string; qtyE3: number; returnedQtyE3: number; unitPriceE4: number; net: number }[];
}

export function ReturnDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { fmt, refresh } = useApp();
  const act = useAction();
  const toast = useToast();
  const withApproval = useWithApproval();
  const [ref, setRef] = useState('');
  const [inv, setInv] = useState<Invoice | null>(null);
  const [qtys, setQtys] = useState<Record<string, string>>({});
  const [usd, setUsd] = useState('');
  const [syp, setSyp] = useState('');
  const [toAccount, setToAccount] = useState(false);

  const find = () => act(async () => setInv(await call<Invoice>('sales.findInvoice', { ref })));

  const lines = inv ? inv.lines.map((l) => ({ l, q: parseQty(qtys[l.id] ?? '') })).filter((x): x is { l: Invoice['lines'][number]; q: number } => !!x.q) : [];
  const estimate = inv ? lines.reduce((a, { l, q }) => a + Math.floor((l.net * q) / l.qtyE3), 0) : 0;

  const post = () =>
    act(async () => {
      if (!inv) return;
      const tenders = [parseAmount(usd, 'USD', fmt), parseAmount(syp, 'SYP', fmt)].filter((m) => m && m.minor > 0) as { currency: 'USD' | 'SYP'; minor: number }[];
      const r = await withApproval((tok) =>
        call<{ number: string; printError: string | null }>('sales.return', {
          input: { originalId: inv.document.id, lines: lines.map(({ l, q }) => ({ originalLineId: l.id, qtyE3: q })), refund: { tenders, changeCurrency: 'SYP', toAccount } },
          approvalToken: tok.approvalToken ?? null,
        }),
      );
      toast(t('sale.posted', { number: r.number }));
      if (r.printError) toast(t('sale.printFailed', { error: r.printError }), 'error');
      await refresh();
      onClose();
    });

  return (
    <Dialog title={t('ret.title')} onClose={onClose} wide="xl" footer={inv && <><button className="btn" onClick={onClose}>{t('common.cancel')}</button><button className="btn btn-primary" disabled={!lines.length} onClick={() => void post()}>{t('ret.post')}</button></>}>
      <div className="mb-3 flex gap-2">
        <input className="input num" autoFocus placeholder={t('ret.invoice')} value={ref} onChange={(e) => setRef(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void find()} />
        <button className="btn" onClick={() => void find()}>{t('ret.find')}</button>
      </div>
      {inv && (
        <>
          <table className="tbl mb-3">
            <thead><tr><th>{t('sale.item')}</th><th>{t('common.unit')}</th><th className="text-end">{t('ret.sold')}</th><th className="text-end">{t('ret.returned')}</th><th className="text-end">{t('sale.unitPrice')}</th><th className="w-28">{t('ret.returnQty')}</th></tr></thead>
            <tbody>
              {inv.lines.map((l) => (
                <tr key={l.id}>
                  <td>{l.code} — {l.nameAr}</td>
                  <td>{l.unitNameAr}</td>
                  <td className="num text-end">{fmtQty(l.qtyE3, fmt)}</td>
                  <td className="num text-end">{fmtQty(l.returnedQtyE3, fmt)}</td>
                  <td className="num text-end">{unitPrice(inv.document.currency, l.unitPriceE4, fmt)}</td>
                  <td><input className="input num py-0.5" disabled={l.returnedQtyE3 >= l.qtyE3} value={qtys[l.id] ?? ''} onChange={(e) => setQtys({ ...qtys, [l.id]: e.target.value })} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="grid grid-cols-3 items-end gap-3">
            <div className="text-sm">{t('ret.refund')}: <b className="num">{money({ currency: inv.document.currency, minor: estimate }, fmt)}</b></div>
            <Field label={t('pay.paidUsd')}><input className="input num" value={usd} onChange={(e) => setUsd(e.target.value)} disabled={toAccount} /></Field>
            <Field label={t('pay.paidSyp')}><input className="input num" value={syp} onChange={(e) => setSyp(e.target.value)} disabled={toAccount} /></Field>
          </div>
          <div className="mt-2 flex items-center gap-4">
            {inv.document.partyId && <Check label={t('ret.toAccount')} checked={toAccount} onChange={setToAccount} />}
            <button className="btn" onClick={() => inv.document.currency === 'USD' ? setUsd(moneyInput({ currency: 'USD', minor: estimate }, fmt)) : setSyp(moneyInput({ currency: 'SYP', minor: estimate }, fmt))}>{t('common.apply')}</button>
          </div>
        </>
      )}
    </Dialog>
  );
}
