'use client';

import { useMemo, useState } from 'react';
import { Pencil } from 'lucide-react';
import Dialog from '@/components/ui/Dialog';
import KpiCard from '@/components/ui/KpiCard';
import PageHeader from '@/components/ui/PageHeader';
import Panel from '@/components/ui/Panel';
import StatusChip from '@/components/ui/StatusChip';
import Tabs from '@/components/ui/Tabs';
import { FilterBar, SearchField, SelectField } from '@/components/ui/Field';
import { FormDialog, INPUT, Lbl, Loading, MonthStepper, PolicyNote, TableBox } from '@/components/hr/shared';
import { useApp } from '@/contexts/AppContext';
import { useAuth } from '@/contexts/AuthContext';
import { DEPARTMENT_LABEL } from '@/lib/adminApi';
import { clockTime, plural, shortDate } from '@/lib/format';
import { dayLook, days, duration, monthName, num, PART, problem, REQUEST_TONE, REQUEST_WORD, seesPeople, seesTeam, send, weekday, type Approval, type AttendanceDay, type Correction, type DayState, type MonthAnswer, type Totals } from '@/lib/hr';
import { localDay } from '@/lib/taskDates';
import { useApi } from '@/lib/useApi';

const TONE_VAR = { neutral: 'var(--c-text-2)', primary: 'var(--c-primary)', info: 'var(--c-info)', success: 'var(--c-success)', warning: 'var(--c-warning)', danger: 'var(--c-error)' };
const clock = (minute: number | null) => (minute === null ? 'not set' : `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`);

function CorrectionDialog({ day, userId, name, onClose, onDone }: { day: AttendanceDay | null; userId?: string; name?: string; onClose: () => void; onDone: (applied: boolean) => void }) {
  const s = day?.sessions.find(x => x.missed) ?? day?.sessions[0];
  return (
    <FormDialog title={name ? `Correct attendance of ${name}` : 'Ask for a correction'} submit={name ? 'Save correction' : 'Send for approval'} onClose={onClose}
      onSend={async d => { const r = await send<{ status: string }>('/api/attendance/corrections', { date: d.get('date'), clockIn: d.get('in'), clockOut: d.get('out'), reason: d.get('reason'), attendanceId: s?.id, userId }); onDone(r.status === 'approved'); }}>
      <Lbl label="Date" wide><input name="date" type="date" required max={localDay()} defaultValue={day?.date} readOnly={!!day} className={INPUT} /></Lbl>
      <Lbl label="Clocked in at"><input name="in" type="time" required defaultValue={s ? clockTime(s.clockIn) : ''} className={INPUT} /></Lbl>
      <Lbl label="Clocked out at" hint="An earlier time than the clock-in means the next morning."><input name="out" type="time" required defaultValue={s?.clockOut ? clockTime(s.clockOut) : ''} className={INPUT} /></Lbl>
      <Lbl label="What happened?" wide><textarea name="reason" required rows={2} maxLength={1000} className={INPUT} /></Lbl>
      <p className="text-label text-text-2 sm:col-span-2">{name ? 'The correction applies at once and stays on record with your name.' : 'Your attendance changes only after approval. The original times are kept.'}</p>
    </FormDialog>
  );
}

