import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { effectiveLabelTemplates, hasQr, priceQrTemplateId, type LabelTemplate } from '../../../shared/labels';
import { call } from '../api';
import { useApp } from '../state';
import { qty as fmtQty } from '../lib/format';
import { Badge, Callout, Dialog, Empty, Field, Section, Segmented, useAction, useToast } from './ui';
import { Icon } from './icons';
import { itemDetail } from './pickers';
import { LabelDesigner } from '../screens/LabelDesigner';

/** The saved label templates (never empty, with a price-check QR sticker) and the default one, from the shop settings. */
export function useLabelTemplates(): { templates: readonly LabelTemplate[]; defaultId: string } {
  const { settings } = useApp();
  const templates = effectiveLabelTemplates(settings?.shop['labels.templates'] as readonly LabelTemplate[] | undefined);
  const wanted = settings?.shop['labels.defaultTemplateId'] as string | undefined;
  return { templates, defaultId: templates.some((t) => t.id === wanted) ? (wanted as string) : (templates[0] as LabelTemplate).id };
}

/** "40 × 30 mm", with the numbers kept left to right (width first) in Arabic too. */
export function SizeText({ template }: { template: Pick<LabelTemplate, 'width' | 'height'> }) {
  const { t } = useTranslation();
  return (
    <span className="whitespace-nowrap">
      <span dir="ltr" className="num inline-block">{template.width / 10} × {template.height / 10}</span> {t('labels.mm')}
    </span>
  );
}

/** Western digits for numbers typed with Arabic-Indic digits. */
const latin = (s: string) => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660));

/** A label exactly as it prints (main renders it), scaled to fit a box. */
export function LabelPreview({ url, template, maxW = 340, maxH = 220 }: { url: string | null; template: Pick<LabelTemplate, 'width' | 'height'>; maxW?: number; maxH?: number }) {
  const pxW = (template.width / 254) * 96;
  const pxH = (template.height / 254) * 96;
  const scale = Math.min(maxW / pxW, maxH / pxH, 4);
  return (
    <div dir="ltr" className="mx-auto overflow-hidden rounded-md bg-white shadow-[0_1px_3px_rgba(0,0,0,0.12),0_0_0_1px_rgba(0,0,0,0.06)]" style={{ width: pxW * scale, height: pxH * scale }}>
      {url && <iframe title="label" sandbox="" src={url} className="pointer-events-none origin-top-left border-0" style={{ width: pxW, height: pxH, transform: `scale(${scale})` }} />}
    </div>
  );
}

interface Row {
  itemId: string;
  name: string;
  units: { id: string; name: string; factorE3: number; isBase: boolean }[];
  unitId: string | null;
  qty: string;
}

