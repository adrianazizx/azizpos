import type { Metadata } from 'next';
import { Icon } from '@azizpos/ui/icons';
import { itemIdFromPriceCheck } from '@azizpos/core';
import { getLang, fill, t } from '@/lib/i18n';
import { getPool } from '@/lib/db';
import { publicPrice, shopSettings } from '@/lib/queries';
import { unitPrice } from '@/lib/format';

/** Every scan reads the rate in force now. */
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'السعر', robots: { index: false, follow: false } };

/**
 * The customer price check (DECISIONS T79): a shelf label's QR code opens this page, with no
 * login. It shows the item's retail price for its base unit in SYP only, as the till charges it
 * today. Nothing else: no USD, cost, stock or code.
 */
export default async function PriceCheck({ params }: { params: Promise<{ slug: string }> }) {
  const lang = await getLang();
  const d = t(lang);
  const { slug } = await params;
  const itemId = itemIdFromPriceCheck(decodeURIComponent(slug));
  const db = getPool();
  const [shop, p] = await Promise.all([shopSettings(db), itemId ? publicPrice(db, itemId, Date.now()) : Promise.resolve({ status: 'missing' as const })]);

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-ink-50 px-5 py-10">
      <div className="flex items-center gap-2.5">
        <span className="grid size-10 place-items-center rounded-xl bg-brand-500 text-white shadow-[inset_0_-2px_0_rgb(0_0_0/0.15)]"><Icon name="store" className="size-5" /></span>
        <span className="text-[17px] font-bold text-ink-900">{shop.name || d.app}</span>
      </div>
      <section className="w-full max-w-sm rounded-2xl border border-ink-150 bg-white px-6 py-8 text-center shadow-card">
        {p.status === 'missing' ? (
          <p className="text-[16px] font-semibold text-ink-700" data-testid="price-missing">{d.itemUnavailable}</p>
        ) : (
          <>
            <h1 className="text-[20px] font-bold leading-snug text-ink-900">{p.nameAr}</h1>
            {p.status === 'ok' ? (
              <>
                <div className="mt-6 text-[13px] font-semibold text-ink-500">{d.customerPrice}</div>
                <div className="num mt-1 text-[38px] font-bold leading-tight text-brand-700" data-testid="price-syp">{unitPrice('SYP', p.syp.e4, shop.sypUnit, lang)}</div>
                <div className="mt-1 text-[13px] text-ink-500">{fill(d.perUnit, { unit: p.unitAr })}</div>
                {p.doubt && <p className="mt-4 rounded-lg bg-amber-50 px-3 py-2.5 text-[13.5px] font-semibold text-amber-900" data-testid="price-doubt">{d.priceDoubt}</p>}
              </>
            ) : (
              <p className="mt-6 text-[15px] font-semibold text-ink-700" data-testid="price-none">{d.askCashier}</p>
            )}
          </>
        )}
      </section>
    </main>
  );
}