function DayDialog({ d, onClose, onFix }: { d: AttendanceDay; onClose: () => void; onFix?: () => void }) {
  const look = dayLook(d);
  return (
    <Dialog size="sm" title={`${weekday(d.date, 'long')}, ${shortDate(d.date)}`} onClose={onClose} footer={onFix && <button type="button" className="btn-primary" onClick={onFix}><Pencil aria-hidden className="h-4 w-4" />{d.sessions.length ? 'Correct the times' : 'Add missing times'}</button>}>
      <StatusChip tone={look.tone}>{look.word || 'Nothing yet'}{d.label ? `: ${d.label}` : ''}</StatusChip>
      <dl className="ws-kv mt-3">
        {d.sessions.map(s => <div key={s.id}><dt className="tabular text-text-2">{clockTime(s.clockIn)} to {s.missed ? 'no clock-out' : s.clockOut ? clockTime(s.clockOut) : 'now'}{s.corrected ? ', corrected' : ''}</dt><dd className="text-right font-medium">{s.missed ? 'Hours not counted' : s.workedMinutes == null ? 'Still open' : duration(s.workedMinutes)}{s.breakMinutes ? <small className="block font-normal text-text-2">{duration(s.breakMinutes)} break</small> : null}</dd></div>)}
        {d.late > 0 && <div><dt className="text-text-2">Late by</dt><dd className="tabular font-medium">{duration(d.late)}</dd></div>}
        {d.early > 0 && <div><dt className="text-text-2">Left early by</dt><dd className="tabular font-medium">{duration(d.early)}</dd></div>}
        {d.short && <div><dt className="text-text-2">Full working day</dt><dd className="font-medium">Not reached</dd></div>}
        {d.leave && <div><dt className="text-text-2">Leave</dt><dd className="font-medium">{PART[d.leave.part] ?? ''}{d.leave.type !== 'leave' && (d.leave.paid == null ? ', paid or unpaid not decided' : `, ${num(d.leave.paid)} paid, ${num(d.leave.portion - d.leave.paid)} unpaid`)}</dd></div>}
      </dl>
    </Dialog>
  );
}

function Calendar({ list, today, onPick }: { list: AttendanceDay[]; today: string; onPick: (d: AttendanceDay) => void }) {
  const lead = (new Date(list[0].date).getUTCDay() + 6) % 7;
  return (
    <>
      <div className="grid grid-cols-7 gap-1 md:gap-1.5" role="group" aria-label="Attendance calendar">
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => <span key={d} aria-hidden className="pb-1 text-center text-meta font-medium text-text-2">{d}</span>)}
        {list.map((d, i) => {
          const look = dayLook(d), quiet = ['upcoming', 'outside', 'off'].includes(d.state), c = TONE_VAR[look.tone];
          return (
            <button key={d.date} type="button" onClick={() => onPick(d)} aria-label={`${weekday(d.date, 'long')} ${shortDate(d.date)}: ${look.word || 'nothing yet'}${d.workedMinutes ? `, ${duration(d.workedMinutes)} worked` : ''}${d.leave && d.state === 'present' ? ', half day leave' : ''}`}
              className={`flex min-h-[56px] min-w-0 flex-col items-start rounded-[10px] border p-1.5 text-left md:min-h-[84px] md:p-2 ${d.date === today ? 'border-primary' : 'border-border'} hover:border-border-strong`}
              style={{ ...(i === 0 ? { gridColumnStart: lead + 1 } : {}), ...(quiet || !look.glyph ? {} : { background: `color-mix(in srgb, ${c} 8%, transparent)` }) }}>
              <span className={`tabular text-label ${d.date === today ? 'font-semibold text-primary' : quiet ? 'text-text-2' : 'font-medium'}`}>{+d.date.slice(8)}</span>
              {look.glyph && <><span className="text-label font-semibold md:hidden" style={{ color: c }}>{look.glyph}</span><span className="hidden text-meta font-medium leading-4 md:block" style={{ color: c }}>{d.label ?? look.word}</span></>}
              {d.leave && d.state === 'present' && <span className="text-meta font-medium leading-4" style={{ color: 'var(--c-info)' }}><span aria-hidden className="md:hidden">½V</span><span className="hidden md:inline">Half day leave</span></span>}
              {d.workedMinutes > 0 && <span className="mt-auto hidden tabular text-meta text-text-2 md:block">{duration(d.workedMinutes)}</span>}
            </button>
          );
        })}
      </div>
      <p className="mt-3 text-label text-text-2 md:hidden">P present, L late, E left early, ! missed clock-out, V leave, H holiday, · day off, ? no record</p>
    </>
  );
}