/** Print labels: choose the template (with a preview) and how many of each item. `priceQr` starts on the price-check QR sticker (the item page's button, T79). */
export function LabelsDialog({ items, priceQr, onClose }: { items: readonly { itemId: string; unitId?: string | null }[]; priceQr?: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const { settings, fmt, can, refresh } = useApp();
  const act = useAction();
  const toast = useToast();
  const { templates, defaultId } = useLabelTemplates();
  const last = settings?.device.lastLabelTemplateId as string | null | undefined;
  const [templateId, setTemplateId] = useState(priceQr ? priceQrTemplateId(templates) : last && templates.some((x) => x.id === last) ? last : defaultId);
  const template = templates.find((x) => x.id === templateId) ?? (templates[0] as LabelTemplate);
  const hasPrinter = !!settings?.device.labelPrinterName;
  const [target, setTarget] = useState<'label' | 'a4'>('label');
  const [rows, setRows] = useState<Row[]>([]);
  const [all, setAll] = useState('');
  const [url, setUrl] = useState<string | null>(null);
  const [designing, setDesigning] = useState(false);

  const itemsKey = JSON.stringify(items);
  useEffect(() => {
    const list = JSON.parse(itemsKey) as { itemId: string; unitId?: string | null }[];
    void Promise.all(
      list.map(async (x) => {
        const d = await itemDetail(x.itemId, true);
        const name = fmt.lang === 'en' && d.item.nameEn ? d.item.nameEn : d.item.nameAr;
        const units = d.units.map((u) => ({ id: u.id, name: fmt.lang === 'en' && u.nameEn ? u.nameEn : u.nameAr, factorE3: u.factorE3, isBase: u.isBase }));
        return { itemId: x.itemId, name, units, unitId: x.unitId ?? units.find((u) => u.isBase)?.id ?? null, qty: '1' };
      }),
    ).then(setRows);
  }, [itemsKey, fmt.lang]);

  const first = rows[0];
  useEffect(() => {
    if (!first) return;
    let live = true;
    call<string>('print.labelPreview', { templateId: template.id, itemId: first.itemId, unitId: first.unitId })
      .then((u) => live && setUrl(u))
      .catch(() => live && setUrl(null));
    return () => {
      live = false;
    };
  }, [template, first?.itemId, first?.unitId]);

  const count = rows.reduce((a, r) => a + (Number(latin(r.qty)) || 0), 0);
  const setRow = (i: number, patch: Partial<Row>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const print = () =>
    act(async () => {
      const n = await call<number>('print.labels', {
        templateId: template.id,
        items: rows.filter((r) => (Number(latin(r.qty)) || 0) > 0).map((r) => ({ itemId: r.itemId, unitId: r.unitId, copies: Math.trunc(Number(latin(r.qty))) })),
        target,
      });
      await refresh();
      toast(t('labels.printed', { n }));
      onClose();
    });

  if (designing)
    return <LabelDesigner template={template} sample={first ? { itemId: first.itemId, unitId: first.unitId } : null} onClose={() => setDesigning(false)} onSaved={(saved) => { setTemplateId(saved.id); setDesigning(false); }} />;

  return (
    <Dialog
      title={t('labels.title')}
      icon="printer"
      size="lg"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>{t('common.cancel')}</button>
          <button className="btn btn-primary min-w-36" disabled={count < 1 || count > 2000 || (target === 'label' && !hasPrinter)} onClick={() => void print()}>
            <Icon name="printer" />{t('labels.printN', { n: count })}
          </button>
        </>
      }
    >
      <div className="grid grid-cols-[1fr_auto] gap-5">
        <div className="min-w-0 space-y-4">
          <Field label={t('labels.template')}>
            <div className="flex gap-2">
              <select className="input" value={template.id} onChange={(e) => setTemplateId(e.target.value)}>
                {templates.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
              {can('catalog.edit') && <button className="btn" onClick={() => setDesigning(true)}><Icon name="edit" />{t('labels.editTemplate')}</button>}
            </div>
          </Field>
          <div>
            <span className="label">{t('labels.target')}</span>
            <Segmented className="w-full" value={target} onChange={setTarget} options={[['label', t('labels.targetLabel')], ['a4', t('labels.targetA4')]]} />
          </div>
          {target === 'label' && !hasPrinter && <Callout tone="amber">{t('labels.noPrinter')}</Callout>}
          {hasQr(template) && !settings?.device.apiUrl && <Callout tone="amber">{t('labels.qrNotSynced')}</Callout>}
        </div>
        <div className="w-[360px]">
          <span className="label">{t('labels.preview')} — <SizeText template={template} /></span>
          <div className="grid h-[240px] place-items-center rounded-xl bg-ink-50 ring-1 ring-ink-100">
            <LabelPreview url={url} template={template} />
          </div>
        </div>
      </div>

      <div className="mt-5 card-flush">
        <table className="tbl">
          <thead>
            <tr>
              <th>{t('labels.item')}</th>
              <th className="w-48">{t('labels.unit')}</th>
              <th className="w-32">{t('labels.quantity')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.length > 1 && (
              <tr className="bg-ink-25">
                <td className="text-ink-500">{t('labels.setAll')}</td>
                <td />
                <td><input className="input input-sm num text-center" aria-label={t('labels.setAll')} value={all} onChange={(e) => { setAll(e.target.value); if (e.target.value.trim()) setRows(rows.map((r) => ({ ...r, qty: e.target.value }))); }} /></td>
              </tr>
            )}
            {rows.map((r, i) => (
              <tr key={r.itemId}>
                <td className="font-semibold text-ink-900">{r.name}</td>
                <td>
                  <select className="input input-sm" aria-label={t('labels.unit')} value={r.unitId ?? ''} onChange={(e) => setRow(i, { unitId: e.target.value })}>
                    {r.units.map((u) => <option key={u.id} value={u.id}>{u.name}{u.isBase ? '' : ` ×${fmtQty(u.factorE3, fmt)}`}</option>)}
                  </select>
                </td>
                <td><input className="input input-sm num text-center" aria-label={t('labels.quantity')} value={r.qty} onChange={(e) => setRow(i, { qty: e.target.value })} onFocus={(e) => e.target.select()} autoFocus={i === 0} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Dialog>
  );
}

/** Settings → Printing: the label templates, with the designer. */
export function LabelTemplatesSection() {
  const { t } = useTranslation();
  const { can, refresh } = useApp();
  const act = useAction();
  const { templates, defaultId } = useLabelTemplates();
  const [editing, setEditing] = useState<LabelTemplate | null>(null);
  const editable = can('catalog.edit');
  const blank = useMemo<LabelTemplate>(() => ({ id: '', name: t('labels.newTemplate'), width: 400, height: 300, elements: [] }), [t]);

  const run = (method: string, args: unknown) => act(async () => { await call(method, args); await refresh(); });
  return (
    <Section
      flush
      title={t('labels.templates')}
      sub={t('labels.templatesHint')}
      icon="tag"
      actions={editable && <button className="btn" onClick={() => setEditing({ ...blank, id: crypto.randomUUID() })}><Icon name="plus" />{t('labels.newTemplate')}</button>}
    >
      {templates.length === 0 ? <Empty icon="tag" text={t('common.none')} /> : (
        <table className="tbl">
          <tbody>
            {templates.map((x) => (
              <tr key={x.id} className="group">
                <td className="font-semibold text-ink-900">{x.name} {x.id === defaultId && <span className="ms-2"><Badge tone="green">{t('labels.default')}</Badge></span>}</td>
                <td className="w-32 text-ink-500"><SizeText template={x} /></td>
                <td className="w-[420px] text-end">
                  {editable && (
                    <div className="flex justify-end gap-1.5 opacity-70 group-hover:opacity-100">
                      <button className="btn btn-sm" onClick={() => setEditing(x)}><Icon name="edit" />{t('common.edit')}</button>
                      <button className="btn btn-sm" onClick={() => setEditing({ ...x, id: crypto.randomUUID(), name: t('labels.copyOf', { name: x.name }).slice(0, 60) })}>{t('labels.duplicate')}</button>
                      {x.id !== defaultId && <button className="btn btn-sm" onClick={() => void run('labels.setDefault', { id: x.id })}>{t('labels.makeDefault')}</button>}
                      {templates.length > 1 && <button className="btn btn-ghost btn-sm btn-icon hover:!text-red-600" aria-label={t('common.delete')} onClick={() => window.confirm(t('labels.deleteConfirm', { name: x.name })) && void run('labels.deleteTemplate', { id: x.id })}><Icon name="trash" /></button>}
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {editing && <LabelDesigner template={editing} sample={null} onClose={() => setEditing(null)} onSaved={() => setEditing(null)} />}
    </Section>
  );
}
