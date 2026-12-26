'use client';
import React from 'react';
import { STAGE, ALERT, PLATFORM, whereText, isWorking, type ContentItem, type Stage, type Platform, type Alert } from '@/lib/content';

const tint = (c: string) => ({ color: c, background: `color-mix(in srgb, ${c} 11%, transparent)`, border: `1px solid color-mix(in srgb, ${c} 30%, transparent)` });

export function Glyph({ name, size = 14 }: { name: string; size?: number }) {
  return <span aria-hidden className="material-symbols-outlined leading-none" style={{ fontSize: size }}>{name}</span>;
}

// Stage: colour + glyph + words (never colour alone). Scheduled (violet) and Published (green) are visually far apart on purpose.
export function StageChip({ stage }: { stage: Stage }) {
  const s = STAGE[stage];
  return (
    <span title={s.hint} className="inline-flex items-center gap-1 rounded-[var(--radius-chip)] px-2 py-0.5 text-meta font-medium whitespace-nowrap" style={tint(s.color)}>
      <Glyph name={s.glyph} />{s.label}
    </span>
  );
}

export function AlertChip({ alert }: { alert: Alert }) {
  if (!alert) return null;
  const a = ALERT[alert];
  return (
    <span title={a.hint} className="inline-flex items-center gap-1 rounded-[var(--radius-chip)] px-2 py-0.5 text-meta font-semibold whitespace-nowrap" style={tint(a.tone)}>
      <Glyph name="priority_high" />{a.label}
    </span>
  );
}

// Platform: a coloured square carrying the abbreviation, so two platforms sharing a hue stay distinguishable by text.
export function PlatformTag({ platform, withName = false }: { platform: Platform; withName?: boolean }) {
  const p = PLATFORM[platform];
  return (
    <span className="inline-flex items-center gap-1.5 text-meta font-medium text-[var(--c-text-2)]">
      <span aria-hidden className="inline-flex h-5 min-w-[1.5rem] items-center justify-center rounded-[6px] px-1 text-[12px] font-bold leading-none" style={tint(p.color)}>{p.short}</span>
      {withName ? p.label : <span className="sr-only">{p.label}</span>}
    </span>
  );
}

/** Where the item is now: the stage chip, plus the step when the stage alone does not say it, plus a blocker. */
export function WhereChips({ item }: { item: ContentItem }) {
  return (
    <>
      <StageChip stage={item.stage} />
      {(isWorking(item.stage) || item.step === 'client_approval') && <span className="text-meta font-medium text-[var(--c-text-2)] whitespace-nowrap">{whereText(item)}</span>}
      {item.blockedReason && <span title={item.blockedReason} className="inline-flex items-center gap-1 rounded-[var(--radius-chip)] px-2 py-0.5 text-meta font-semibold whitespace-nowrap" style={tint('var(--c-error)')}><Glyph name="block" />Blocked</span>}
    </>
  );
}

/** Every platform a post goes to; the ones confirmed live carry a tick. */
export function PlatformTags({ item }: { item: ContentItem }) {
  return <span className="inline-flex flex-wrap items-center gap-1">{item.publications.map(p => (
    <span key={p.platform} className="inline-flex items-center" title={`${PLATFORM[p.platform].label}: ${p.publishedAt ? 'confirmed live' : 'not live yet'}`}><PlatformTag platform={p.platform} />{p.publishedAt && <><Glyph name="check" size={13} /><span className="sr-only">confirmed live</span></>}</span>))}</span>;
}
