'use client';

import { useEffect, useMemo, useState } from 'react';
import { Ban, Check, Clock, Coffee, LogIn, Pause, Play, Send, TriangleAlert } from 'lucide-react';
import { useApp } from '@/contexts/AppContext';
import { useAuth } from '@/contexts/AuthContext';
import AskedOfYou from '@/components/workspace/AskedOfYou';
import ApprovalsPanel from '@/components/approvals/ApprovalsPanel';
import DailyPanel from '@/components/daily/DailyPanel';
import { MyCommitments } from '@/components/register/Commitments';
import Panel, { PanelLink } from '@/components/ui/Panel';
import { lastNote } from '@/lib/taskRights';
import { STATUS_CONFIG, canApproveOrCompleteTask, type Task } from '@/lib/data';
import { fetchGoogleCalendarEvents, type GoogleEvent } from '@/lib/googleCalendar';
import { useTick } from '@/lib/hooks';
import { addDays, dayOf, daysLate, isDueToday, isOpenTask, isOverdue, localDay } from '@/lib/taskDates';
import { clockTime, dueText, greeting, hours, longDate, openTask, plural, shortDate } from '@/lib/format';
import { getJson, useApi } from '@/lib/useApi';
import { CONTENT_CHANGED, CONTENT_TYPE_LABEL, openContent, type MyContent } from '@/lib/content';

interface Leave { id: number; type: string; from_date: string; to_date: string; status: string }

const PRIORITY: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };
/** The reviewer's note when the last review step sent the task back. Rework is stored as a comment, the status returns to To do. */
const correction = (t: Task) => {
  if (t.status === 'rework') return lastNote(t, /^(Corrections|Rework) requested/) || 'No reason was written.';
  const step = [...(t.reviewComments || [])].reverse().find(c => /^((Corrections|Rework) requested|Sent for review)/.test(c.text));
  return t.status !== 'in_review' && step && !step.text.startsWith('Sent') ? step.text.replace(/^[^:]+:?\s*/, '') || 'No reason was written.' : null;
};
const blockReason = (t: Task) => [...(t.reviewComments || [])].reverse().find(c => c.text.startsWith('Blocked: '))?.text.slice(9);

function useMyWork() {
  const { state, startTimer, setTaskStatus, requestStopTimer } = useApp();
  const start = (t: Task) => void (t.status === 'in_progress' ? startTimer(t.id) : setTaskStatus(t.id, 'in_progress')); // starting a task starts its timer on the server
  const running = (t: Task) => state.activeTimers.some(x => x.taskId === t.id && x.userId === state.currentUserId);
  return { start, running, stop: requestStopTimer, clientName: (t: Task) => state.clients.find(c => c.id === t.clientId)?.name ?? 'No client' };
}

function DueText({ task, today }: { task: Task; today: string }) {
  return <span className={isOverdue(task, today) ? 'font-medium text-error' : ''}>{task.deadline && !isOverdue(task, today) ? 'Due ' : ''}{dueText(dayOf(task.deadline), today).replace(/^(Today|Tomorrow)$/, m => m.toLowerCase())}</span>;
}

