'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Download } from 'lucide-react';
import KpiCard from '@/components/ui/KpiCard';
import PageHeader from '@/components/ui/PageHeader';
import Panel, { PanelLink } from '@/components/ui/Panel';
import StatusChip from '@/components/ui/StatusChip';
import Tabs from '@/components/ui/Tabs';
import { FilterBar, SearchField, SelectField } from '@/components/ui/Field';
import PolicyPanel from '@/components/hr/PolicyPanel';
import { Loading, MonthStepper, PolicyNote, TableBox } from '@/components/hr/shared';
import { DEPARTMENT_LABEL } from '@/lib/adminApi';
import { plural, shortDate } from '@/lib/format';
import { duration, EMPLOYMENT, EMPLOYMENT_TYPE, monthName, num, shiftMonth, span, type Totals } from '@/lib/hr';
import { localDay } from '@/lib/taskDates';
import { useApi } from '@/lib/useApi';

const dept = (d: string | null) => DEPARTMENT_LABEL[d ?? ''] ?? 'No department';
interface Overview {
  today: string; month: string; people: number; attendance: { present: number; late: number; onLeave: number; notIn: number; dayOff: number }; notIn: { id: string; name: string; department: string | null }[];
  pendingLeave: { id: number; name: string; from: string; to: string; dayPart: string; paidDays: number | null; unpaidDays: number | null }[]; corrections: { id: string; name: string; date: string; reason: string }[]; timesheets: number;
  upcoming: { id: number; name: string; department: string | null; from: string; to: string; dayPart: string }[]; checklists: { id: string; name: string; kind: string; total: number; done: number; nextDue: string | null }[]; exits: { id: string; name: string; exitDate: string }[];
  gaps: { joining: number; ids: number }; leaveReady: boolean; missing: string[]; exhausted: { id: string; name: string; type: string }[]; unpaid: { rule: string; people: { id: string; name: string; unpaid: number; noRecord: number; undecided: number }[] };
  staffing: { department: string | null; people: number; present: number; onLeave: number }[]; policy: { waiting: number; unconfirmed: number; notSet: number };
}
const ROW = 'flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-border py-2.5 last:border-0';
const Empty = ({ children }: { children: React.ReactNode }) => <p className="text-text-2">{children}</p>;

