'use client';
import React, { useMemo, useState } from 'react';
import { STAGE, PLATFORM, addDays, dayLabel, dayNumber, monthShort, mondayOf, currentStep, isWorking, stepLabel, stepOwner, CONTENT_TYPE_LABEL, type ContentItem } from '@/lib/content';
import { AlertChip, Glyph, PlatformTags, WhereChips } from './ContentBits';

const chipLabel = (i: ContentItem) => `${i.clientCode || i.clientName} · ${i.title}`;

// Month-style grid for the window (weeks run Monday-Sunday). A chip's left edge carries the stage colour, its text the platform and
// the client; a "!" and the accessible name carry any alert. Days outside the window stay empty (and dimmed) on purpose.
export function CalendarGrid({ items, from, days, today, onOpen }: { items: ContentItem[]; from: string; days: number; today: string; onOpen: (i: ContentItem) => void }) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const last = addDays(from, days - 1);
  const weeks = useMemo(() => {
    const start = mondayOf(from), out: string[][] = [];
    for (let d = start; d <= last; d = addDays(d, 7)) out.push(Array.from({ length: 7 }, (_, i) => addDays(d, i)));
    return out;
  }, [from, last]);
  const byDay = useMemo(() => {
    const m = new Map<string, ContentItem[]>();
    for (const i of items) (m.get(i.plannedDate) ?? m.set(i.plannedDate, []).get(i.plannedDate)!).push(i);
    return m;
  }, [items]);

  return (
    <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Calendar grid, scrolls sideways on small screens">
      <div className="min-w-[760px]">
        <div className="grid grid-cols-7 border-b border-[var(--c-border)] text-meta font-medium text-[var(--c-text-2)]" aria-hidden>
          {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => <div key={d} className="px-2 py-1.5">{d}</div>)}
        </div>
        {weeks.map(week => (
          <div key={week[0]} className="grid grid-cols-7">
            {week.map(d => {
              const inWindow = d >= from && d <= last;
              const list = inWindow ? byDay.get(d) ?? [] : [];
              const open = expanded[d];
              const shown = open ? list : list.slice(0, 3);
              const isToday = d === today;
              return (
                <div key={d} aria-label={dayLabel(d)} className={`min-h-[6.5rem] border-b border-r border-[var(--c-border)] p-1.5 ${inWindow ? '' : 'bg-[var(--c-surface-2)] opacity-50'} ${isToday ? 'bg-[color-mix(in_srgb,var(--c-primary)_6%,transparent)]' : ''}`}>
                  <div className="mb-1 flex items-center justify-between">
                    <span aria-current={isToday ? 'date' : undefined} className={`inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-meta font-semibold tabular ${isToday ? 'bg-[var(--c-primary)] text-[var(--c-primary-ink)]' : 'text-[var(--c-text-2)]'}`}>
                      {dayNumber(d) === 1 || d === from ? `${dayNumber(d)} ${monthShort(d)}` : dayNumber(d)}
                    </span>
                    {list.length > 0 && <span className="text-[12px] tabular text-[var(--c-text-3)]">{list.length}</span>}
                  </div>
                  <ul className="flex flex-col gap-1">
                    {shown.map(i => (
                      <li key={i.id}>
                        <button type="button" onClick={() => onOpen(i)} title={`${i.clientName} · ${i.title} · ${STAGE[i.stage].label}${i.alert ? ' · needs attention' : ''}`}
                          aria-label={`${i.title}, ${i.clientName}, ${PLATFORM[i.platform].label}, ${STAGE[i.stage].label}${i.alert ? ', needs attention' : ''}`}
                          className="flex w-full items-center gap-1 rounded-[6px] border border-[var(--c-border)] bg-[var(--c-surface)] py-0.5 pl-1.5 pr-1 text-left text-[12px] leading-4 text-[var(--c-text)] transition-colors duration-[var(--dur-fast)] hover:bg-[var(--c-hover)]"
                          style={{ borderLeft: `3px solid ${STAGE[i.stage].color}` }}>
                          <span aria-hidden className="shrink-0 font-bold" style={{ color: PLATFORM[i.platform].color }}>{PLATFORM[i.platform].short}</span>
                          <span className="min-w-0 flex-1 truncate">{chipLabel(i)}</span>
                          {i.alert && <span aria-hidden className="shrink-0 font-bold text-[var(--c-error)]">!</span>}
                        </button>
                      </li>
                    ))}
                  </ul>
                  {list.length > 3 && (
                    <button type="button" onClick={() => setExpanded(e => ({ ...e, [d]: !e[d] }))} aria-expanded={!!open} className="mt-1 text-[12px] font-medium text-[var(--c-primary)] hover:underline">
                      {open ? 'Show fewer' : `+${list.length - 3} more`}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

// Agenda: grouped by day, earliest first; open posts from before the window sit on top so nothing missed is buried.
export function AgendaList({ items, from, today, onOpen }: { items: ContentItem[]; from: string; today: string; onOpen: (i: ContentItem) => void }) {
  const groups = useMemo(() => {
    const m = new Map<string, ContentItem[]>();
    for (const i of items) { const k = i.plannedDate < from ? 'earlier' : i.plannedDate; (m.get(k) ?? m.set(k, []).get(k)!).push(i); }
    return [...m.entries()].sort(([a], [b]) => (a === 'earlier' ? -1 : b === 'earlier' ? 1 : a.localeCompare(b)));
  }, [items, from]);
  if (!groups.length) return <p className="py-8 text-center text-body text-[var(--c-text-2)]">No posts match these filters.</p>;
  return (
    <div className="flex flex-col gap-5">
      {groups.map(([key, list]) => (
        <section key={key} aria-labelledby={`agenda-${key}`}>
          <h3 id={`agenda-${key}`} className="mb-2 flex items-baseline gap-2 text-label font-semibold text-[var(--c-text)]">
            {key === 'earlier' ? 'Earlier - still open' : dayLabel(key)}
            {key === today && <span className="rounded-full bg-[var(--c-primary)] px-2 text-[12px] font-semibold text-[var(--c-primary-ink)]">Today</span>}
            <span className="text-meta font-normal text-[var(--c-text-3)] tabular">{list.length} post{list.length === 1 ? '' : 's'}</span>
          </h3>
          <ul className="flex flex-col gap-1.5">
            {list.map(i => (
              <li key={i.id}>
                <button type="button" onClick={() => onOpen(i)} className="flex w-full flex-wrap items-center gap-x-3 gap-y-1.5 rounded-[var(--radius-control)] border border-[var(--c-border)] bg-[var(--c-surface)] px-3 py-2.5 text-left transition-colors duration-[var(--dur-fast)] hover:bg-[var(--c-hover)]"
                  style={{ borderLeft: `3px solid ${STAGE[i.stage].color}` }}>
                  <PlatformTags item={i} />
                  <span className="min-w-0 flex-1 basis-48">
                    <span className="block truncate text-body font-medium text-[var(--c-text)]">{i.title}</span>
                    <span className="block truncate text-meta text-[var(--c-text-3)]">{i.clientName}{i.branchName ? `, ${i.branchName}` : ''} · {CONTENT_TYPE_LABEL[i.contentType]}{key === 'earlier' ? ` · planned ${dayLabel(i.plannedDate)}` : ''}</span>
                  </span>
                  <span className="flex flex-wrap items-center gap-1.5"><WhereChips item={i} /><AlertChip alert={i.alert} /></span>
                  <span className="hidden basis-40 text-meta text-[var(--c-text-2)] md:block">
                    {i.creatorName ? <span className="block truncate">Makes: {i.creatorName}</span> : <span className="block text-[var(--c-text-3)]">No creator named</span>}
                    {i.publisherName && <span className="block truncate">Posts: {i.publisherName}</span>}
                  </span>
                  <span className="flex items-center gap-2.5 text-meta tabular text-[var(--c-text-3)]">
                    {i.assetCount > 0 && <span className="inline-flex items-center gap-0.5" title={`${i.assetCount} linked document${i.assetCount === 1 ? '' : 's'} / creative${i.assetCount === 1 ? '' : 's'}`}><Glyph name="attach_file" />{i.assetCount}</span>}
                    {i.revisionCount > 0 && <span className="inline-flex items-center gap-0.5" title={`${i.revisionCount} revision${i.revisionCount === 1 ? '' : 's'} requested`}><Glyph name="undo" />{i.revisionCount}</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

const COLUMNS: { key: string; label: string; has: (i: ContentItem) => boolean }[] = [
  { key: 'idea', label: 'Idea and brief', has: i => i.stage === 'planned' },
  ...([['script', 'Script or copy'], ['design', 'Design or shoot'], ['editing', 'Editing']] as const).map(([k, label]) => ({ key: k, label, has: (i: ContentItem) => isWorking(i.stage) && currentStep(i) === k })),
  { key: 'internal', label: 'Internal review', has: i => i.stage === 'awaiting_approval' && currentStep(i) !== 'client_approval' },
  { key: 'client', label: 'Client approval', has: i => i.stage === 'awaiting_approval' && currentStep(i) === 'client_approval' },
  { key: 'approved', label: 'Approved', has: i => i.stage === 'approved' }, { key: 'scheduled', label: 'Scheduled', has: i => i.stage === 'scheduled' }, { key: 'published', label: 'Published', has: i => i.stage === 'published' },
];
const personNow = (i: ContentItem) => {
  const s = currentStep(i);
  if (i.stage === 'awaiting_approval') return s === 'client_approval' ? 'With the client' : i.approverName ?? 'No approver named';
  if (i.stage === 'approved' || i.stage === 'scheduled') return i.publisherName ?? 'Nobody named to post it';
  if (i.stage === 'published') return i.publishedConfirmedByName ? `Confirmed by ${i.publishedConfirmedByName}` : '';
  const id = isWorking(i.stage) && s ? stepOwner(i, s) : i.creatorId;
  return [[i.writerId, i.writerName], [i.shooterId, i.shooterName], [i.creatorId, i.creatorName]].find(([x]) => x && x === id)?.[1] ?? 'Nobody assigned';
};

/** The production pipeline: one column per step, cards in order of their publishing day. Cards are moved from the post itself, where the reason and proof are asked for. */
export function Pipeline({ items, onOpen }: { items: ContentItem[]; onOpen: (i: ContentItem) => void }) {
  const [all, setAll] = useState<Record<string, boolean>>({});
  return (
    <div className="overflow-x-auto pb-2" tabIndex={0} role="region" aria-label="Production pipeline, scrolls sideways">
      <div className="grid min-w-[1720px] grid-cols-9 gap-2.5">
        {COLUMNS.map(c => {
          const list = items.filter(c.has), shown = all[c.key] ? list : list.slice(0, 8);
          return (
            <section key={c.key} aria-label={`${c.label}, ${list.length}`} className="min-w-0 rounded-[12px] bg-[var(--c-surface-2)] p-2">
              <h3 className="flex items-baseline justify-between px-1 pb-2 text-label font-semibold text-[var(--c-text)]">{c.label}<span className="tabular font-normal text-[var(--c-text-2)]">{list.length}</span></h3>
              <ul className="flex flex-col gap-1.5">
                {shown.map(i => (
                  <li key={i.id}>
                    <button type="button" onClick={() => onOpen(i)} className="flex w-full flex-col gap-1 rounded-[10px] bg-[var(--c-surface)] p-2.5 text-left hover:bg-[var(--c-hover)]" style={{ borderLeft: `3px solid ${STAGE[i.stage].color}` }}>
                      <span className="text-label font-medium leading-[18px] text-[var(--c-text)] [overflow-wrap:anywhere]">{i.title}</span>
                      <span className="text-meta text-[var(--c-text-2)] [overflow-wrap:anywhere]">{i.clientName}{i.branchName ? `, ${i.branchName}` : ''}</span>
                      <span className="flex flex-wrap items-center justify-between gap-1"><PlatformTags item={i} /><span className="text-meta tabular text-[var(--c-text-2)]">{dayNumber(i.plannedDate)} {monthShort(i.plannedDate)}</span></span>
                      <span className="text-meta text-[var(--c-text-2)] [overflow-wrap:anywhere]">{personNow(i)}</span>
                      {(i.alert || i.blockedReason || i.stage === 'changes_requested' || i.stage === 'rejected') && <span className="flex flex-wrap items-center gap-1"><AlertChip alert={i.alert} />{(i.blockedReason || i.stage !== 'in_production') && isWorking(i.stage) && <WhereChips item={i} />}</span>}
                    </button>
                  </li>))}
                {!list.length && <li className="px-1 pb-1 text-meta text-[var(--c-text-2)]">Nothing here</li>}
              </ul>
              {list.length > 8 && <button type="button" className="link-btn mt-2 px-1" onClick={() => setAll(a => ({ ...a, [c.key]: !a[c.key] }))}>{all[c.key] ? 'Show fewer' : `Show ${list.length - 8} more`}</button>}
            </section>);
        })}
      </div>
    </div>
  );
}
