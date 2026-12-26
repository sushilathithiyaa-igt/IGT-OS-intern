'use client';

import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import Panel from '@/components/ui/Panel';
import StatusChip from '@/components/ui/StatusChip';
import Tabs from '@/components/ui/Tabs';
import { FormDialog, INPUT, Lbl, Loading, MonthStepper, Stepper } from '@/components/hr/shared';
import { useApp } from '@/contexts/AppContext';
import { useAuth } from '@/contexts/AuthContext';
import { DEPARTMENT_LABEL } from '@/lib/adminApi';
import { selectableClients } from '@/lib/clientEngagement';
import { openTask, plural, shortDate } from '@/lib/format';
import { duration, problem, REQUEST_TONE, REQUEST_WORD, seesTeam, send, weekday } from '@/lib/hr';
import { addDays, localDay } from '@/lib/taskDates';
import { useApi } from '@/lib/useApi';

interface Entry { kind: 'timer' | 'added'; id: string; date: string; taskId: string | null; title: string; clientName: string | null; projectName: string | null; minutes: number; recordedMinutes: number; correctionReason: string | null; note: string | null; running: boolean }
interface Sheet { id: string; status: string; minutes: number; note: string | null; decidedByName: string | null; decisionNote: string | null }
interface Week { userId: string; name: string; week: string; today: string; entries: Entry[]; minutes: number; sheet: Sheet | null; open: boolean; canDecide: boolean; changedSince: boolean }
interface Review { allowed: boolean; sheets: { id: string; userId: string; name: string; department: string | null; week: string; status: string; minutes: number; note: string | null }[] }
interface Summary { minutes: number; days: number; clients: { name: string; minutes: number }[]; projects: { name: string; minutes: number }[]; weeks: { week: string; status: string }[] }
const monday = (d: string) => addDays(d, -((new Date(d).getUTCDay() + 6) % 7));
const weekText = (w: string) => `${shortDate(w)} to ${shortDate(addDays(w, 6))}`;
const minutesOf = (f: FormData) => Math.round(Number(f.get('hours') || 0) * 60 + Number(f.get('minutes') || 0));

const Time = ({ minutes = 0 }: { minutes?: number }) => <><Lbl label="Hours"><input name="hours" type="number" min={0} max={24} step={1} defaultValue={Math.floor(minutes / 60)} className={INPUT} /></Lbl><Lbl label="Minutes"><input name="minutes" type="number" min={0} max={59} step={1} defaultValue={minutes % 60} className={INPUT} /></Lbl></>;