function OverviewTab({ onPolicy }: { onPolicy: () => void }) {
  const { data: d, error, reload } = useApi<Overview>('/api/hr/overview');
  if (!d) return <Loading error={error} reload={reload} what="The overview" />;
  const undecided = d.policy.waiting + d.policy.unconfirmed + d.policy.notSet, a = d.attendance, lop = d.unpaid.people;
  return (
    <div className="grid gap-[18px]">
      {undecided > 0 && <PolicyNote>{plural(undecided, 'company rule')} {undecided === 1 ? 'needs' : 'need'} a decision{d.leaveReady ? '' : ', so leave balances and unpaid days are not calculated'}. <button type="button" className="font-semibold underline underline-offset-2" onClick={onPolicy}>Open the rules</button></PolicyNote>}
      <section aria-label="Today" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <KpiCard label="Present today" value={a.present} hint={`of ${plural(d.people, 'person', 'people')}`} tone="success" href="/people/attendance" />
        <KpiCard label="Late today" value={a.late} hint="after the start time" tone={a.late ? 'warning' : 'neutral'} href="/people/attendance" />
        <KpiCard label="On leave today" value={a.onLeave} hint="approved leave" tone="info" href="/people/leave-requests" />
        <KpiCard label="Not clocked in" value={a.notIn} hint={a.dayOff ? `${a.dayOff} have a day off` : 'no leave recorded'} href="/people/attendance" />
        <KpiCard label="Leave to decide" value={d.pendingLeave.length} hint="requests waiting" tone={d.pendingLeave.length ? 'warning' : 'neutral'} href="/people/leave-requests" />
        <KpiCard label="Timesheets to review" value={d.timesheets} hint="submitted weeks" tone={d.timesheets ? 'warning' : 'neutral'} href="/people/timesheets" />
      </section>
      <div className="ws-cols">
        <div className="ws-main">
          <Panel id="pending-leave" title="Leave waiting for approval" actions={<PanelLink href="/people/leave-requests">Decide</PanelLink>}>{!d.pendingLeave.length ? <Empty>No request is waiting.</Empty> : <ul>{d.pendingLeave.slice(0, 8).map(l => <li key={l.id} className={ROW}><span><b className="font-medium">{l.name}</b> <span className="tabular text-text-2">{span(l.from, l.to, l.dayPart)}</span></span><span className={l.unpaidDays ? 'font-medium text-warning' : 'text-text-2'}>{l.paidDays == null ? 'Not decided' : `${num(l.paidDays)} paid, ${num(l.unpaidDays)} unpaid`}</span></li>)}</ul>}</Panel>
          <Panel id="corrections" title="Attendance corrections" actions={<PanelLink href="/people/attendance">Attendance</PanelLink>}>{!d.corrections.length ? <Empty>No correction is waiting.</Empty> : <ul>{d.corrections.slice(0, 8).map(c => <li key={c.id} className={ROW}><span><b className="font-medium">{c.name}</b> <span className="text-text-2">{shortDate(c.date)}</span></span><span className="min-w-0 text-label text-text-2 [overflow-wrap:anywhere]">{c.reason}</span></li>)}</ul>}</Panel>
          <Panel id="lop" title={`Possible unpaid days, ${monthName(d.month)}`} subtitle={`${d.unpaid.rule} No pay is calculated here.`}>{!lop.length ? <Empty>Nobody has unpaid or missing days this month.</Empty> : <TableBox label="Possible unpaid days"><table className="ws-table min-w-[480px]"><thead><tr><th>Employee</th><th className="!text-right">Unpaid</th><th className="!text-right">Leave not decided</th><th className="!text-right">Days with no record</th></tr></thead><tbody>{[...lop].sort((x, y) => y.unpaid - x.unpaid || y.noRecord - x.noRecord).slice(0, 12).map(p => <tr key={p.id}><td><Link className="font-medium hover:text-primary hover:underline" href={`/people/hr/${p.id}`}>{p.name}</Link></td><td className={`n text-right tabular ${p.unpaid ? 'font-semibold' : ''}`}>{num(p.unpaid)}</td><td className="n text-right tabular">{num(p.undecided)}</td><td className="n text-right tabular">{num(p.noRecord)}</td></tr>)}</tbody></table></TableBox>}
            {lop.length > 12 && <p className="mt-2 text-label text-text-2">{lop.length - 12} more in the monthly report.</p>}</Panel>
          <Panel id="staffing" title="Staffing today">{<TableBox label="Staffing by department"><table className="ws-table min-w-[420px]"><thead><tr><th>Department</th><th className="!text-right">People</th><th className="!text-right">Present</th><th className="!text-right">On leave</th></tr></thead><tbody>{d.staffing.map(s => <tr key={s.department ?? ''}><td className="font-medium">{dept(s.department)}</td><td className="n text-right tabular">{s.people}</td><td className="n text-right tabular">{s.present}</td><td className="n text-right tabular">{s.onLeave}</td></tr>)}</tbody></table></TableBox>}</Panel>
        </div>
        <aside className="ws-aside" aria-label="Coming up">
          <Panel id="upcoming" title="Away in the next 30 days">{!d.upcoming.length ? <Empty>No approved leave.</Empty> : <ul>{d.upcoming.map(u => <li key={u.id} className={ROW}><b className="font-medium">{u.name}</b><span className="tabular text-text-2">{span(u.from, u.to, u.dayPart)}</span></li>)}</ul>}</Panel>
          {d.leaveReady && <Panel id="exhausted" title="Paid leave exhausted">{!d.exhausted.length ? <Empty>Everyone still has paid leave.</Empty> : <ul>{d.exhausted.map(e => <li key={`${e.id}${e.type}`} className={ROW}><Link href={`/people/hr/${e.id}`} className="font-medium hover:text-primary hover:underline">{e.name}</Link><span className="text-text-2">{e.type}</span></li>)}</ul>}</Panel>}
          <Panel id="joining" title="Joining and leaving">{!d.checklists.length && !d.exits.length ? <Empty>No open steps.</Empty> : <ul>{d.checklists.map(c => <li key={c.id + c.kind} className={ROW}><Link href={`/people/hr/${c.id}`} className="font-medium hover:text-primary hover:underline">{c.name}</Link><span className="text-text-2">{c.kind === 'onboarding' ? 'Joining' : 'Leaving'}, {c.done} of {c.total} done</span></li>)}{d.exits.map(e => <li key={e.id} className={ROW}><Link href={`/people/hr/${e.id}`} className="font-medium hover:text-primary hover:underline">{e.name}</Link><span className="text-text-2">Last day {shortDate(e.exitDate)}</span></li>)}</ul>}</Panel>
          {(d.gaps.joining > 0 || d.gaps.ids > 0) && <Panel id="gaps" title="Records to complete"><dl className="ws-kv"><div><dt className="text-text-2">No joining date</dt><dd className="tabular font-medium">{d.gaps.joining}</dd></div><div><dt className="text-text-2">No employee ID</dt><dd className="tabular font-medium">{d.gaps.ids}</dd></div></dl><p className="mt-2 text-label text-text-2">Leave is credited only to people with a joining date.</p></Panel>}
        </aside>
      </div>
    </div>
  );
}

