'use client';

import { TableBox } from '@/components/hr/shared';
import KpiCard from '@/components/ui/KpiCard';
import Panel from '@/components/ui/Panel';
import { plural } from '@/lib/format';
import { monthName } from '@/lib/hr';
import { LOST, SERVICE, share, SOURCE, STAGE, worth, type MonthFigures, type Sales } from '@/lib/sales';

const against = (m: MonthFigures) => { const t = m.target; if (!t) return 'No target'; return [t.wins != null && `${m.won} of ${plural(t.wins, 'client')}`, t.oneTime != null && `projects ${pct(m.value?.oneTime, t.oneTime)}`, t.monthly != null && `monthly fees ${pct(m.value?.monthly, t.monthly)}`].filter(Boolean).join(', '); };
const pct = (got: number | null | undefined, want: number) => (!want ? 'no target' : `${Math.round(((got ?? 0) / want) * 100)}%`);
/** Counts come from recorded prospects. Amounts are on the page only for people the server sends them to, and prospects without an amount are counted, not guessed. */
export default function SalesFigures({ d }: { d: Sales }) {
  const r = d.report, open = r.stages.reduce((n, s) => n + s.count, 0), top = Math.max(1, ...r.stages.map(s => s.count)), now = r.months.at(-1)!, period = `Decided in the last ${plural(r.months.length, 'month')}`;
  const shares = (title: string, id: string, words: Record<string, string>, rows: Sales['report']['bySource']) => <Panel id={id} title={title}>{!rows.length ? <p className="text-text-2">Nothing recorded yet.</p> : <TableBox label={title}><table className="ws-table"><thead><tr><th scope="col">{title.replace('By ', '').replace(/^./, c => c.toUpperCase())}</th><th scope="col">Open now</th><th scope="col">Won</th></tr></thead><tbody>{rows.map(x => <tr key={x.key}><td>{words[x.key]}</td><td className="tabular">{x.open}</td><td className="tabular">{share(x.won, x.decided)}</td></tr>)}</tbody></table></TableBox>}</Panel>;
  return <>
    <div className="grid grid-cols-2 gap-[18px] lg:grid-cols-4"><KpiCard label="Open prospects" value={open} hint={d.rights.value ? undefined : 'The ones you can see'} /><KpiCard label="Won this month" value={now.won} hint={now.target?.wins != null ? `Target: ${now.target.wins}` : undefined} tone="success" /><KpiCard label="Won of all decided" value={r.total.decided ? `${r.total.won} of ${r.total.decided}` : null} hint={period} /><KpiCard label="Days to a win" value={r.daysToWin} hint={r.daysToWin === null ? 'No win in this period' : 'On average, from the first entry'} /></div>
    <Panel id="stages" title="Open prospects by stage"><ol className="grid gap-3">{r.stages.map(s => <li key={s.stage} className="grid grid-cols-[6.5rem_1fr] items-center gap-3 sm:grid-cols-[8rem_1fr_16rem]"><span>{STAGE[s.stage]}</span><span className="flex items-center gap-2"><span aria-hidden className="h-3 rounded-full bg-primary" style={{ width: `${(s.count / top) * 80}%`, minWidth: s.count ? 6 : 0 }} /><b className="tabular font-medium">{s.count}</b></span>{s.value && <small className="col-start-2 text-label text-text-2 sm:col-start-3">{s.count ? [worth(s.value), s.value.without > 0 && `${s.value.without} without an amount`].filter(Boolean).join(', ') : ''}</small>}</li>)}</ol></Panel>
    <Panel id="months" title="Month by month" subtitle="A prospect entered twice does not count.">{<TableBox label="Month by month"><table className="ws-table"><thead><tr><th scope="col">Month</th><th scope="col">Added</th><th scope="col">Won</th><th scope="col">Lost</th>{d.rights.value && <><th scope="col">Worth of the wins</th><th scope="col">Against the target</th></>}</tr></thead><tbody>{[...r.months].reverse().map(m => <tr key={m.month}><td className="whitespace-nowrap">{monthName(m.month)}</td><td className="tabular">{m.added}</td><td className="tabular">{m.won}</td><td className="tabular">{m.lost}</td>{m.value && <><td className="tabular">{m.won ? [worth(m.value) ?? 'Not recorded', m.value.without > 0 && worth(m.value) && `${m.value.without} without an amount`].filter(Boolean).join(', ') : 'No win'}</td><td className="tabular">{against(m)}</td></>}</tr>)}</tbody></table></TableBox>}</Panel>
    <div className="grid grid-cols-1 gap-[18px] lg:grid-cols-2">{shares('By service', 'by-service', SERVICE, r.byService)}{shares('By source', 'by-source', SOURCE, r.bySource)}</div>
    {r.lostBy.length > 0 && <Panel id="lost" title="Why prospects were lost" subtitle={period}><ul className="flex flex-wrap gap-x-6 gap-y-2">{r.lostBy.map(x => <li key={x.key}>{LOST[x.key]}: <b className="tabular font-medium">{x.count}</b></li>)}</ul></Panel>}
  </>;
}