function FocusCard({ task, today }: { task: Task; today: string }) {
  const { getTaskLoggedMinutes } = useApp();
  const { start, running, stop, clientName } = useMyWork();
  const live = running(task);
  useTick(live);
  const logged = live ? getTaskLoggedMinutes(task.id) : task.loggedMinutes || 0;
  const estimate = (task.estimatedHours || 0) * 60;
  const fix = correction(task);
  const working = task.status === 'in_progress';
  return (
    <Panel id="focus" title={live ? 'Working on now' : 'Do this first'} bodyClassName="px-4 pb-5 pt-2 md:px-[22px]">
      <button type="button" onClick={() => openTask(task.id)} className="block max-w-full text-left text-[22px] font-semibold leading-7 tracking-[-.015em] [overflow-wrap:anywhere] hover:text-primary">{task.title}</button>
      <p className="mt-1 flex flex-wrap gap-x-3 text-text-2"><span>{clientName(task)}</span><DueText task={task} today={today} /><span>{STATUS_CONFIG[task.status]?.label}</span></p>
      {fix && <p className="mt-3 rounded-[10px] bg-hover px-3 py-2 text-label"><span className="font-semibold">Correction asked for</span> {fix}</p>}
      <div className="my-4 flex items-center gap-3.5 text-label text-text-2">
        {estimate > 0 && <span className="meter max-w-[360px] flex-1" aria-hidden><i style={{ width: `${Math.min(100, (logged / estimate) * 100)}%` }} /></span>}
        <span className="tabular">{hours(logged)} logged{estimate ? ` of ${hours(estimate)} estimated` : ', no estimate'}</span>
      </div>
      <div className="flex flex-wrap gap-2 [&>button]:min-h-[38px] max-lg:[&>button]:min-h-11 max-sm:[&>button]:flex-1 max-sm:[&>button:first-child]:basis-full">
        {working ? <>
          <button type="button" className="btn-primary" onClick={() => stop(task.id, 'in_review')}><Send aria-hidden className="h-4 w-4" />Submit for review</button>
          {live ? <button type="button" className="btn-secondary" onClick={() => stop(task.id, 'paused')}><Pause aria-hidden className="h-4 w-4" />Pause</button>
            : <button type="button" className="btn-secondary" onClick={() => start(task)}><Play aria-hidden className="h-4 w-4" />Start timer</button>}
        </> : <button type="button" className="btn-primary" onClick={() => start(task)}><Play aria-hidden className="h-4 w-4" />{task.status === 'paused' || logged > 0 ? 'Resume' : 'Start'}</button>}
        <button type="button" className="btn-secondary" onClick={() => stop(task.id, 'blocked')}><Ban aria-hidden className="h-4 w-4" />Mark blocked</button>
      </div>
    </Panel>
  );
}

function TaskRow({ task, today, detail }: { task: Task; today: string; detail?: string | null }) {
  const { start, running, stop, clientName } = useMyWork();
  const live = running(task), startable = task.status !== 'in_review';
  return (
    <li className="flex items-center gap-1 border-b border-border last:border-0">
      <button type="button" className="day-row min-w-0 flex-1" onClick={() => openTask(task.id)}>
        <span className={`dot ${task.status}`} aria-hidden />
        <span className="min-w-0 [overflow-wrap:anywhere]"><b className="block font-semibold leading-5">{task.title}</b><small className="block text-label text-text-2">{clientName(task)}{detail ? ` · ${detail}` : ''}</small></span>
        <span className="day-status text-label text-text-2">{STATUS_CONFIG[task.status]?.label}</span>
        <time className={`text-right text-label ${isOverdue(task, today) ? 'font-medium text-error' : 'text-text-2'}`}>{dueText(dayOf(task.deadline), today)}</time>
      </button>
      {startable
        ? <button type="button" className="icon-btn" aria-label={`${live ? 'Pause' : 'Start'}: ${task.title}`} title={live ? 'Pause' : 'Start'} onClick={() => (live ? stop(task.id, 'paused') : start(task))}>{live ? <Pause aria-hidden className="h-4 w-4" /> : <Play aria-hidden className="h-4 w-4" />}</button>
        : <span className="w-9 flex-none max-lg:w-11" aria-hidden />}
    </li>
  );
}

function Attendance() {
  const { state, clockIn, clockOut, startBreak, endBreak } = useApp();
  const { user } = useAuth();
  const id = state.currentUserId || user?.id || '';
  const day = localDay(); // attendance records are kept per Indian day; work past midnight belongs to the day it started
  const open = (state.attendanceLogs || []).filter(l => (l.userId === id || l.userId === user?.id) && l.date >= addDays(day, -1) && l.clockIn && !l.clockOut).sort((a, b) => (b.clockIn ?? '').localeCompare(a.clockIn ?? ''))[0];
  const onBreak = !!open && (open.isOnBreak || (open.breaks || []).some(b => !b.breakEnd));
  return (
    <div className="flex flex-wrap items-center gap-2 max-sm:[&>button]:flex-1" role="group" aria-label="Attendance">
      <span role="status" className={`mr-1.5 inline-flex items-center gap-1.5 font-medium max-sm:basis-full ${open ? 'text-primary' : 'text-text-2'}`}><Clock aria-hidden className="h-4 w-4" />{!open ? 'Not clocked in' : onBreak ? 'On a break' : `Clocked in at ${clockTime(open.clockIn!)}`}</span>
      {!open ? <button type="button" className="btn-primary" onClick={() => clockIn()}><LogIn aria-hidden className="h-4 w-4" />Clock in</button> : <>
        {onBreak ? <button type="button" className="btn-secondary" onClick={() => endBreak()}><Play aria-hidden className="h-4 w-4" />Resume work</button>
          : <button type="button" className="btn-secondary" onClick={() => startBreak()}><Coffee aria-hidden className="h-4 w-4" />Take a break</button>}
        <button type="button" className="btn-secondary" onClick={() => clockOut()}>Clock out</button>
      </>}
    </div>
  );
}

