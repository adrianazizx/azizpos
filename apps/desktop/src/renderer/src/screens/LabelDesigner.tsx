import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { parseDecimal } from '@azizpos/core';
import {
  LABEL_FIELDS,
  LABEL_LIMITS,
  LABEL_SIZE_PRESETS,
  barcodeLayout,
  labelCss,
  labelHtml,
  newLabelElement,
  sampleLabelData,
  type LabelAlign,
  type LabelElement,
  type LabelField,
  type LabelItemData,
  type LabelTemplate,
} from '../../../shared/labels';
import { qrLayout } from '../../../shared/barcode/qr';
import { call } from '../api';
import { useApp } from '../state';
import { Callout, Check, Dialog, Field, Segmented, useAction } from '../components/ui';
import { Icon } from '../components/icons';
import { ItemSearch } from '../components/pickers';
import { SizeText } from '../components/labels';

/** Moves and sizes snap to half a millimetre (geometry is in tenths of a millimetre). */
const SNAP = 5;
const snap = (v: number) => Math.floor(v / SNAP + 0.5) * SNAP;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const mmText = (tenths: number) => String(tenths / 10);
const latin = (s: string) => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660));
const parseTenths = (text: string): number | null => {
  const v = parseDecimal(latin(text.trim()), 1);
  return v === null ? null : Number(v);
};

/** Keep an element inside a sticker of the given size (shrinking it if needed). */
function fitInside(el: LabelElement, width: number, height: number): LabelElement {
  const w = Math.min(el.w, width);
  const h = Math.min(el.h, height);
  return { ...el, w, h, x: clamp(el.x, 0, width - w), y: clamp(el.y, 0, height - h) };
}

/** A number typed in millimetres, committed on blur or Enter. */
function MmInput({ label, value, onCommit }: { label: string; value: number; onCommit: (tenths: number) => void }) {
  const [text, setText] = useState(mmText(value));
  useEffect(() => setText(mmText(value)), [value]);
  const commit = () => {
    const v = parseTenths(text);
    if (v === null) setText(mmText(value));
    else onCommit(v);
  };
  return (
    <Field label={label}>
      <input className="input input-sm num text-center" value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} />
    </Field>
  );
}

interface Drag {
  id: string;
  mode: 'move' | 'resize';
  x0: number;
  y0: number;
  orig: LabelElement;
}

