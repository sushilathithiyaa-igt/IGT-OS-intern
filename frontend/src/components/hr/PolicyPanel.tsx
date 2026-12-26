'use client';

import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import Panel from '@/components/ui/Panel';
import StatusChip, { type ChipTone } from '@/components/ui/StatusChip';
import { FormDialog, INPUT, Lbl, Loading, PolicyNote } from '@/components/hr/shared';
import { useApp } from '@/contexts/AppContext';
import { shortDate } from '@/lib/format';
import { duration, problem, send } from '@/lib/hr';
import { dayOf } from '@/lib/taskDates';
import { useApi } from '@/lib/useApi';

type V = any; // each rule has its own shape; the server checks it
interface Rule { key: string; group: string; label: string; help: string; value: V; state: 'approved' | 'carried_over' | 'waiting' | 'not_set'; source: string | null; approvedBy: string | null; approvedAt: string | null; proposed?: V; proposedBy?: string; note?: string | null }
const STATE: Record<Rule['state'], [string, ChipTone]> = { approved: ['Approved', 'success'], carried_over: ['Needs confirmation', 'warning'], waiting: ['Waiting for approval', 'warning'], not_set: ['Not decided', 'neutral'] };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEK = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'], NTH = ['1st', '2nd', '3rd', '4th', '5th'];
const code = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^[^a-z]+|_+$/g, '').slice(0, 30) || 'leave';
const YESNO = ['no_record_unpaid', 'count_off_days', 'heads_decide_leave', 'heads_decide_attendance', 'heads_decide_timesheets'];

/** A rule in words. */
function words(key: string, v: V): string[] {
  if (v == null) return [];
  if (YESNO.includes(key)) return [v ? 'Yes' : 'No'];
  if (key === 'grace_minutes') return [v ? `${v} minutes` : 'No grace period'];
  if (key === 'full_day_minutes') return [duration(v)];
  if (key === 'leave_year_start') return [MONTHS[v - 1]];
  if (key === 'leave_tracking_from') return [shortDate(v)];
  if (key === 'weekly_off') return [[...v.days.map((d: number) => WEEK[d]), ...v.saturdays.map((n: number) => `${NTH[n - 1]} Saturday`)].join(', ') || 'None'];
  if (key === 'holidays') return v.length ? v.map((h: V) => `${shortDate(h.date)}: ${h.name}`) : ['None'];
  if (key === 'shifts') return v.length ? v.map((s: V) => `${s.name}: ${s.start} to ${s.end}, ${s.grace} minutes grace`) : ['None'];
  if (key === 'leave_types') return v.map((t: V) => `${t.name}: ${t.paid ? `${t.yearlyDays} paid days a year, credited ${t.accrual === 'monthly' ? 'monthly' : 'yearly'}, ${t.carryMax ? `up to ${t.carryMax} carry forward${t.carryMonths ? ` for ${t.carryMonths} months` : ''}` : 'nothing carries forward'}` : 'unpaid'}${t.active ? '' : ' (switched off)'}`);
  return [String(v)];
}
const START: Record<string, V> = { grace_minutes: 0, weekly_off: { days: [], saturdays: [] }, holidays: [], shifts: [], leave_types: [] };
const NEW: Record<string, () => V> = { holidays: () => ({ date: '', name: '' }), shifts: () => ({ id: `s${Date.now()}`, name: '', start: '', end: '', grace: 0 }), leave_types: () => ({ code: '', name: '', paid: true, yearlyDays: '', accrual: 'yearly', carryMax: 0, carryMonths: null, active: true }) };