function Schedule() {
  const { user } = useAuth();
  const [cal, setCal] = useState<{ events: GoogleEvent[]; connected: boolean } | null>(null);
  useEffect(() => {
    let live = true;
    const from = new Date(); from.setHours(0, 0, 0, 0);
    const to = new Date(from); to.setDate(to.getDate() + 1);
    // ask first: requesting events without a connected account is an error, and most people have none
    getJson<{ connected?: boolean }>('/api/google/status').then(s => fetchGoogleCalendarEvents(!!user && !!s?.connected, from.toISOString(), to.toISOString()))
      .catch(() => ({ events: [], connected: false })).then(r => { if (live) setCal(r); });
    return () => { live = false; };
  }, [user]);
  return (
    <Panel id="schedule" title="Schedule" actions={<PanelLink href="/calendar">Calendar</PanelLink>}>
      {!cal ? <p className="text-text-2" role="status">Loading…</p> : !cal.connected ? <p className="text-text-2">Google Calendar is not connected, so today&apos;s meetings cannot be shown.</p>
        : !cal.events.length ? <p className="text-text-2">No meetings today.</p>
        : <ul>{cal.events.map(e => <li key={e.id} className="grid grid-cols-[52px_minmax(0,1fr)] gap-3 border-b border-border py-2 last:border-0"><time className="tabular text-text-2">{e.start?.dateTime ? clockTime(e.start.dateTime) : 'All day'}</time><span className="font-medium [overflow-wrap:anywhere]">{e.summary || 'Untitled event'}</span></li>)}</ul>}
    </Panel>
  );
}

/** Posts that wait for this person to approve or publish them. Production steps are ordinary tasks and stay in the list below. */
function ContentWaiting() {
  const { data, reload } = useApi<{ today: string; items: MyContent[] }>('/api/content/mine');
  useEffect(() => { window.addEventListener(CONTENT_CHANGED, reload); return () => window.removeEventListener(CONTENT_CHANGED, reload); }, [reload]);
  const list = (data?.items ?? []).filter(i => i.myTurn && !i.blockedReason && ['awaiting_approval', 'approved', 'scheduled'].includes(i.stage));
  if (!list.length) return null;
  return (
    <Panel id="content-waiting" title="Content waiting for you" actions={plural(list.length, 'post')}>
      <ul>{list.slice(0, 8).map(i => { const approve = i.stage === 'awaiting_approval'; return <li key={i.id} className="flex items-center gap-3 border-b border-border py-2.5 last:border-0">
        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]"><b className="block font-semibold leading-5">{i.title}</b><small className="block text-label text-text-2">{i.clientName}{i.branchName ? `, ${i.branchName}` : ''} · {CONTENT_TYPE_LABEL[i.contentType]} · goes live {dueText(i.plannedDate, data!.today).replace(/^(Today|Tomorrow)$/, m => m.toLowerCase())}</small></span>
        <button type="button" className="btn-secondary btn-sm" aria-label={`${approve ? 'Review' : 'Publish'}: ${i.title}`} onClick={() => openContent(i.id)}>{approve ? <Check aria-hidden className="h-4 w-4" /> : <Send aria-hidden className="h-4 w-4" />}{approve ? 'Review' : 'Publish'}</button></li>; })}</ul>
    </Panel>
  );
}