/** Design a label: sticker size, and every field placed, sized and styled on it. */
export function LabelDesigner({ template, sample, onClose, onSaved }: { template: LabelTemplate; sample: { itemId: string; unitId: string | null } | null; onClose: () => void; onSaved: (t: LabelTemplate) => void }) {
  const { t } = useTranslation();
  const { settings, fmt, refresh } = useApp();
  const act = useAction();
  const [tpl, setTpl] = useState<LabelTemplate>(template);
  const [sel, setSel] = useState<string | null>(template.elements[0]?.id ?? null);
  const [levels, setLevels] = useState<{ id: string; nameAr: string; nameEn: string }[]>([]);
  const [item, setItem] = useState(sample);
  const [data, setData] = useState<LabelItemData | null>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);

  const dpi = Number(settings?.device.labelDpi ?? 203);
  const defaultLevel = String(settings?.shop['sales.defaultPriceLevelId'] ?? '');
  const shopName = String((fmt.lang === 'en' && settings?.shop['shop.nameEn']) || settings?.shop['shop.nameAr'] || '');
  const shopPhone = String(settings?.shop['shop.phone'] ?? '');
  const sampleData = useMemo(() => sampleLabelData({ name: shopName, phone: shopPhone }, defaultLevel, Date.now()), [shopName, shopPhone, defaultLevel]);

  useEffect(() => void call<typeof levels>('priceLevels.list').then(setLevels), []);
  useEffect(() => {
    let live = true;
    if (!item) {
      setData(null);
      return;
    }
    call<LabelItemData>('labels.itemData', item)
      .then((d) => live && setData(d))
      .catch(() => live && setData(null));
    return () => {
      live = false;
    };
  }, [item]);

  const d = data ?? sampleData;
  const selected = tpl.elements.find((e) => e.id === sel) ?? null;
  const fieldName = (f: LabelField) => t(`labels.fields.${f}`);
  const levelName = (l: { nameAr: string; nameEn: string }) => (fmt.lang === 'en' ? l.nameEn : l.nameAr);

  const update = (id: string, patch: Partial<LabelElement>) => setTpl((x) => ({ ...x, elements: x.elements.map((e) => (e.id === id ? { ...e, ...patch } : e)) }));
  const remove = (id: string) => {
    setTpl((x) => ({ ...x, elements: x.elements.filter((e) => e.id !== id) }));
    setSel(null);
  };
  const add = (field: LabelField) => {
    const id = crypto.randomUUID();
    setTpl((x) => ({ ...x, elements: [...x.elements, newLabelElement(field, x, id)] }));
    setSel(id);
    canvas.current?.focus();
  };
  const resize = (width: number, height: number) => {
    const w = clamp(width, LABEL_LIMITS.minWidth, LABEL_LIMITS.maxWidth);
    const h = clamp(height, LABEL_LIMITS.minHeight, LABEL_LIMITS.maxHeight);
    setTpl((x) => ({ ...x, width: w, height: h, elements: x.elements.map((e) => fitInside(e, w, h)) }));
  };

  // Canvas: the sticker drawn at `scale` pixels per millimetre.
  const scale = Math.min(640 / (tpl.width / 10), 420 / (tpl.height / 10), 14);
  const px = (tenths: number) => (tenths / 10) * scale;
  const html = useMemo(() => labelHtml(tpl, d, fmt, dpi), [tpl, d, fmt, dpi]);
  const tooWide = (el: LabelElement) => el.field === 'barcode' && !barcodeLayout(d.barcode, el.w, dpi).fits;
  const qrTooSmall = (el: LabelElement) => el.field === 'qr' && !!d.priceCheckUrl && !qrLayout(d.priceCheckUrl, el.w, el.h, dpi).fits;

  const down = (e: ReactPointerEvent<HTMLElement>, el: LabelElement, mode: Drag['mode']) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    setSel(el.id);
    canvas.current?.focus();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: el.id, mode, x0: e.clientX, y0: e.clientY, orig: el };
  };
  const move = (e: ReactPointerEvent) => {
    const g = drag.current;
    if (!g) return;
    const dx = ((e.clientX - g.x0) / scale) * 10;
    const dy = ((e.clientY - g.y0) / scale) * 10;
    const o = g.orig;
    if (g.mode === 'move') update(g.id, { x: clamp(snap(o.x + dx), 0, tpl.width - o.w), y: clamp(snap(o.y + dy), 0, tpl.height - o.h) });
    else update(g.id, { w: clamp(snap(o.w + dx), LABEL_LIMITS.minBox, tpl.width - o.x), h: clamp(snap(o.h + dy), LABEL_LIMITS.minBox, tpl.height - o.y) });
  };
  const key = (e: ReactKeyboardEvent) => {
    if (!selected) return;
    const step = e.shiftKey ? 20 : SNAP;
    const arrows: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const a = arrows[e.key];
    if (a) {
      e.preventDefault();
      update(selected.id, { x: clamp(selected.x + a[0], 0, tpl.width - selected.w), y: clamp(selected.y + a[1], 0, tpl.height - selected.h) });
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      remove(selected.id);
    }
  };

  const save = () =>
    act(async () => {
      const saved = await call<LabelTemplate>('labels.saveTemplate', { template: tpl });
      await refresh();
      onSaved(saved);
    }, t('common.saved'));

  const aligns: LabelAlign[] = fmt.lang === 'ar' ? ['right', 'center', 'left'] : ['left', 'center', 'right'];
  const isText = selected && selected.field !== 'barcode' && selected.field !== 'qr';

  return (
    <Dialog
      title={t('labels.designer')}
      subtitle={<SizeText template={tpl} />}
      icon="tag"
      size="xl"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>{t('common.cancel')}</button>
          <button className="btn btn-primary min-w-28" disabled={!tpl.name.trim()} onClick={() => void save()}><Icon name="check" />{t('common.save')}</button>
        </>
      }
    >
      <div className="grid grid-cols-[300px_1fr] items-start gap-5">
        {/* Panel */}
        <div className="space-y-5">
          <Field label={t('labels.name')}><input className="input" value={tpl.name} maxLength={60} onChange={(e) => setTpl({ ...tpl, name: e.target.value })} /></Field>

          <div>
            <span className="label">{t('labels.size')}</span>
            <div className="mb-2 flex flex-wrap gap-1.5">
              {LABEL_SIZE_PRESETS.map(([w, h]) => (
                <button key={`${w}x${h}`} className={`btn btn-sm num ${tpl.width === w && tpl.height === h ? '!border-brand-500 !bg-brand-50 !text-brand-700' : ''}`} onClick={() => resize(w, h)}>{w / 10}×{h / 10}</button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <MmInput label={t('labels.width')} value={tpl.width} onCommit={(v) => resize(v, tpl.height)} />
              <MmInput label={t('labels.height')} value={tpl.height} onCommit={(v) => resize(tpl.width, v)} />
            </div>
          </div>

          <div>
            <span className="label">{t('labels.add')}</span>
            <div className="grid grid-cols-2 gap-1.5">
              {LABEL_FIELDS.map((f) => (
                <button key={f} className="btn btn-sm justify-start" onClick={() => add(f)}><Icon name={f === 'barcode' ? 'scan' : f === 'qr' ? 'grid' : f === 'price' ? 'tag' : 'plus'} />{fieldName(f)}</button>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-ink-150 p-3">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-[13px] font-bold text-ink-700">{selected ? fieldName(selected.field) : t('labels.properties')}</span>
              {selected && <button className="btn btn-ghost btn-sm btn-icon hover:!text-red-600" aria-label={t('labels.removeElement')} title={t('labels.removeElement')} onClick={() => remove(selected.id)}><Icon name="trash" /></button>}
            </div>
            {!selected ? <p className="text-xs text-ink-500">{t('labels.noSelection')}</p> : (
              <div className="space-y-3">
                {selected.field === 'customText' && <Field label={t('labels.text')}><input className="input input-sm" maxLength={200} value={selected.text ?? ''} onChange={(e) => update(selected.id, { text: e.target.value })} /></Field>}
                {selected.field === 'price' && (
                  <Field label={t('labels.priceLevel')}>
                    <select className="input input-sm" value={selected.priceLevelId ?? ''} onChange={(e) => update(selected.id, { priceLevelId: e.target.value || null })}>
                      <option value="">{t('labels.defaultLevel')}</option>
                      {levels.map((l) => <option key={l.id} value={l.id}>{levelName(l)}</option>)}
                    </select>
                  </Field>
                )}
                {isText && <Field label={t('labels.prefix')}><input className="input input-sm" maxLength={60} placeholder={t('labels.prefixHint')} value={selected.prefix} onChange={(e) => update(selected.id, { prefix: e.target.value })} /></Field>}
                {selected.field === 'barcode' && <Check label={t('labels.showDigits')} checked={!!selected.showDigits} onChange={(v) => update(selected.id, { showDigits: v })} />}
                {tooWide(selected) && <Callout tone="amber">{t('labels.barcodeTooLong')}</Callout>}
                {qrTooSmall(selected) && <Callout tone="amber">{t('labels.qrTooSmall')}</Callout>}
                {selected.field !== 'qr' && <div className="grid grid-cols-2 gap-2">
                  <Field label={t('labels.fontSize')}>
                    <input className="input input-sm num text-center" type="number" min={LABEL_LIMITS.minFont} max={LABEL_LIMITS.maxFont} value={selected.fontPt} onChange={(e) => update(selected.id, { fontPt: clamp(Math.trunc(Number(e.target.value) || LABEL_LIMITS.minFont), LABEL_LIMITS.minFont, LABEL_LIMITS.maxFont) })} />
                  </Field>
                  <div className="flex items-end pb-2"><Check label={t('labels.bold')} checked={selected.bold} onChange={(v) => update(selected.id, { bold: v })} /></div>
                </div>}
                <div>
                  <span className="label">{t('labels.align')}</span>
                  <Segmented size="sm" className="w-full" value={selected.align} onChange={(v) => update(selected.id, { align: v })} options={aligns.map((a) => [a, t(`labels.${a}`)])} />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <MmInput label={t('labels.x')} value={selected.x} onCommit={(v) => update(selected.id, { x: clamp(v, 0, tpl.width - selected.w) })} />
                  <MmInput label={t('labels.y')} value={selected.y} onCommit={(v) => update(selected.id, { y: clamp(v, 0, tpl.height - selected.h) })} />
                  <MmInput label={t('labels.w')} value={selected.w} onCommit={(v) => update(selected.id, { w: clamp(v, LABEL_LIMITS.minBox, tpl.width - selected.x) })} />
                  <MmInput label={t('labels.h')} value={selected.h} onCommit={(v) => update(selected.id, { h: clamp(v, LABEL_LIMITS.minBox, tpl.height - selected.y) })} />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Canvas */}
        <div className="min-w-0 space-y-3">
          <div className="flex items-end gap-2">
            <div className="min-w-0 flex-1">
              <span className="label">{t('labels.previewWith')}: <b className="text-ink-800">{data ? (fmt.lang === 'en' && data.nameEn ? data.nameEn : data.nameAr) : t('labels.sample')}</b></span>
              <ItemSearch placeholder={t('catalog.searchPlaceholder')} onPick={(h) => setItem({ itemId: h.itemId, unitId: h.unitId ?? null })} />
            </div>
            {item && <button className="btn" onClick={() => setItem(null)}>{t('labels.sample')}</button>}
          </div>
          <div className="grid min-h-[480px] place-items-center rounded-xl bg-ink-50 p-6 ring-1 ring-ink-100">
            <style>{labelCss('.lbl-canvas')}</style>
            <div
              ref={canvas}
              dir="ltr"
              tabIndex={0}
              className="relative bg-white shadow-[0_2px_8px_rgba(0,0,0,0.12),0_0_0_1px_rgba(0,0,0,0.08)] outline-none"
              style={{ width: px(tpl.width), height: px(tpl.height) }}
              onPointerMove={move}
              onPointerUp={() => (drag.current = null)}
              onPointerCancel={() => (drag.current = null)}
              onPointerDown={() => setSel(null)}
              onKeyDown={key}
            >
              <div className="lbl-canvas pointer-events-none absolute origin-top-left" style={{ left: 0, top: 0, transform: `scale(${scale / (96 / 25.4)})` }} dangerouslySetInnerHTML={{ __html: html }} />
              <div
                className="pointer-events-none absolute inset-0"
                style={{
                  backgroundImage: 'linear-gradient(to right, rgba(16,24,40,0.10) 1px, transparent 1px), linear-gradient(to bottom, rgba(16,24,40,0.10) 1px, transparent 1px), linear-gradient(to right, rgba(16,24,40,0.04) 1px, transparent 1px), linear-gradient(to bottom, rgba(16,24,40,0.04) 1px, transparent 1px)',
                  backgroundSize: `${scale * 5}px ${scale * 5}px, ${scale * 5}px ${scale * 5}px, ${scale}px ${scale}px, ${scale}px ${scale}px`,
                }}
              />
              {tpl.elements.map((el) => {
                const on = el.id === sel;
                const bad = tooWide(el) || qrTooSmall(el);
                return (
                  <div
                    key={el.id}
                    className={`absolute cursor-move rounded-[2px] ${on ? 'outline-2 outline-brand-500' : bad ? 'outline-2 outline-dashed outline-amber-500' : 'outline-1 outline-dashed outline-ink-300 hover:outline-brand-400'} outline`}
                    style={{ left: px(el.x), top: px(el.y), width: px(el.w), height: px(el.h) }}
                    onPointerDown={(e) => down(e, el, 'move')}
                  >
                    {on && <span className="pointer-events-none absolute -top-5 start-0 whitespace-nowrap rounded bg-brand-600 px-1.5 text-[10px] leading-4 text-white">{fieldName(el.field)}</span>}
                    {on && <span className="absolute -bottom-1.5 -end-1.5 size-3 cursor-nwse-resize rounded-sm border-2 border-white bg-brand-600 shadow" onPointerDown={(e) => down(e, el, 'resize')} />}
                  </div>
                );
              })}
            </div>
          </div>
          <p className="text-xs text-ink-500">{tpl.elements.length === 0 ? t('labels.emptySticker') : t('labels.addHint')}</p>
        </div>
      </div>
    </Dialog>
  );
}
