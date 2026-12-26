'use client';
import Avatar from '@/components/ui/Avatar';
import { isOverdue, localDay } from '@/lib/taskDates';
import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Users } from 'lucide-react';
import { useApp } from '@/contexts/AppContext';
import { useAuth } from '@/contexts/AuthContext';
import PageHeader from '@/components/ui/PageHeader';
import KpiCard from '@/components/ui/KpiCard';
import StatusChip from '@/components/ui/StatusChip';
import DepartmentChip from '@/components/ui/DepartmentChip';
import ProvenanceBadge from '@/components/ui/ProvenanceBadge';
import { FilterBar, SearchField, SelectField } from '@/components/ui/Field';
import { seesAttendanceOf, seesWorkOf } from '@/lib/taskRights';
import { DEPARTMENT_LABEL, STATUS_LABEL } from '@/lib/adminApi';

const isDone = (s: string) => s === 'done' || s === 'cancelled';

// Team directory: who is on the team, what they do and what they are carrying right now. Everything is read from the roster
// (job titles come from the confirmed team register) and live tasks/attendance. Nothing is estimated or invented.
export default function TeamPage() {
  const { state } = useApp();
  const { user } = useAuth();
  const [search, setSearch] = useState('');
  const [dept, setDept] = useState('all');
  const [status, setStatus] = useState('active');
  const isLeader = !!user && ['admin', 'ops', 'super_admin'].includes(user.role);
  const todayStr = localDay();

  const me = state.teamMembers.find(m => m.id === user?.id);
  const allPeople = isLeader;
  const rows = useMemo(() => state.teamMembers.map(m => {
    const mine = state.tasks.filter(t => t.assignedTo.includes(m.id));
    const open = mine.filter(t => !isDone(t.status));
    const overdue = open.filter(t => isOverdue(t));
    const clockedIn = (state.attendanceLogs || []).some(a => a.userId === m.id && a.date === todayStr && a.clockIn && !a.clockOut);
    const working = open.find(t => t.status === 'in_progress');
    return { m, work: seesWorkOf(me, m), presence: seesAttendanceOf(me, m, user?.department), open: open.length, overdue: overdue.length, clockedIn, working: working?.title ?? null };
  }), [state.teamMembers, state.tasks, state.attendanceLogs, todayStr, me, user?.department]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter(({ m }) => {
      const st = m.accountStatus ?? 'active';
      return (status === 'all' || st === status) && (dept === 'all' || (m.departmentKey ?? 'none') === dept)
        && (!q || m.name.toLowerCase().includes(q) || (m.title ?? '').toLowerCase().includes(q) || (m.email || '').toLowerCase().includes(q));
    });
  }, [rows, search, dept, status]);

  const active = rows.filter(r => (r.m.accountStatus ?? 'active') === 'active');
  const reset = () => { setSearch(''); setDept('all'); setStatus('active'); };

  return (
    <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-4 pb-10">
      <PageHeader
        title="Team"
        subtitle={allPeople ? 'People, roles and current workload.' : 'Who is on the team and what they do.'}
        meta={<ProvenanceBadge kind="DATABASE" note="Roster, tasks and attendance read from the server. No figures are estimated." />}
        actions={isLeader ? <Link href="/admin" className="btn-outlined h-10">Manage people &amp; access</Link> : undefined}
      />

      {allPeople && <section aria-label="Team summary" className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <KpiCard label="Active people" value={active.length} hint="can sign in" tone="primary" source="Account status = active" />
        <KpiCard label="Clocked in now" value={active.filter(r => r.clockedIn).length} hint="open attendance sessions today" tone="success" source="Attendance logs for today with no clock-out" />
        <KpiCard label="Open tasks" value={active.reduce((a, r) => a + r.open, 0)} hint="assigned to active people" tone="info" source="Tasks not done or cancelled" />
        <KpiCard label="Overdue" value={active.reduce((a, r) => a + r.overdue, 0)} hint="past deadline, all clients" tone="danger" source="Open tasks whose deadline day has passed, for every client including on-hold ones" />
      </section>}

      <FilterBar onReset={reset} active={!!search || dept !== 'all' || status !== 'active'}>
        <SearchField label="Search" value={search} onChange={setSearch} placeholder={allPeople ? 'Name, title or email' : 'Name or title'} />
        <SelectField label="Department" value={dept} onChange={setDept}><option value="all">All</option><option value="none">Not set</option>{Object.entries(DEPARTMENT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</SelectField>
        {isLeader && <SelectField label="Status" value={status} onChange={setStatus}><option value="active">Active</option><option value="invited">Invited</option><option value="disabled">Disabled</option><option value="all">All</option></SelectField>}
      </FilterBar>

      {visible.length === 0 && (
        <div role="status" className="px-8 py-16 text-center text-[var(--c-text-2)]"><Users className="mx-auto mb-3 h-10 w-10" aria-hidden /><p className="text-panel font-semibold">No one matches</p><p className="mt-1 text-body">Adjust the filters.</p></div>
      )}

      <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4" aria-label="Team members">
        {visible.map(({ m, work, presence, open, overdue, clockedIn, working }) => {
          const st = m.accountStatus ?? 'active';
          return (
            <li key={m.id} className={st === 'disabled' ? 'opacity-75' : undefined}>
              <Link href={`/team/${m.id}`} className="kpi-card flex h-full flex-col gap-3 p-4 transition-colors hover:border-[var(--c-border-strong)] focus-visible:outline-2 focus-visible:outline-[var(--c-focus)]">
                <div className="flex items-start gap-3">
                  <Avatar name={m.name} size={44} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-heading text-panel font-semibold text-[var(--c-text)]">{m.name}</p>
                    <p className="truncate text-meta text-[var(--c-text-2)]">{m.title || 'Title not confirmed'}</p>
                  </div>
                  {st !== 'active' && <StatusChip tone={st === 'invited' ? 'info' : 'neutral'}>{STATUS_LABEL[st]}</StatusChip>}
                </div>
                <div className="flex flex-wrap items-center gap-2"><DepartmentChip department={m.departmentKey} /></div>
                {(work || presence) && <dl className="grid grid-cols-3 gap-2 text-label">
                  {work && <div><dt className="text-meta text-[var(--c-text-3)]">Open tasks</dt><dd className="tabular font-semibold text-[var(--c-text)]">{open}</dd></div>}
                  {work && <div><dt className="text-meta text-[var(--c-text-3)]">Overdue</dt><dd className="tabular font-semibold" style={{ color: overdue ? 'var(--c-error)' : 'var(--c-text)' }}>{overdue}</dd></div>}
                  {presence && <div><dt className="text-meta text-[var(--c-text-3)]">Today</dt><dd className="font-semibold" style={{ color: clockedIn ? 'var(--c-success)' : 'var(--c-text-3)' }}>{clockedIn ? 'Clocked in' : 'Not in yet'}</dd></div>}
                </dl>}
                {work && <p className="truncate text-meta text-[var(--c-text-3)]">{working ? <>Working on <span className="text-[var(--c-text-2)]">{working}</span></> : 'No task in progress'}</p>}
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