function MonthView({ userId, month, stamp, bump }: { userId?: string; month: string; stamp: number; bump: () => void }) {
  const { showNotice } = useApp(), { user } = useAuth();
  const { data, error, reload } = useApi<MonthAnswer>(`/api/attendance/month?month=${month}${userId ? `&userId=${userId}` : ''}&v=${stamp}`);
  const [pick, setPick] = useState<AttendanceDay | null>(null), [fix, setFix] = useState<AttendanceDay | null | undefined>(undefined);
  if (!data) return <Loading error={error} reload={reload} what="Attendance" />;
  const t = data.totals, mine = data.userId === user?.id, may = mine ? user?.role !== 'viewer' : data.canDecide, r = data.rules;
  const withdraw = async (c: Correction) => { try { await send(`/api/attendance/corrections/${c.id}/withdraw`); bump(); } catch (e) { showNotice(problem(e)); } };
  return (
    <div className="grid gap-[18px]">
      <section aria-label="Month summary" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <KpiCard label="Days present" value={t.present} hint={t.workingDays == null ? 'days off are not decided yet' : `of ${plural(t.workingDays, 'working day')} this month`} tone="success" />
        <KpiCard label="Hours worked" value={duration(t.workedMinutes)} hint="breaks not counted" tone="primary" />
        <KpiCard label="Late" value={t.late} hint={t.early ? `left early ${plural(t.early, 'time')}` : 'never left early'} tone={t.late ? 'warning' : 'neutral'} />
        <KpiCard label="Missed clock-outs" value={t.missed} hint={t.missed ? 'hours not counted until corrected' : 'nothing to correct'} tone={t.missed ? 'danger' : 'neutral'} />
        <KpiCard label="On leave" value={num(t.leaveDays)} hint={t.unpaidLeave == null ? 'days' : t.undecidedLeave ? `${num(t.undecidedLeave)} not decided` : `${num(t.paidLeave)} paid, ${num(t.unpaidLeave)} unpaid`} tone="info" />
        <KpiCard label="No record" value={num(t.noRecord)} hint={r.daysOffDecided ? 'working days without attendance' : 'includes weekends until days off are decided'} tone="neutral" />
      </section>
      <Panel id="calendar" title={mine ? 'My month' : data.name} subtitle={`Working day ${clock(r.start)} to ${clock(r.end)}${r.grace ? `, ${r.grace} minutes grace` : ''}`} actions={<>
        {data.approval && <StatusChip tone={data.approval.changedSince ? 'warning' : 'success'} title={data.approval.byName ? `By ${data.approval.byName}` : undefined}>{data.approval.changedSince ? 'Changed since approval' : 'Month approved'}</StatusChip>}
        {may && <button type="button" className="btn-secondary btn-sm" onClick={() => setFix(null)}>{mine ? 'Ask for a correction' : 'Enter a correction'}</button>}</>}>
        <Calendar list={data.days} today={data.today} onPick={setPick} />
      </Panel>
      {data.corrections.length > 0 && <Panel id="my-corrections" title="Corrections this month"><ul>{data.corrections.map(c => <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-border py-2.5 last:border-0"><span className="min-w-0 flex-1 basis-60 [overflow-wrap:anywhere]"><b className="font-medium">{shortDate(c.date)}</b> <span className="tabular">{clockTime(c.clockIn)} to {clockTime(c.clockOut)}</span><small className="block text-label text-text-2">{c.reason}{c.decisionNote ? ` · ${c.decidedByName}: ${c.decisionNote}` : ''}</small></span><StatusChip tone={REQUEST_TONE[c.status]}>{REQUEST_WORD[c.status]}</StatusChip>{mine && c.status === 'pending' && <button type="button" className="btn-secondary btn-sm" onClick={() => withdraw(c)}>Withdraw</button>}</li>)}</ul></Panel>}
      {pick && <DayDialog d={pick} onClose={() => setPick(null)} onFix={may && pick.date <= data.today && pick.state !== 'outside' ? () => { setFix(pick); setPick(null); } : undefined} />}
      {fix !== undefined && <CorrectionDialog day={fix} userId={mine ? undefined : data.userId} name={mine ? undefined : data.name} onClose={() => setFix(undefined)} onDone={applied => { bump(); showNotice(applied ? 'Attendance corrected.' : 'Correction sent for approval.'); }} />}
    </div>
  );
}

interface TeamRow { id: string; name: string; department: string | null; title: string | null; totals: Totals; approval: Approval | null; days: { date: string; state: DayState; late: number; early: number; missed: boolean; onLeave: boolean; in: string | null; out: string | null; open: boolean }[] }
interface TeamAnswer { month: string; today: string; scope: string; canApprove: boolean; daysOffDecided: boolean; people: TeamRow[] }
function TeamView({ month, stamp, bump, onOpen }: { month: string; stamp: number; bump: () => void; onOpen: (p: TeamRow) => void }) {
  const { user } = useAuth(), { showNotice } = useApp();
  const { data, error, reload } = useApi<TeamAnswer>(`/api/attendance/team?month=${month}&v=${stamp}`);
  const [q, setQ] = useState(''), [dept, setDept] = useState('all'), [act, setAct] = useState<{ p: TeamRow; reopen: boolean } | null>(null);
  const rows = useMemo(() => (data?.people ?? []).filter(p => (dept === 'all' || p.department === dept) && p.name.toLowerCase().includes(q.trim().toLowerCase())), [data, q, dept]);
  if (!data) return <Loading error={error} reload={reload} what="Team attendance" />;
  const now = month === data.today.slice(0, 7), at = (p: TeamRow) => p.days.find(d => d.date === data.today), n = (f: (d: TeamRow['days'][number]) => boolean) => rows.filter(p => { const d = at(p); return !!d && f(d); }).length, ended = month < data.today.slice(0, 7);
  return (
    <div className="grid gap-[18px]">
      {now && <section aria-label="Today" className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <KpiCard label="Present today" value={n(d => d.state === 'present')} hint={`of ${plural(rows.length, 'person', 'people')}`} tone="success" /><KpiCard label="Late today" value={n(d => d.late > 0)} hint="arrived after the start time" tone="warning" />
        <KpiCard label="On leave today" value={n(d => d.onLeave)} hint="approved leave" tone="info" /><KpiCard label="Not clocked in" value={n(d => d.state === 'today')} hint="no leave recorded either" tone="neutral" />
      </section>}
      {!data.daysOffDecided && <PolicyNote>Weekly days off are not decided yet, so weekends appear as days without a record.</PolicyNote>}
      <FilterBar active={!!q || dept !== 'all'} onReset={() => { setQ(''); setDept('all'); }}><SearchField label="Employee" value={q} onChange={setQ} placeholder="Name" />
        {data.scope === 'all' && <SelectField label="Department" value={dept} onChange={setDept}><option value="all">All</option>{Object.entries(DEPARTMENT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</SelectField>}</FilterBar>
      <Panel id="team" title={monthName(month)} subtitle={data.canApprove && !ended ? 'A month can be approved once it is over.' : undefined} bodyClassName="px-4 pb-4 pt-3 md:px-[22px]">
        {!rows.length ? <p className="text-text-2">Nobody matches these filters.</p> : <TableBox label="Team attendance"><table className="ws-table min-w-[860px]"><thead><tr><th>Employee</th>{now && <th>Today</th>}<th className="!text-right">Present</th><th className="!text-right">Hours</th><th className="!text-right">Late</th><th className="!text-right">Left early</th><th className="!text-right">Missed</th><th className="!text-right">Leave</th><th className="!text-right">No record</th><th>Month</th></tr></thead>
          <tbody>{rows.map(p => { const d = at(p), look = d && dayLook(d), t = p.totals; return <tr key={p.id}>
            <td><button type="button" className="text-left font-medium hover:text-primary hover:underline" onClick={() => onOpen(p)}>{p.name}</button><small className="block text-text-2">{DEPARTMENT_LABEL[p.department ?? ''] ?? 'No department'}</small></td>
            {now && <td className="n">{look && d ? <><StatusChip tone={look.tone}>{look.word || 'Nothing yet'}</StatusChip>{d.in && <small className="mt-0.5 block tabular text-text-2">{clockTime(d.in)}{d.out ? ` to ${clockTime(d.out)}` : ''}</small>}</> : '—'}</td>}
            <td className="n text-right tabular">{t.present}</td><td className="n text-right tabular">{duration(t.workedMinutes)}</td><td className="n text-right tabular">{t.late}</td><td className="n text-right tabular">{t.early}</td><td className={`n text-right tabular ${t.missed ? 'font-medium text-error' : ''}`}>{t.missed}</td><td className="n text-right tabular">{num(t.leaveDays)}</td><td className="n text-right tabular">{num(t.noRecord)}</td>
            <td className="n">{p.approval ? <span className="flex items-center gap-2"><StatusChip tone={p.approval.changedSince ? 'warning' : 'success'}>{p.approval.changedSince ? 'Changed' : 'Approved'}</StatusChip>{data.canApprove && p.id !== user?.id && <button type="button" className="btn-ghost btn-sm" onClick={() => setAct({ p, reopen: true })}>Reopen<span className="sr-only"> {p.name}</span></button>}</span>
              : data.canApprove && ended && p.id !== user?.id ? <button type="button" className="btn-secondary btn-sm" onClick={() => setAct({ p, reopen: false })}>Approve<span className="sr-only"> {p.name}</span></button> : <span className="text-text-2">Open</span>}</td></tr>; })}</tbody></table></TableBox>}
      </Panel>
      {act && <FormDialog size="sm" title={act.reopen ? 'Reopen this month?' : 'Approve this month?'} subtitle={`${act.p.name}, ${monthName(month)}`} submit={act.reopen ? 'Reopen month' : 'Approve month'} onClose={() => setAct(null)}
        onSend={async f => { await send(`/api/attendance/months/${act.reopen ? 'reopen' : 'approve'}`, { userId: act.p.id, month, reason: f.get('note'), note: f.get('note') }); bump(); showNotice(act.reopen ? 'Month reopened.' : 'Month approved.'); }}>
        {!act.reopen && <dl className="ws-kv sm:col-span-2"><div><dt className="text-text-2">Present</dt><dd className="font-medium">{days(act.p.totals.present)}</dd></div><div><dt className="text-text-2">Hours worked</dt><dd className="font-medium">{duration(act.p.totals.workedMinutes)}</dd></div><div><dt className="text-text-2">Leave</dt><dd className="font-medium">{num(act.p.totals.paidLeave)} paid, {num(act.p.totals.unpaidLeave)} unpaid</dd></div><div><dt className="text-text-2">Working days with no record</dt><dd className="font-medium">{num(act.p.totals.noRecord)}</dd></div></dl>}
        <Lbl label={act.reopen ? 'Reason' : 'Note (optional)'} wide><input name="note" required={act.reopen} maxLength={500} className={INPUT} data-autofocus /></Lbl>
      </FormDialog>}
    </div>
  );
}

function Corrections({ stamp, bump }: { stamp: number; bump: () => void }) {
  const { data, error, reload } = useApi<Correction[]>(`/api/attendance/corrections?v=${stamp}`), { user } = useAuth();
  const [act, setAct] = useState<{ c: Correction; yes: boolean } | null>(null);
  if (!data) return <Loading error={error} reload={reload} what="Corrections" />;
  const others = data.filter(c => c.userId !== user?.id), waiting = others.filter(c => c.status === 'pending'), done = others.filter(c => c.status !== 'pending').slice(0, 30);
  const row = (c: Correction) => <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-border py-3 last:border-0"><span className="min-w-0 flex-1 basis-72 [overflow-wrap:anywhere]"><b className="font-semibold">{c.name}</b> <span className="tabular">{shortDate(c.date)}, {clockTime(c.clockIn)} to {clockTime(c.clockOut)}</span><small className="block text-label text-text-2">{c.originalIn ? `Recorded: ${clockTime(c.originalIn)} to ${c.originalOut ? clockTime(c.originalOut) : 'no clock-out'}` : 'Nothing was recorded'} · {c.reason}{c.decidedByName ? ` · ${c.decidedByName}${c.decisionNote ? `: ${c.decisionNote}` : ''}` : ''}</small></span>
    {c.canDecide ? <span className="flex gap-2"><button type="button" className="btn-primary btn-sm" onClick={() => setAct({ c, yes: true })}>Approve<span className="sr-only"> {c.name}</span></button><button type="button" className="btn-secondary btn-sm" onClick={() => setAct({ c, yes: false })}>Reject<span className="sr-only"> {c.name}</span></button></span> : <StatusChip tone={REQUEST_TONE[c.status]}>{REQUEST_WORD[c.status]}</StatusChip>}</li>;
  return (
    <div className="grid gap-[18px]">
      <Panel id="corrections" title="Waiting for a decision">{!waiting.length ? <p className="text-text-2">No correction is waiting.</p> : <ul>{waiting.map(row)}</ul>}</Panel>
      {done.length > 0 && <Panel id="corrections-done" title="Decided"><ul>{done.map(row)}</ul></Panel>}
      {act && <FormDialog size="sm" danger={!act.yes} title={act.yes ? 'Approve this correction?' : 'Reject this correction?'} subtitle={`${act.c.name}, ${shortDate(act.c.date)}: ${clockTime(act.c.clockIn)} to ${clockTime(act.c.clockOut)}`} submit={act.yes ? 'Approve correction' : 'Reject correction'} onClose={() => setAct(null)}
        onSend={async f => { await send(`/api/attendance/corrections/${act.c.id}/decision`, { status: act.yes ? 'approved' : 'rejected', note: f.get('note') }); bump(); }}><Lbl label={act.yes ? 'Note (optional)' : 'Why is it rejected?'} wide><input name="note" required={!act.yes} maxLength={500} className={INPUT} data-autofocus /></Lbl></FormDialog>}
    </div>
  );
}

/** Attendance for everybody: the own month, and for those who may see it, the team's month and corrections. */
export default function AttendancePage() {
  const { user } = useAuth(), team = seesTeam(user), all = seesPeople(user);
  const [picked, setTab] = useState(''), [month, setMonth] = useState(localDay().slice(0, 7)), [stamp, setStamp] = useState(0), [person, setPerson] = useState<{ id: string; name: string } | null>(null);
  const tab = picked || (all ? 'team' : 'mine'), bump = () => setStamp(n => n + 1);
  const tabs = [{ key: 'mine', label: 'My attendance' }, ...(team ? [{ key: 'team', label: 'Team' }, { key: 'corrections', label: 'Corrections' }] : [])];
  return (
    <div className="ws">
      <PageHeader title="Attendance" subtitle="Working days, hours and corrections, in Indian time." actions={tab !== 'corrections' && <MonthStepper month={month} onChange={setMonth} max={localDay().slice(0, 7)} />} />
      {tabs.length > 1 && <div className="mb-[18px]"><Tabs label="Attendance" tabs={tabs} value={tab} onChange={k => { setTab(k); setPerson(null); }} /></div>}
      <div role={tabs.length > 1 ? 'tabpanel' : undefined} id={`panel-${tab}`} aria-labelledby={tabs.length > 1 ? `tab-${tab}` : undefined}>
        {tab === 'mine' ? <MonthView month={month} stamp={stamp} bump={bump} /> : tab === 'corrections' ? <Corrections stamp={stamp} bump={bump} />
          : person ? <div className="grid gap-3"><div><button type="button" className="btn-secondary btn-sm" onClick={() => setPerson(null)}>Back to the team</button></div><MonthView key={person.id} userId={person.id} month={month} stamp={stamp} bump={bump} /></div>
            : <TeamView month={month} stamp={stamp} bump={bump} onOpen={setPerson} />}
      </div>
    </div>
  );
}