interface Employee { id: string; name: string; email: string; employeeId: string | null; title: string | null; department: string | null; accountStatus: string; managerName: string | null; employmentStatus: string | null; employmentType: string | null; joiningDate: string | null; exitDate: string | null; openSteps: number }
function EmployeesTab() {
  const { data, error, reload } = useApi<Employee[]>('/api/hr/employees'), [q, setQ] = useState(''), [d, setD] = useState('all'), [s, setS] = useState('current');
  if (!data) return <Loading error={error} reload={reload} what="Employees" />;
  const gone = (e: Employee) => e.accountStatus === 'disabled' || e.employmentStatus === 'exited', t = q.trim().toLowerCase();
  const rows = data.filter(e => (d === 'all' || e.department === d) && (s === 'all' || (s === 'current' ? !gone(e) : s === 'left' ? gone(e) : s === 'missing' ? !gone(e) && (!e.joiningDate || !e.employeeId) : e.employmentStatus === s)) && [e.name, e.employeeId, e.title].some(x => x?.toLowerCase().includes(t)));
  return (
    <div className="grid gap-[18px]">
      <FilterBar active={!!q || d !== 'all' || s !== 'current'} onReset={() => { setQ(''); setD('all'); setS('current'); }}><SearchField label="Search" value={q} onChange={setQ} placeholder="Name, employee ID or title" />
        <SelectField label="Department" value={d} onChange={setD}><option value="all">All</option>{Object.entries(DEPARTMENT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</SelectField>
        <SelectField label="Status" value={s} onChange={setS}><option value="current">Current employees</option><option value="probation">On probation</option><option value="notice">Serving notice</option><option value="missing">Record incomplete</option><option value="left">Left</option><option value="all">All</option></SelectField></FilterBar>
      <Panel id="employees" title="Employees" actions={plural(rows.length, 'person', 'people')} bodyClassName="px-4 pb-4 pt-3 md:px-[22px]">{!rows.length ? <Empty>Nobody matches these filters.</Empty> : <TableBox label="Employees"><table className="ws-table min-w-[820px]"><thead><tr><th>Employee</th><th>ID</th><th>Department</th><th>Manager</th><th>Joined</th><th>Status</th></tr></thead><tbody>{rows.map(e => <tr key={e.id}>
        <td><Link href={`/people/hr/${e.id}`} className="font-medium hover:text-primary hover:underline">{e.name}</Link><small className="block text-text-2">{e.title ?? 'Title not recorded'}</small></td><td className="n tabular">{e.employeeId ?? <span className="text-text-2">Missing</span>}</td><td>{dept(e.department)}</td><td>{e.managerName ?? <span className="text-text-2">Not set</span>}</td><td className="n tabular">{e.joiningDate ? shortDate(e.joiningDate) : <span className="text-text-2">Missing</span>}</td>
        <td className="n">{gone(e) ? <StatusChip>{e.exitDate ? `Left ${shortDate(e.exitDate)}` : 'Account disabled'}</StatusChip> : e.employmentStatus ? <StatusChip tone={e.employmentStatus === 'confirmed' ? 'success' : e.employmentStatus === 'notice' ? 'warning' : 'info'}>{EMPLOYMENT[e.employmentStatus]}</StatusChip> : <span className="text-text-2">Not recorded</span>}<small className="block text-text-2">{[EMPLOYMENT_TYPE[e.employmentType ?? ''], e.openSteps ? `${plural(e.openSteps, 'open step')}` : ''].filter(Boolean).join(', ')}</small></td></tr>)}</tbody></table></TableBox>}</Panel>
    </div>
  );
}

interface Report { month: string; finished: boolean; unpaidRule: string; daysOffDecided: boolean; missing: string[]; note: string; people: { id: string; name: string; employeeId: string | null; department: string | null; totals: Totals; approved: boolean; changedSince: boolean; leave: { id: number; type: string; from: string; to: string; dayPart: string; days: number | null; paid: number | null }[] }[] }
const cell = (v: unknown) => { const s = String(v ?? ''), safe = /^[=+\-@\t\r]/.test(s) && typeof v !== 'number' ? `'${s}` : s; return `"${safe.replace(/"/g, '""')}"`; }; // a leading = + - @ would run as a formula in a spreadsheet
function ReportTab() {
  const [month, setMonth] = useState(localDay().slice(0, 7)), { data, error, reload } = useApi<Report>(`/api/hr/report?month=${month}`), [q, setQ] = useState(''), [d, setD] = useState('all'), [open, setOpen] = useState('');
  const rows = (data?.people ?? []).filter(p => (d === 'all' || p.department === d) && p.name.toLowerCase().includes(q.trim().toLowerCase()));
  const save = () => {
    const head = ['Employee ID', 'Name', 'Department', 'Working days', 'Present', 'Hours worked', 'Late', 'Left early', 'Missed clock-outs', 'Paid leave', 'Unpaid leave', 'Leave not decided', 'No record', 'Unpaid days', 'Month approved'];
    const lines = rows.map(({ totals: t, ...p }) => [p.employeeId, p.name, dept(p.department), t.workingDays, t.present, Math.round(t.workedMinutes / 6) / 10, t.late, t.early, t.missed, t.paidLeave, t.unpaidLeave, t.undecidedLeave, t.noRecord, t.unpaidDays, p.changedSince ? 'changed since approval' : p.approved ? 'yes' : 'no']);
    const url = URL.createObjectURL(new Blob(['﻿', [head, ...lines].map(l => l.map(cell).join(',')).join('\r\n')], { type: 'text/csv' }));
    const a = document.createElement('a'); a.href = url; a.download = `attendance-leave-${month}.csv`; a.click(); URL.revokeObjectURL(url);
  };
  return (
    <div className="grid gap-[18px]">
      <FilterBar active={!!q || d !== 'all'} onReset={() => { setQ(''); setD('all'); }}><SearchField label="Employee" value={q} onChange={setQ} placeholder="Name" /><SelectField label="Department" value={d} onChange={setD}><option value="all">All</option>{Object.entries(DEPARTMENT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</SelectField><MonthStepper month={month} onChange={setMonth} max={shiftMonth(localDay().slice(0, 7), 1)} /></FilterBar>
      {data && data.missing.length > 0 && <PolicyNote>Paid and unpaid leave cannot be worked out until these rules are approved: {data.missing.join(', ')}.</PolicyNote>}
      <Panel id="report" title={`Attendance and leave, ${monthName(month)}`} subtitle={data ? `Unpaid days = ${data.unpaidRule.charAt(0).toLowerCase()}${data.unpaidRule.slice(1)}${data.finished ? '' : ' This month is not over yet.'} ${data.note}` : undefined} actions={<button type="button" className="btn-secondary btn-sm" disabled={!rows.length} onClick={save}><Download aria-hidden className="h-4 w-4" />Download CSV</button>} bodyClassName="px-4 pb-4 pt-3 md:px-[22px]">
        {!data ? <Loading error={error} reload={reload} what="The report" /> : !rows.length ? <Empty>Nobody matches these filters.</Empty> : <TableBox label="Monthly report"><table className="ws-table min-w-[960px]"><thead><tr><th>Employee</th><th className="!text-right">Working days</th><th className="!text-right">Present</th><th className="!text-right">Hours</th><th className="!text-right">Late</th><th className="!text-right">Paid leave</th><th className="!text-right">Unpaid leave</th><th className="!text-right">No record</th><th className="!text-right">Unpaid days</th><th>Month</th></tr></thead>
          <tbody>{rows.map(p => { const t = p.totals; return [<tr key={p.id}><td><button type="button" aria-expanded={open === p.id} className="text-left font-medium hover:text-primary hover:underline" onClick={() => setOpen(open === p.id ? '' : p.id)}>{p.name}</button><small className="block text-text-2">{[p.employeeId, dept(p.department)].filter(Boolean).join(', ')}</small></td>
            <td className="n text-right tabular">{num(t.workingDays)}</td><td className="n text-right tabular">{t.present}</td><td className="n text-right tabular">{duration(t.workedMinutes)}</td><td className="n text-right tabular">{t.late}</td><td className="n text-right tabular">{num(t.paidLeave)}</td><td className="n text-right tabular">{num(t.unpaidLeave)}{t.undecidedLeave ? <small className="block text-warning">{num(t.undecidedLeave)} not decided</small> : null}</td><td className="n text-right tabular">{num(t.noRecord)}</td><td className="n text-right tabular font-semibold">{num(t.unpaidDays)}</td><td className="n"><StatusChip tone={p.changedSince ? 'warning' : p.approved ? 'success' : 'neutral'}>{p.changedSince ? 'Changed' : p.approved ? 'Approved' : 'Open'}</StatusChip></td></tr>,
            open === p.id && <tr key={`${p.id}-more`}><td colSpan={10}><p>{num(t.unpaidLeave)} unpaid leave{data.unpaidRule.startsWith('Unpaid leave +') ? ` + ${num(t.noRecord)} with no record` : ''} = <b className="font-semibold">{num(t.unpaidDays)} unpaid</b>. Left early {t.early}, missed clock-outs {t.missed}, holidays {t.holidays}, days off {t.off}.</p>{p.leave.length > 0 ? <ul className="mt-1 text-text-2">{p.leave.map(l => <li key={l.id}>{span(l.from, l.to, l.dayPart)}: {l.type}{l.days == null ? ', not decided' : `, ${num(l.days)} in this month, ${num(l.paid)} paid`}</li>)}</ul> : <p className="mt-1 text-text-2">No approved leave this month.</p>}</td></tr>]; })}</tbody></table></TableBox>}
      </Panel>
    </div>
  );
}

const TABS = [{ key: 'overview', label: 'Overview' }, { key: 'employees', label: 'Employees' }, { key: 'report', label: 'Monthly report' }, { key: 'policy', label: 'Policy' }];
/** The HR workspace: HR and leadership only, enforced by the server on every request. */
export default function HrPage() {
  const [tab, setTab] = useState('overview');
  return (
    <div className="ws">
      <PageHeader title="HR" subtitle="People, attendance, leave and company rules. Salaries are not kept here." />
      <div className="mb-[18px]"><Tabs label="HR" tabs={TABS} value={tab} onChange={setTab} /></div>
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>{tab === 'overview' ? <OverviewTab onPolicy={() => setTab('policy')} /> : tab === 'employees' ? <EmployeesTab /> : tab === 'report' ? <ReportTab /> : <PolicyPanel />}</div>
    </div>
  );
}