/** My Day: one workspace for every role. The sections are the same for everybody; the person's own assignments decide what fills them. */
export default function MyDayPage() {
  const { state } = useApp();
  const { user } = useAuth();
  const { running } = useMyWork();
  const [allNext, setAllNext] = useState(false);
  const leave = useApi<Leave[]>('/api/leave-requests/me');
  const me = state.currentUserId, today = localDay();
  const staff = !!user && ['admin', 'super_admin', 'ops'].includes(user.role);

  const mine = useMemo(() => (state.tasks || []).filter(t => isOpenTask(t) && t.assignedTo?.includes(me))
    .sort((a, b) => (dayOf(a.deadline) || '9').localeCompare(dayOf(b.deadline) || '9') || (PRIORITY[a.priority] ?? 9) - (PRIORITY[b.priority] ?? 9)), [state.tasks, me]);
  const blocked = mine.filter(t => t.status === 'blocked'), review = mine.filter(t => t.status === 'in_review');
  const corrections = mine.filter(t => t.status !== 'blocked' && correction(t));
  const work = mine.filter(t => !blocked.includes(t) && !review.includes(t) && !corrections.includes(t));
  const doable = [...corrections, ...work];
  const rank = (t: Task) => (running(t) ? -10 : 0) + (isOverdue(t, today) ? 0 : isDueToday(t, today) ? 1 : t.deadline ? 2 : 3) * 10 + (PRIORITY[t.priority] ?? 9);
  const focus = [...doable].sort((a, b) => rank(a) - rank(b) || daysLate(b, today) - daysLate(a, today))[0];
  const toReview = (state.tasks || []).filter(t => t.status === 'in_review' && !(t.contentId && t.contentStep !== 'script' && t.contentStep !== 'design') && !t.assignedTo?.includes(me) && (staff ? t.createdBy === me : canApproveOrCompleteTask(state, t, me)));

  const late = work.filter(t => isOverdue(t, today)), due = work.filter(t => isDueToday(t, today)), next = work.filter(t => !isOverdue(t, today) && !isDueToday(t, today));
  const groups: [string, Task[], string?][] = [['Corrections', corrections], ['Late', late], ['Due today', due, late.length || mine.length ? 'Nothing is due today.' : undefined], ['Next up', allNext ? next : next.slice(0, 6)], ['Blocked', blocked], ['Waiting for review', review]];

  const lateAll = mine.filter(t => isOverdue(t, today)), tomorrow = doable.filter(t => dayOf(t.deadline) === addDays(today, 1)).length;
  const estimated = mine.filter(t => t.estimatedHours), est = estimated.reduce((n, t) => n + t.estimatedHours * 60, 0), log = estimated.reduce((n, t) => n + (t.loggedMinutes || 0), 0);
  const doneWeek = (state.tasks || []).filter(t => t.status === 'done' && t.assignedTo?.includes(me) && dayOf(t.completedAt || t.updatedAt) > addDays(today, -7)).length;

  const logs = (state.attendanceLogs || []).filter(l => l.userId === me || l.userId === user?.id);
  const days = [['Today', today], ['Yesterday', addDays(today, -1)]].map(([label, d]) => {
    const l = logs.filter(x => x.date === d && x.clockIn).sort((a, b) => a.clockIn!.localeCompare(b.clockIn!)), last = l[l.length - 1];
    return [label, !l.length ? 'No record' : last.clockOut ? `${clockTime(l[0].clockIn!)} to ${clockTime(last.clockOut)}` : `${l.length > 1 ? 'From' : 'In at'} ${clockTime(l[0].clockIn!)}`];
  });
  const away = (leave.data ?? []).filter(l => dayOf(l.to_date) >= today && !/reject|cancel/i.test(l.status)).sort((a, b) => a.from_date.localeCompare(b.from_date)).slice(0, 2);
  const clash = away.filter(l => l.status === 'approved').flatMap(l => mine.filter(t => dayOf(t.deadline) >= dayOf(l.from_date) && dayOf(t.deadline) <= dayOf(l.to_date)));

  return (
    <div className="ws">
      <header className="ws-intro">
        <div className="min-w-0">
          <p className="text-label text-text-2" suppressHydrationWarning>{longDate()}</p>
          <h1 suppressHydrationWarning>{greeting(user?.name)}</h1>
          <p className="ws-lede">{!mine.length ? 'You have no open tasks.' : <>{lateAll.length ? <><b>{plural(lateAll.length, 'task')}</b> {lateAll.length === 1 ? 'is' : 'are'} late.</> : 'Nothing is late.'} {due.length ? <><b>{plural(due.length, 'task')}</b> due today. </> : ''}{tomorrow ? `${plural(tomorrow, 'task')} due tomorrow.` : ''}</>}</p>
        </div>
        <Attendance />
      </header>

      <div className="ws-cols">
        <div className="ws-main">
          {focus ? <FocusCard key={focus.id} task={focus} today={today} /> : (
            <Panel id="focus" title="Do this first"><p className="text-text-2">{mine.length ? 'Everything you have is blocked or waiting for review.' : 'Nothing is assigned to you right now. New work appears here as soon as it is assigned.'}</p></Panel>
          )}
          {toReview.length > 0 && (
            <Panel id="to-review" title="Waiting for your review" actions={plural(toReview.length, 'task')}>
              <ul>{toReview.slice(0, 8).map(t => <li key={t.id} className="flex items-center gap-3 border-b border-border py-2.5 last:border-0">
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]"><b className="block font-semibold leading-5">{t.title}</b><small className="block text-label text-text-2">{(t.assignedTo || []).map(i => state.teamMembers.find(m => m.id === i)?.name).filter(Boolean).join(', ') || 'No owner recorded'}</small></span>
                <button type="button" className="btn-secondary btn-sm" aria-label={`Review: ${t.title}`} onClick={() => openTask(t.id)}><Check aria-hidden className="h-4 w-4" />Review</button></li>)}</ul>
            </Panel>
          )}
          <ApprovalsPanel />
          <AskedOfYou />
          <MyCommitments />
          <ContentWaiting />
          <Panel id="work" title="Your work" actions={<><span>{mine.length} open</span><PanelLink href="/tasks">All tasks</PanelLink></>} bodyClassName="px-4 pb-4 md:px-[22px]">
            {!mine.length && <p className="pt-2 text-text-2">No open tasks.</p>}
            {groups.map(([label, list, empty]) => (list.length || empty) ? (
              <section key={label} aria-label={label}>
                <h3 className="ws-group">{label}</h3>
                {list.length ? <ul>{list.map(t => <TaskRow key={t.id} task={t} today={today} detail={label === 'Corrections' ? correction(t) : label === 'Blocked' ? blockReason(t) : null} />)}</ul> : <p className="py-1.5 text-text-2">{empty}</p>}
                {label === 'Next up' && next.length > 6 && <button type="button" className="btn-ghost btn-sm mt-1" onClick={() => setAllNext(v => !v)}>{allNext ? 'Show fewer' : `Show ${next.length - 6} more`}</button>}
              </section>) : null)}
          </Panel>
        </div>

        <aside className="ws-aside" aria-label="Your day">
          <Schedule />
          {user && user.role !== 'viewer' && <DailyPanel mark={(state.tasks || []).filter(t => t.assignedTo?.includes(me)).map(t => `${t.id}${t.status}`).join()} />}
          <Panel id="progress" title="Your progress">
            {est ? <><p className="ws-fig"><b>{hours(log)}</b> logged of {hours(est)} estimated on open tasks</p><span className="meter mt-3" aria-hidden><i style={{ width: `${Math.min(100, (log / est) * 100)}%` }} /></span></> : <p className="text-text-2">No estimates on your open tasks yet.</p>}
            <p className="mt-3 text-label text-text-2">{plural(doneWeek, 'task')} finished in the last 7 days</p>
          </Panel>
          <Panel id="time-off" title="Attendance and leave" actions={<PanelLink href="/people/leave">Request leave</PanelLink>}>
            <dl className="ws-kv">
              {days.map(([l, v]) => <div key={l}><dt className="text-text-2">{l}</dt><dd className="tabular font-medium">{v}</dd></div>)}
              {away.map(l => <div key={l.id}><dt className="text-text-2">Leave, {shortDate(dayOf(l.from_date))}{l.to_date !== l.from_date ? ` to ${shortDate(dayOf(l.to_date))}` : ''}</dt><dd className="font-medium capitalize">{l.status}</dd></div>)}
            </dl>
            {leave.error ? <p className="mt-2 text-label text-text-2">Leave could not be loaded.</p> : leave.data && !away.length && <p className="mt-2 text-label text-text-2">No upcoming leave.</p>}
            {clash.length > 0 && <p className="mt-3 flex gap-2 text-label text-text-2"><TriangleAlert aria-hidden className="mt-0.5 h-[15px] w-[15px] flex-none text-warning" /><span>{plural(clash.length, 'task')} due while you are away: {clash.map(t => t.title).join(', ')}.</span></p>}
          </Panel>
        </aside>
      </div>
    </div>
  );
}