/** The input for one rule. Nothing is filled in as a suggestion: an empty rule starts empty. */
function Editor({ k, v, set }: { k: string; v: V; set: (v: V) => void }) {
  if (YESNO.includes(k)) return <fieldset className="flex gap-6 sm:col-span-2"><legend className="sr-only">Answer</legend>{[true, false].map(o => <label key={String(o)} className="flex min-h-11 items-center gap-2"><input type="radio" name="answer" required checked={v === o} onChange={() => set(o)} />{o ? 'Yes' : 'No'}</label>)}</fieldset>;
  if (k === 'work_start' || k === 'work_end') return <Lbl label="Time (India)" wide><input type="time" required className={INPUT} value={v ?? ''} onChange={e => set(e.target.value)} /></Lbl>;
  if (k === 'leave_tracking_from') return <Lbl label="Date" wide><input type="date" required className={INPUT} value={v ?? ''} onChange={e => set(e.target.value)} /></Lbl>;
  if (k === 'leave_year_start') return <Lbl label="Month" wide><select required className={INPUT} value={v ?? ''} onChange={e => set(Number(e.target.value))}><option value="" disabled>Choose</option>{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select></Lbl>;
  if (k === 'grace_minutes' || k === 'full_day_minutes') return <Lbl label="Minutes" wide><input type="number" required min={0} max={960} className={INPUT} value={v ?? ''} onChange={e => set(e.target.value === '' ? null : Number(e.target.value))} /></Lbl>;
  if (k === 'weekly_off') {
    const flip = (part: 'days' | 'saturdays', n: number) => set({ ...v, [part]: v[part].includes(n) ? v[part].filter((x: number) => x !== n) : [...v[part], n].sort() });
    return <div className="grid gap-3 sm:col-span-2"><fieldset><legend className="text-label font-medium text-text-2">Every week</legend><div className="flex flex-wrap gap-x-5">{WEEK.map((d, i) => <label key={d} className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={v.days.includes(i)} onChange={() => flip('days', i)} />{d}</label>)}</div></fieldset>
      {!v.days.includes(6) && <fieldset><legend className="text-label font-medium text-text-2">Only some Saturdays</legend><div className="flex flex-wrap gap-x-5">{NTH.map((d, i) => <label key={d} className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={v.saturdays.includes(i + 1)} onChange={() => flip('saturdays', i + 1)} />{d}</label>)}</div></fieldset>}</div>;
  }
  const put = (i: number, patch: object) => set(v.map((x: V, j: number) => (j === i ? { ...x, ...patch } : x)));
  const text = (i: number, f: string, label: string, type = 'text', extra: object = {}) => <Lbl label={label}><input type={type} required className={INPUT} value={v[i][f] ?? ''} onChange={e => put(i, { [f]: type === 'number' ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value })} {...extra} /></Lbl>;
  return (
    <div className="grid gap-3 sm:col-span-2">
      {!v.length && <p className="text-text-2">Nothing entered. Add {k === 'leave_types' ? 'a leave type' : k === 'shifts' ? 'a shift' : 'a holiday'}{k === 'leave_types' ? '' : ', or send an empty list to say there are none'}.</p>}
      {v.map((x: V, i: number) => <fieldset key={i} className="grid gap-3 rounded-[var(--radius-control)] border border-border p-3 sm:grid-cols-2"><legend className="px-1 text-label font-medium text-text-2">{x.name || `Entry ${i + 1}`}</legend>
        {k === 'holidays' && <>{text(i, 'date', 'Date', 'date')}{text(i, 'name', 'Holiday')}</>}
        {k === 'shifts' && <>{text(i, 'name', 'Shift name')}{text(i, 'grace', 'Grace minutes', 'number', { min: 0, max: 180 })}{text(i, 'start', 'Starts', 'time')}{text(i, 'end', 'Ends', 'time')}</>}
        {k === 'leave_types' && <>{text(i, 'name', 'Name')}
          <Lbl label="Paid"><select className={INPUT} value={x.paid ? 'yes' : 'no'} onChange={e => put(i, e.target.value === 'yes' ? { paid: true } : { paid: false, yearlyDays: 0, carryMax: 0, carryMonths: null })}><option value="yes">Paid leave</option><option value="no">Unpaid leave</option></select></Lbl>
          {x.paid && <>{text(i, 'yearlyDays', 'Days per year', 'number', { min: 0, max: 366, step: 0.5 })}
            <Lbl label="Credited"><select className={INPUT} value={x.accrual} onChange={e => put(i, { accrual: e.target.value })}><option value="yearly">Once, at the start of the leave year</option><option value="monthly">One twelfth each month</option></select></Lbl>
            {text(i, 'carryMax', 'Days that carry forward at most', 'number', { min: 0, max: 366, step: 0.5 })}
            <Lbl label="Carried days are valid for" hint="Months. Empty means the whole year."><input type="number" min={1} max={12} className={INPUT} value={x.carryMonths ?? ''} onChange={e => put(i, { carryMonths: e.target.value === '' ? null : Number(e.target.value) })} /></Lbl></>}
          <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={x.active} onChange={e => put(i, { active: e.target.checked })} />Can be requested</label></>}
        <div className="flex justify-end sm:col-span-2"><button type="button" className="btn-ghost btn-sm" onClick={() => set(v.filter((_: V, j: number) => j !== i))}><Trash2 aria-hidden className="h-4 w-4" />Remove<span className="sr-only"> {x.name || `entry ${i + 1}`}</span></button></div></fieldset>)}
      <div><button type="button" className="btn-secondary btn-sm" onClick={() => set([...v, NEW[k]()])}><Plus aria-hidden className="h-4 w-4" />Add</button></div>
    </div>
  );
}

function RuleDialog({ r, onClose, onDone }: { r: Rule; onClose: () => void; onDone: () => void }) {
  const [v, set] = useState<V>(r.proposed ?? r.value ?? START[r.key] ?? null);
  const ready = () => (r.key !== 'leave_types' ? v : v.reduce((out: V[], t: V) => { let c = t.code || code(t.name), n = 2; while (out.some(x => x.code === c)) c = `${code(t.name).slice(0, 27)}_${n++}`; return [...out, { ...t, code: c }]; }, []));
  return (
    <FormDialog title={r.label} subtitle={r.help} submit="Send for approval" size={['leave_types', 'shifts', 'holidays'].includes(r.key) ? 'lg' : 'md'} onClose={onClose} onSend={async f => { await send(`/api/hr/policies/${r.key}`, { value: ready(), note: f.get('note') }, 'PUT'); onDone(); }}>
      <Editor k={r.key} v={v} set={set} />
      <Lbl label="Where does this rule come from? (optional)" wide><input name="note" maxLength={1000} defaultValue={r.note ?? ''} placeholder="Employee handbook, page 4" className={INPUT} /></Lbl>
    </FormDialog>
  );
}

/** The company's rules. HR proposes, leadership approves; until then a rule is not used anywhere. */
export default function PolicyPanel() {
  const { data, error, reload } = useApi<{ canPropose: boolean; canApprove: boolean; policies: Rule[] }>('/api/hr/policies'), { showNotice } = useApp();
  const [edit, setEdit] = useState<Rule | null>(null), [busy, setBusy] = useState('');
  if (!data) return <Loading error={error} reload={reload} what="Company rules" />;
  const decide = async (r: Rule, status: string) => { setBusy(r.key); try { await send(`/api/hr/policies/${r.key}/decision`, { status }); reload(); } catch (e) { showNotice(problem(e)); } setBusy(''); };
  const open = data.policies.filter(p => p.state !== 'approved').length;
  return (
    <div className="grid gap-[18px]">
      {open > 0 && <PolicyNote>{open} of {data.policies.length} rules still need a decision. A rule that is not decided is never guessed: whatever depends on it is shown as not decided.</PolicyNote>}
      {['Attendance', 'Leave', 'Approvals'].map(g => (
        <Panel key={g} id={`rules-${g.toLowerCase()}`} title={g}>
          <ul>{data.policies.filter(p => p.group === g).map(r => { const lines = words(r.key, r.value), next = r.proposed !== undefined ? words(r.key, r.proposed) : []; return (
            <li key={r.key} data-rule={r.key} className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2 border-b border-border py-3 last:border-0">
              <div className="min-w-0 flex-1 basis-72 [overflow-wrap:anywhere]"><h3 className="font-semibold">{r.label}</h3><p className="text-label text-text-2">{r.help}</p>
                {lines.length > 0 && <ul className="mt-1.5 font-medium">{lines.map(l => <li key={l}>{l}</li>)}</ul>}
                {next.length > 0 && <div className="mt-2 rounded-[10px] bg-hover px-3 py-2"><p className="text-label text-text-2">Proposed by {r.proposedBy ?? 'HR'}{r.note ? `: ${r.note}` : ''}</p><ul className="font-medium">{next.map(l => <li key={l}>{l}</li>)}</ul></div>}
                {r.state !== 'waiting' && (r.source || r.approvedBy) && <p className="mt-1 text-label text-text-2">{[r.state === 'approved' && r.approvedBy && `Approved by ${r.approvedBy}, ${shortDate(dayOf(r.approvedAt))}`, r.source].filter(Boolean).join(' · ')}</p>}</div>
              <div className="flex flex-wrap items-center gap-2"><StatusChip tone={STATE[r.state][1]}>{STATE[r.state][0]}</StatusChip>
                {data.canApprove && (r.state === 'waiting' || r.state === 'carried_over') && <button type="button" disabled={busy === r.key} className="btn-primary btn-sm" onClick={() => decide(r, 'approved')}>{r.state === 'waiting' ? 'Approve' : 'Confirm'}<span className="sr-only">: {r.label}</span></button>}
                {data.canApprove && r.state === 'waiting' && <button type="button" disabled={busy === r.key} className="btn-secondary btn-sm" onClick={() => decide(r, 'rejected')}>Reject<span className="sr-only">: {r.label}</span></button>}
                {data.canPropose && <button type="button" className="btn-secondary btn-sm" onClick={() => setEdit(r)}>{r.value == null && r.state !== 'waiting' ? 'Enter' : 'Change'}<span className="sr-only">: {r.label}</span></button>}</div>
            </li>); })}</ul>
        </Panel>))}
      {edit && <RuleDialog r={edit} onClose={() => setEdit(null)} onDone={() => { reload(); showNotice('Rule sent for approval by leadership.'); }} />}
    </div>
  );
}
