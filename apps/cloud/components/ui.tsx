/**
 * The till's building blocks (apps/desktop/src/renderer/src/components/ui.tsx), same markup and
 * classes from @azizpos/ui, so the dashboard looks like the POS (DECISIONS T75). Server-safe: no hooks.
 */
import type { ReactNode } from 'react';
import Link from 'next/link';
import { Icon, type IconName } from '@azizpos/ui/icons';

const TONES = {
  neutral: 'bg-ink-100 text-ink-600',
  brand: 'bg-brand-50 text-brand-700',
  green: 'bg-emerald-50 text-emerald-700',
  amber: 'bg-amber-50 text-amber-800',
  red: 'bg-red-50 text-red-700',
  blue: 'bg-sky-50 text-sky-700',
} as const;
export type Tone = keyof typeof TONES;

export function Badge({ tone = 'neutral', children, icon, dot }: { tone?: Tone; children: ReactNode; icon?: IconName; dot?: boolean }) {
  return (
    <span className={`badge ${TONES[tone]}`}>
      {dot && <span className="size-1.5 rounded-full bg-current" />}
      {icon && <Icon name={icon} className="size-3.5" />}
      {children}
    </span>
  );
}

export function Stat({ label, value, sub, tone, icon }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'default' | 'good' | 'bad' | 'brand'; icon?: IconName }) {
  const color = tone === 'good' ? 'text-emerald-700' : tone === 'bad' ? 'text-red-700' : tone === 'brand' ? 'text-brand-700' : 'text-ink-900';
  return (
    <div className="rounded-xl border border-ink-150 bg-white px-4 py-3.5 shadow-card">
      <div className="flex items-center gap-2 text-xs font-semibold text-ink-500">
        {icon && <Icon name={icon} className="size-3.5" />}
        {label}
      </div>
      <div className={`num mt-1.5 text-start text-xl font-bold ${color}`}>{value}</div>
      {sub && <div className="mt-0.5 text-xs text-ink-500">{sub}</div>}
    </div>
  );
}

/** A titled card. */
export function Section({ title, sub, icon, actions, children, className, flush }: { title?: ReactNode; sub?: ReactNode; icon?: IconName; actions?: ReactNode; children: ReactNode; className?: string; flush?: boolean }) {
  return (
    <section className={`${flush ? 'card-flush' : 'card'} ${className ?? ''}`}>
      {(title || actions) && (
        <div className={`flex items-start gap-3 ${flush ? 'border-b border-ink-100 px-4 py-3.5 sm:px-5 sm:py-4' : 'mb-4'}`}>
          {icon && <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-ink-100 text-ink-600"><Icon name={icon} /></span>}
          <div className="min-w-0 flex-1">
            {title && <h3 className="card-title">{title}</h3>}
            {sub && <div className="card-sub">{sub}</div>}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export function Empty({ text, icon = 'inbox', hint }: { text: string; icon?: IconName; hint?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
      <span className="mb-1 grid size-12 place-items-center rounded-2xl bg-ink-100 text-ink-400"><Icon name={icon} className="size-6" /></span>
      <div className="text-[14px] font-semibold text-ink-700">{text}</div>
      {hint && <div className="max-w-sm text-[13px] text-ink-500">{hint}</div>}
    </div>
  );
}

export function Callout({ tone = 'amber', icon = 'alert', children }: { tone?: 'amber' | 'red' | 'blue' | 'brand'; icon?: IconName; children: ReactNode }) {
  const c = { amber: 'border-amber-200 bg-amber-50 text-amber-900', red: 'border-red-200 bg-red-50 text-red-800', blue: 'border-sky-200 bg-sky-50 text-sky-900', brand: 'border-brand-200 bg-brand-50 text-brand-900' }[tone];
  return (
    <div className={`flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-[13px] ${c}`}>
      <Icon name={icon} className="mt-0.5 size-4" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/** A tappable row (phone lists): title and sub on the start side, a value on the end side. */
export function RowLink({ href, title, sub, end, endSub, icon }: { href: string; title: ReactNode; sub?: ReactNode; end?: ReactNode; endSub?: ReactNode; icon?: IconName }) {
  return (
    <Link href={href} className="flex items-center gap-3 border-b border-ink-100 px-4 py-3 last:border-b-0 hover:bg-ink-25 active:bg-ink-50 sm:px-5">
      {icon && <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-ink-100 text-ink-500"><Icon name={icon} /></span>}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-semibold text-ink-900">{title}</span>
        {sub && <span className="block truncate text-xs text-ink-500">{sub}</span>}
      </span>
      {(end || endSub) && (
        <span className="shrink-0 text-end">
          {end && <span className="num block text-[14px] font-bold text-ink-900">{end}</span>}
          {endSub && <span className="block text-xs text-ink-500">{endSub}</span>}
        </span>
      )}
      {/* Forward: the chevron flips in right-to-left pages. */}
      <Icon name="chevronRight" className="size-4 text-ink-300" />
    </Link>
  );
}

/** Page title row (the till's header, inside the page on phones). */
export function PageTitle({ title, sub, back, actions }: { title: ReactNode; sub?: ReactNode; back?: { href: string; label: string }; actions?: ReactNode }) {
  return (
    <div className="mb-4 flex items-start gap-3">
      {back && (
        <Link href={back.href} className="btn btn-icon btn-ghost -ms-2" aria-label={back.label}>
          <Icon name="chevronLeft" className="size-5" />
        </Link>
      )}
      <div className="min-w-0 flex-1">
        <h1 className="text-[19px] font-bold text-ink-900">{title}</h1>
        {sub && <div className="mt-0.5 text-[13px] text-ink-500">{sub}</div>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}