function AddWork({ week, today, onClose, onDone }: { week: string; today: string; onClose: () => void; onDone: () => void }) {
  const { state } = useApp(), { user } = useAuth(), [client, setClient] = useState('');
  const projects = useApi<{ id: string; name: string; client_id: string }[]>('/api/projects');
  const last = addDays(week, 6) < today ? addDays(week, 6) : today;
  return (
    <FormDialog title="Add other work" subtitle="Only for work that had no task. Task timers are already in your timesheet." submit="Add work" onClose={onClose}
      onSend={async f => { await send('/api/timesheets/entries', { date: f.get('date'), minutes: minutesOf(f), description: f.get('description'), clientId: client || null, projectId: f.get('projectId') || null }); onDone(); }}>
      <Lbl label="What did you work on?" wide><input name="description" required maxLength={300} className={INPUT} data-autofocus /></Lbl>
      <Lbl label="Date" wide><input name="date" type="date" required min={week} max={last} defaultValue={last} className={INPUT} /></Lbl>
      <Time />
      <Lbl label="Client (optional)"><select className={INPUT} value={client} onChange={e => setClient(e.target.value)}><option value="">No client</option>{selectableClients(state.clients, user).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Lbl>
      <Lbl label="Project (optional)"><select name="projectId" key={client} className={INPUT} disabled={!client}><option value="">No project</option>{(projects.data ?? []).filter(p => p.client_id === client).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Lbl>
    </FormDialog>
  );
}

function WeekView({ week, userId, stamp, bump, onDone }: { week: string; userId?: string; stamp: number; bump: () => void; onDone?: () => void }) {
  const { showNotice } = useApp();
  const { data, error, reload } = useApi<Week>(`/api/timesheets/week?week=${week}${userId ? `&userId=${userId}` : ''}&v=${stamp}`);
  const [dialog, setDialog] = useState<'add' | 'submit' | 'return' | Entry | null>(null);
  if (!data) return <Loading error={error} reload={reload} what="The timesheet" />;
  const { entries, sheet, open } = data, running = entries.some(e => e.running), decide = data.canDecide && sheet?.status === 'submitted';
  const act = async (work: () => Promise<unknown>, done?: string) => { try { await work(); if (done) showNotice(done); bump(); } catch (e) { showNotice(problem(e)); bump(); } };
  const groups = [...new Set(entries.map(e => e.date))].map(d => ({ d, list: entries.filter(e => e.date === d) }));
  return (
    <Panel id="week" title={userId ? data.name : 'My week'} subtitle={<><b className="tabular font-semibold text-text">{duration(data.minutes)}</b> in {plural(groups.length, 'day')}</>} actions={<>{sheet ? <StatusChip tone={REQUEST_TONE[sheet.status]}>{REQUEST_WORD[sheet.status]}</StatusChip> : <StatusChip>Not submitted</StatusChip>}{open && <button type="button" className="btn-secondary btn-sm" onClick={() => setDialog('add')}><Plus aria-hidden className="h-4 w-4" />Add other work</button>}</>}>
      {sheet?.decisionNote && <p className="mb-2 rounded-[10px] bg-hover px-3 py-2 text-label"><b className="font-semibold">{sheet.decidedByName}</b> {sheet.decisionNote}</p>}
      {data.changedSince && <p className="mb-2 text-label text-warning">The time changed after this week was submitted ({duration(sheet!.minutes)} then).</p>}
      {!entries.length ? <p className="text-text-2">No time recorded this week. Time comes from the timers on tasks.</p> : groups.map(g => (
        <section key={g.d} aria-label={shortDate(g.d)}>
          <h3 className="ws-group flex justify-between"><span>{weekday(g.d, 'long')}, {shortDate(g.d)}</span><span className="tabular">{duration(g.list.reduce((n, e) => n + (e.running ? 0 : e.minutes), 0))}</span></h3>
          <ul>{g.list.map(e => <li key={e.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-border py-2.5 last:border-0">
            <span className="min-w-0 flex-1 basis-56 [overflow-wrap:anywhere]">{e.taskId && !userId ? <button type="button" className="text-left font-medium hover:text-primary" onClick={() => openTask(e.taskId!)}>{e.title}</button> : <b className="font-medium">{e.title}</b>}
              <small className="block text-label text-text-2">{[e.clientName, e.projectName, e.kind === 'added' ? 'Added by hand' : 'Task timer'].filter(Boolean).join(' · ')}{e.correctionReason ? ` · Recorded ${duration(e.recordedMinutes)}, corrected: ${e.correctionReason}` : ''}</small></span>
            <span className="tabular font-medium">{e.running ? 'Running' : duration(e.minutes)}</span>
            {open && !e.running && (e.kind === 'timer' ? <button type="button" className="btn-ghost btn-sm" onClick={() => setDialog(e)}>Correct<span className="sr-only"> time on {e.title}</span></button>
              : <button type="button" className="icon-btn" aria-label={`Remove ${e.title}`} onClick={() => act(() => send(`/api/timesheets/entries/${e.id}`, undefined, 'DELETE'))}><Trash2 aria-hidden className="h-4 w-4" /></button>)}
          </li>)}</ul>
        </section>))}
      {(open && entries.length > 0) || decide || (data.canDecide && sheet?.status === 'approved') ? <div className="mt-4 flex flex-wrap items-center gap-2">
        {open && <><button type="button" className="btn-primary" disabled={running} onClick={() => setDialog('submit')}>{sheet ? 'Submit again' : 'Submit week'}</button>{running && <span className="text-label text-text-2">Stop the running timer first.</span>}</>}
        {decide && <button type="button" className="btn-primary" onClick={() => act(async () => { await send(`/api/timesheets/${sheet!.id}/decision`, { status: 'approved', minutes: data.minutes }); onDone?.(); }, 'Timesheet approved.')}>Approve {duration(data.minutes)}</button>}
        {data.canDecide && sheet && sheet.status !== 'returned' && <button type="button" className="btn-secondary" onClick={() => setDialog('return')}>Return for changes</button>}
      </div> : null}
      {dialog === 'add' && <AddWork week={week} today={data.today} onClose={() => setDialog(null)} onDone={bump} />}
      {dialog === 'submit' && <FormDialog size="sm" title="Submit this week?" subtitle={`${weekText(week)}, ${duration(data.minutes)}`} submit="Submit week" onClose={() => setDialog(null)} onSend={async f => { await send('/api/timesheets/submit', { week, note: f.get('note') }); bump(); showNotice('Timesheet submitted.'); }}><p className="sm:col-span-2">You cannot change the week while it waits for approval.</p><Lbl label="Note (optional)" wide><input name="note" maxLength={500} className={INPUT} /></Lbl></FormDialog>}
      {dialog === 'return' && <FormDialog size="sm" title="Return this week?" subtitle={`${data.name}, ${weekText(week)}`} submit="Return week" onClose={() => setDialog(null)} onSend={async f => { await send(`/api/timesheets/${sheet!.id}/decision`, { status: 'returned', note: f.get('note') }); bump(); onDone?.(); }}><Lbl label="What needs to change?" wide><input name="note" required maxLength={500} className={INPUT} data-autofocus /></Lbl></FormDialog>}
      {dialog && typeof dialog === 'object' && <FormDialog size="sm" title="Correct the time" subtitle={dialog.title} submit="Save correction" onClose={() => setDialog(null)} onSend={async f => { await send(`/api/timesheets/timers/${dialog.id}`, { minutes: minutesOf(f), reason: f.get('reason') }, 'PATCH'); bump(); }}>
        <p className="sm:col-span-2">The timer recorded {duration(dialog.recordedMinutes)}. The correction counts once the week is approved.</p><Time minutes={dialog.minutes} /><Lbl label="Why is the recorded time wrong?" wide><input name="reason" required maxLength={500} defaultValue={dialog.correctionReason ?? ''} className={INPUT} /></Lbl></FormDialog>}
    </Panel>
  );
}

function MonthSummary({ stamp }: { stamp: number }) {
  const [month, setMonth] = useState(localDay().slice(0, 7)), { data, error } = useApi<Summary>(`/api/timesheets/month?month=${month}&v=${stamp}`);
  const list = (rows: Summary['clients']) => <dl className="ws-kv">{rows.map(r => <div key={r.name}><dt className="text-text-2">{r.name}</dt><dd className="tabular font-medium">{duration(r.minutes)}</dd></div>)}</dl>;
  return (
    <Panel id="month" title="Month" actions={<MonthStepper month={month} onChange={setMonth} max={localDay().slice(0, 7)} />}>
      {!data ? <Loading error={error} what="The month" /> : <><p className="ws-fig"><b>{duration(data.minutes)}</b> on {plural(data.days, 'day')}</p>
        {data.minutes > 0 && <><h3 className="ws-group">By client</h3>{list(data.clients)}<h3 className="ws-group">By project</h3>{list(data.projects)}</>}
        {data.weeks.length > 0 && <><h3 className="ws-group">Submitted weeks</h3><ul>{data.weeks.map(w => <li key={w.week} className="flex justify-between gap-3 py-1.5"><span className="tabular text-text-2">{weekText(w.week)}</span><StatusChip tone={REQUEST_TONE[w.status]}>{REQUEST_WORD[w.status]}</StatusChip></li>)}</ul></>}</>}
    </Panel>
  );
}

function ReviewList({ stamp, bump }: { stamp: number; bump: () => void }) {
  const { data, error, reload } = useApi<Review>(`/api/timesheets/review?v=${stamp}`), [open, setOpen] = useState<{ userId: string; week: string } | null>(null);
  if (!data) return <Loading error={error} reload={reload} what="Timesheets" />;
  if (!data.allowed) return <p className="text-text-2">HR, operations and leadership review timesheets. Department heads can review only once leadership approves that rule.</p>;
  return (
    <div className="grid gap-[18px]">
      {open && <WeekView {...open} stamp={stamp} bump={bump} onDone={() => setOpen(null)} />}
      <Panel id="review" title="Submitted weeks">{!data.sheets.length ? <p className="text-text-2">No timesheet is waiting.</p> : <ul>{data.sheets.map(s => <li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border py-3 last:border-0"><span className="min-w-0 flex-1 basis-60"><b className="font-semibold">{s.name}</b><small className="block text-label text-text-2">{weekText(s.week)} · {DEPARTMENT_LABEL[s.department ?? ''] ?? 'No department'}{s.note ? ` · ${s.note}` : ''}</small></span><span className="tabular font-medium">{duration(s.minutes)}</span><StatusChip tone={REQUEST_TONE[s.status]}>{REQUEST_WORD[s.status]}</StatusChip><button type="button" className="btn-secondary btn-sm" onClick={() => setOpen({ userId: s.userId, week: s.week })}>{s.status === 'submitted' ? 'Review' : 'Open'}<span className="sr-only"> {s.name}, {weekText(s.week)}</span></button></li>)}</ul>}</Panel>
    </div>
  );
}

/** Timesheets are the task timers of one week, plus work that had no task. */
export default function TimesheetsPage() {
  const { user } = useAuth(), team = seesTeam(user), now = monday(localDay());
  const [tab, setTab] = useState('mine'), [week, setWeek] = useState(now), [stamp, setStamp] = useState(0), bump = () => setStamp(n => n + 1);
  return (
    <div className="ws">
      <PageHeader title="Timesheets" subtitle="Filled from your task timers. Add only the work that had no task." actions={tab === 'mine' && <Stepper label="Week" text={week === now ? 'This week' : weekText(week)} onPrev={() => setWeek(addDays(week, -7))} onNext={() => setWeek(addDays(week, 7))} next={week < now} />} />
      {team && <div className="mb-[18px]"><Tabs label="Timesheets" tabs={[{ key: 'mine', label: 'My timesheet' }, { key: 'review', label: 'To review' }]} value={tab} onChange={setTab} /></div>}
      <div role={team ? 'tabpanel' : undefined} id={`panel-${tab}`} aria-labelledby={team ? `tab-${tab}` : undefined}>
        {tab === 'mine' ? <div className="ws-cols"><div className="ws-main"><WeekView week={week} stamp={stamp} bump={bump} /></div><aside className="ws-aside" aria-label="Month summary"><MonthSummary stamp={stamp} /></aside></div> : <ReviewList stamp={stamp} bump={bump} />}
      </div>
    </div>
  );
}
