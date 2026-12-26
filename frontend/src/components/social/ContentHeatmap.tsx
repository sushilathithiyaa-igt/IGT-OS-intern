'use client';
import React, { useMemo } from 'react';
import { CELL, cellState, addDays, dayLabel, dayNumber, weekdayShort, monthShort, isReady, type ContentItem, type CellState } from '@/lib/content';

export interface HeatClient { id: string; name: string; code: string | null }

// Client x day readiness. Each cell is the worst state of that client's posts on that day, shown as colour + glyph + count
// (never colour alone) and spoken in full by its accessible name. "Earlier" holds posts from before the window that are still open,
// so a missed post cannot fall off the calendar.
export default function ContentHeatmap({ clients, items, from, days, today, onPick }: {
  clients: HeatClient[]; items: ContentItem[]; from: string; days: number; today: string; onPick: (items: ContentItem[], label: string) => void;
}) {
  const dates = useMemo(() => Array.from({ length: days }, (_, i) => addDays(from, i)), [from, days]);
  const index = useMemo(() => {
    const m = new Map<string, ContentItem[]>();
    for (const i of items) { const k = `${i.clientId}|${i.plannedDate < from ? 'earlier' : i.plannedDate}`; (m.get(k) ?? m.set(k, []).get(k)!).push(i); }
    return m;
  }, [items, from]);
  const weekEnd = addDays(today, 6);

  const rows = useMemo(() => clients.map(c => {
    const mine = items.filter(i => i.clientId === c.id);
    const next7 = mine.filter(i => i.plannedDate >= today && i.plannedDate <= weekEnd);
    const attention = mine.some(i => i.alert === 'missed' || i.alert === 'publish_unconfirmed');
    return { c, next7, ready7: next7.filter(i => isReady(i.stage)).length, attention, none: next7.length === 0 };
  }).sort((a, b) => Number(b.attention) - Number(a.attention) || Number(b.none) - Number(a.none) || a.c.name.localeCompare(b.c.name)), [clients, items, today, weekEnd]);

  if (!clients.length) return <p className="py-8 text-center text-body text-[var(--c-text-2)]">No clients match these filters.</p>;

  const cellButton = (state: CellState, list: ContentItem[], label: string, who: string, extra = '') => {
    const t = CELL[state];
    const summary = `${list.length} post${list.length === 1 ? '' : 's'}: ${t.label.split(' (')[0]}`;
    return (
      <button type="button" onClick={() => onPick(list, `${who} · ${label}`)} aria-label={`${who}, ${label}: ${summary}`} title={`${who} · ${label} · ${summary}`}
        className={`mx-auto flex h-8 w-8 items-center justify-center rounded-[8px] text-[12px] font-bold tabular leading-none transition-transform duration-[var(--dur-fast)] hover:scale-110 focus-visible:scale-110 ${extra}`}
        style={{ color: t.color, background: `color-mix(in srgb, ${t.color} 16%, var(--c-surface))`, border: `1.5px solid color-mix(in srgb, ${t.color} 55%, transparent)` }}>
        <span aria-hidden>{t.glyph}{list.length > 1 ? list.length : ''}</span>
      </button>
    );
  };

  return (
    <div>
      <ul aria-label="Heatmap legend" className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-meta text-[var(--c-text-2)]">
        {(Object.keys(CELL) as CellState[]).map(k => (
          <li key={k} className="inline-flex items-center gap-1.5">
            <span aria-hidden className="inline-flex h-5 w-5 items-center justify-center rounded-[6px] text-[12px] font-bold" style={{ color: CELL[k].color, background: `color-mix(in srgb, ${CELL[k].color} 16%, var(--c-surface))`, border: `1.5px solid color-mix(in srgb, ${CELL[k].color} 55%, transparent)` }}>{CELL[k].glyph}</span>
            {CELL[k].label}
          </li>
        ))}
        <li className="inline-flex items-center gap-1.5"><span aria-hidden className="inline-block h-5 w-5 rounded-[6px] border border-dashed border-[var(--c-border-strong)]" />Nothing planned</li>
      </ul>
      <div className="max-h-[32rem] overflow-auto rounded-[var(--radius-control)] border border-[var(--c-border)]" tabIndex={0} role="region" aria-label="Readiness grid, scrolls sideways on small screens">
        <table className="w-max min-w-full border-separate border-spacing-0 text-meta">
          <caption className="sr-only">Content readiness by client and day for the next {days} days; each client row also states how many posts are ready in the next 7 days</caption>
          <thead>
            <tr>
              <th scope="col" className="sticky left-0 top-0 z-[3] min-w-[11rem] max-w-[13rem] border-b border-r border-[var(--c-border)] bg-[var(--c-surface)] px-3 py-2 text-left font-medium text-[var(--c-text-2)]">Client</th>
              <th scope="col" className="sticky top-0 z-[2] min-w-[3rem] border-b border-[var(--c-border)] bg-[var(--c-surface)] px-1 py-2 text-center font-medium text-[var(--c-text-2)]" title="Posts planned before today that are still open">Earlier</th>
              {dates.map((d, i) => {
                const monday = new Date(d + 'T00:00:00Z').getUTCDay() === 1;
                return (
                  <th key={d} scope="col" aria-current={d === today ? 'date' : undefined} title={dayLabel(d)}
                    className={`sticky top-0 z-[2] min-w-[2.5rem] border-b border-[var(--c-border)] bg-[var(--c-surface)] px-0.5 py-1.5 text-center font-medium tabular ${monday ? 'border-l border-l-[var(--c-border-strong)]' : ''} ${d === today ? 'text-[var(--c-primary)]' : 'text-[var(--c-text-2)]'}`}>
                    <span className="block text-[12px] leading-4">{i === 0 || dayNumber(d) === 1 ? monthShort(d) : weekdayShort(d).slice(0, 2)}</span>
                    <span className={`mx-auto mt-0.5 block w-6 rounded-full text-[12px] leading-5 ${d === today ? 'bg-[var(--c-primary)] text-[var(--c-primary-ink)] font-bold' : ''}`}>{dayNumber(d)}</span>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ c, next7, ready7, none }) => {
              const early = index.get(`${c.id}|earlier`) ?? [];
              return (
                <tr key={c.id} className="group">
                  <th scope="row" className="sticky left-0 z-[1] max-w-[12rem] border-b border-r border-[var(--c-border)] bg-[var(--c-surface)] px-3 py-1.5 text-left font-medium text-[var(--c-text)]">
                    <span className="block truncate" title={c.name}>{c.name}</span>
                    {none
                      ? <span className="block text-[12px] font-normal text-[var(--c-warning)]">Nothing planned in 7 days</span>
                      : <span className="block text-[12px] font-normal tabular text-[var(--c-text-3)]"><strong className="font-semibold text-[var(--c-text-2)]">{ready7}</strong> of {next7.length} ready in 7 days</span>}
                  </th>
                  <td className="border-b border-[var(--c-border)] px-1 py-1.5 text-center">
                    {early.length ? cellButton(cellState(early), early, 'earlier, still open', c.name) : <span aria-hidden className="text-[var(--c-text-3)]">·</span>}
                  </td>
                  {dates.map(d => {
                    const list = index.get(`${c.id}|${d}`);
                    const monday = new Date(d + 'T00:00:00Z').getUTCDay() === 1;
                    return (
                      <td key={d} className={`border-b border-[var(--c-border)] px-0.5 py-1.5 text-center ${monday ? 'border-l border-l-[var(--c-border-strong)]' : ''} ${d === today ? 'bg-[color-mix(in_srgb,var(--c-primary)_7%,transparent)]' : ''}`}>
                        {list?.length ? cellButton(cellState(list), list, dayLabel(d), c.name) : <span aria-hidden className="mx-auto block h-8 w-8 rounded-[8px] border border-dashed border-[color-mix(in_srgb,var(--c-border-strong)_60%,transparent)] opacity-60" />}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
