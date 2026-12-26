import React from 'react';
import Link from 'next/link';
import type { ChipTone } from './StatusChip';

const ACCENT: Record<ChipTone, string> = {
  neutral: 'var(--c-border-strong)', primary: 'var(--c-primary)', info: 'var(--c-info)',
  success: 'var(--c-success)', warning: 'var(--c-warning)', danger: 'var(--c-error)',
};

// Metric tile: label 13/18, value 30/36 tabular, one line of context, optional deep link and source note.
// `value` of null renders an em dash and the `note` should explain why (never a made-up number).
export default function KpiCard({ label, value, hint, tone = 'neutral', href, source }: {
  label: string; value: string | number | null; hint?: React.ReactNode; tone?: ChipTone; href?: string; source?: string;
}) {
  const body = (
    <>
      <div className="flex items-start gap-2">
        <span aria-hidden className="h-2 w-2 rounded-full shrink-0 mt-[5px]" style={{ background: ACCENT[tone] }} />
        <span className="text-label font-medium text-[var(--c-text-2)] leading-tight">{label}</span>
      </div>
      <p className="mt-2 font-ui text-metric font-semibold tabular text-[var(--c-text)] tracking-[-0.02em]">{value ?? '—'}</p>
      {hint && <p className="mt-0.5 text-meta text-[var(--c-text-3)] leading-snug">{hint}</p>}
    </>
  );
  const cls = 'kpi-card block min-w-0 p-4';
  return href ? (
    <Link href={href} title={source} className={`${cls} transition-[border-color,box-shadow] duration-[var(--dur-fast)] hover:border-[var(--c-border-strong)] hover:shadow-[var(--shadow-glass)]`}>{body}</Link>
  ) : (
    <div title={source} className={cls}>{body}</div>
  );
}
