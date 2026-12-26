import React from 'react';

export type ChipTone = 'neutral' | 'primary' | 'info' | 'success' | 'warning' | 'danger';
const TONE: Record<ChipTone, string> = {
  neutral: 'var(--c-text-2)', primary: 'var(--c-primary)', info: 'var(--c-info)',
  success: 'var(--c-success)', warning: 'var(--c-warning)', danger: 'var(--c-error)',
};

/** One tone per task status, everywhere. */
export const taskStatusTone = (s: string): ChipTone => (({ in_progress: 'primary', in_review: 'info', blocked: 'danger', done: 'success' }) as Record<string, ChipTone>)[s] ?? 'neutral';

// Colour + text + dot: status is never conveyed by colour alone. 12px minimum.
export default function StatusChip({ tone = 'neutral', children, title }: { tone?: ChipTone; children: React.ReactNode; title?: string }) {
  const c = TONE[tone];
  return (
    <span title={title} className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-meta font-medium whitespace-nowrap"
      style={{ color: c, background: `color-mix(in srgb, ${c} 10%, transparent)` }}>
      <span aria-hidden className="h-1.5 w-1.5 rounded-full" style={{ background: c }} />
      {children}
    </span>
  );
}
