'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { UserPlus, Users } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import PageHeader from '@/components/ui/PageHeader';
import KpiCard from '@/components/ui/KpiCard';
import StatusChip from '@/components/ui/StatusChip';
import DepartmentChip from '@/components/ui/DepartmentChip';
import Tabs from '@/components/ui/Tabs';
import ProvenanceBadge from '@/components/ui/ProvenanceBadge';
import { FilterBar, SearchField, SelectField } from '@/components/ui/Field';
import InviteEmployeeDialog from '@/components/admin/InviteEmployeeDialog';
import EmployeeDialog, { LinkKind } from '@/components/admin/EmployeeDialog';
import SetupLinkDialog from '@/components/admin/SetupLinkDialog';
import AccessRegister from '@/components/access/AccessRegister';
import AdminActivity from '@/components/admin/AdminActivity';
import { api, ApiError, AdminEmployee, Invitation, DEPARTMENT_LABEL, ROLE_LABEL, STATUS_LABEL } from '@/lib/adminApi';

type View = 'people' | 'access' | 'activity';
const tone = (s: AdminEmployee['accountStatus']) => (s === 'active' ? 'success' : s === 'invited' ? 'info' : 'neutral');
const fmt = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { dateStyle: 'medium' });

export default function AdminPage() {
  const { user } = useAuth();
  const router = useRouter();
  const [view, setView] = useState<View>('people');
  const [employees, setEmployees] = useState<AdminEmployee[] | null>(null);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [dept, setDept] = useState('all');
  const [role, setRole] = useState('all');
  const [inviting, setInviting] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [link, setLink] = useState<{ name: string; kind: LinkKind; invitation: Invitation } | null>(null);
  const [activityKey, setActivityKey] = useState(0);

  const isLeader = user?.role === 'admin' || user?.role === 'super_admin';
  useEffect(() => { if (user && !isLeader) router.replace(user.role === 'ops' ? '/dashboard' : '/my-workspace'); }, [user, isLeader, router]);

  const load = useCallback(async () => {
    try { setEmployees(await api<AdminEmployee[]>('/api/users/admin/overview')); setError(''); }
    catch (e) { setError(e instanceof ApiError ? e.message : 'Could not reach the server.'); }
  }, []);
  useEffect(() => { if (isLeader) load(); }, [isLeader, load]);
  const changed = useCallback(() => { load(); setActivityKey(k => k + 1); }, [load]);

  const counts = useMemo(() => {
    const list = employees ?? [];
    const c = (s: string) => list.filter(e => e.accountStatus === s).length;
    return { active: c('active'), invited: c('invited'), disabled: c('disabled'), noManager: list.filter(e => e.accountStatus === 'active' && !e.reportingManagerId).length };
  }, [employees]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (employees ?? []).filter(e =>
      (status === 'all' || e.accountStatus === status) && (dept === 'all' || (e.department ?? 'none') === dept) && (role === 'all' || e.role === role) &&
      (!q || e.name.toLowerCase().includes(q) || e.email.toLowerCase().includes(q) || (e.title ?? '').toLowerCase().includes(q)));
  }, [employees, search, status, dept, role]);
  const selected = employees?.find(e => e.id === selectedId) ?? null;
  const reset = () => { setSearch(''); setStatus('all'); setDept('all'); setRole('all'); };

  if (!user || !isLeader) return null;

  return (
    <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-4 pb-10">
      <PageHeader
        title="People & access"
        subtitle="Invite employees, manage roles, reporting lines and client assignments, and end access instantly. Passwords are never created, shown or stored by administrators."
        meta={<ProvenanceBadge kind="DATABASE" note="Read from the server on every load. Every change below is written to the audit trail by the server." />}
        actions={<button type="button" className="btn-primary h-10" onClick={() => setInviting(true)}><UserPlus className="h-4 w-4" aria-hidden />Invite employee</button>}
      />

      <section aria-label="People summary" className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <KpiCard label="Active" value={employees ? counts.active : null} hint="can sign in" tone="primary" source="Account status = active" />
        <KpiCard label="Invited" value={employees ? counts.invited : null} hint="waiting to set a password" tone="info" source="Account status = invited" />
        <KpiCard label="Disabled" value={employees ? counts.disabled : null} hint="history kept, no access" tone="neutral" source="Account status = disabled" />
        <KpiCard label="No reporting manager" value={employees ? counts.noManager : null} hint="active employees to confirm" tone="warning" source="Active employees without a reporting manager on record" />
      </section>

      <Tabs label="Admin sections" value={view} onChange={k => setView(k as View)} tabs={[{ key: 'people', label: 'Employees', count: employees?.length }, { key: 'access', label: 'Access register' }, { key: 'activity', label: 'Activity' }]} />

      {view === 'access' && <div role="tabpanel" id="panel-access" aria-labelledby="tab-access"><AccessRegister /></div>}
      {view === 'activity' && <div role="tabpanel" id="panel-activity" aria-labelledby="tab-activity"><AdminActivity refreshKey={activityKey} /></div>}

      {view === 'people' && (
        <div role="tabpanel" id="panel-people" aria-labelledby="tab-people" className="flex flex-col gap-4">
          <FilterBar onReset={reset} active={!!search || status !== 'all' || dept !== 'all' || role !== 'all'}>
            <SearchField label="Search" value={search} onChange={setSearch} placeholder="Name, email or title" />
            <SelectField label="Status" value={status} onChange={setStatus}><option value="all">All</option>{Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</SelectField>
            <SelectField label="Department" value={dept} onChange={setDept}><option value="all">All</option><option value="none">Not set</option>{Object.entries(DEPARTMENT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</SelectField>
            <SelectField label="Role" value={role} onChange={setRole}><option value="all">All</option>{Object.entries(ROLE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</SelectField>
          </FilterBar>

          {error && <p role="alert" className="rounded-[var(--radius-control)] border border-[var(--c-error)]/40 bg-[var(--c-error)]/10 px-4 py-3 text-label text-[var(--c-error)]">{error}</p>}
          {!error && employees === null && <p role="status" className="py-10 text-center text-body text-[var(--c-text-3)]">Loading people…</p>}
          {employees && filtered.length === 0 && (
            <div role="status" className="px-8 py-16 text-center text-[var(--c-text-2)]"><Users className="mx-auto mb-3 h-10 w-10" aria-hidden /><p className="text-panel font-semibold">No employees match</p><p className="mt-1 text-body">Adjust the filters or invite someone new.</p></div>
          )}

          {employees && filtered.length > 0 && (
            <>
              {/* Phone and tablet: stacked cards */}
              <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:hidden" aria-label="Employees">
                {filtered.map(e => (
                  <li key={e.id} className="kpi-card flex flex-col gap-3 p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0"><p className="truncate font-heading text-panel font-semibold text-[var(--c-text)]">{e.name}</p><p className="truncate text-meta text-[var(--c-text-3)]">{e.title || 'Title not confirmed'}</p></div>
                      <StatusChip tone={tone(e.accountStatus)}>{STATUS_LABEL[e.accountStatus]}</StatusChip>
                    </div>
                    <div className="flex flex-wrap items-center gap-2"><DepartmentChip department={e.department} /><span className="text-meta text-[var(--c-text-2)]">{ROLE_LABEL[e.role] ?? e.role}</span>{e.isDemo && <StatusChip tone="warning">Demo</StatusChip>}</div>
                    <p className="text-meta text-[var(--c-text-3)]">Reports to {e.reportingManagerName ?? 'not confirmed'} · {e.openTasks} open tasks · {e.activeAssignments} clients</p>
                    <button type="button" className="btn-outlined mt-auto h-10" onClick={() => setSelectedId(e.id)} aria-label={`Manage ${e.name}`}>Manage</button>
                  </li>
                ))}
              </ul>

              {/* Desktop: table */}
              <div className="kpi-card relative hidden overflow-x-auto lg:block">
                <table className="w-full min-w-[960px] text-left text-body">
                  <caption className="sr-only">Employees, their access and account status</caption>
                  <thead className="border-b border-[var(--c-border)] text-meta text-[var(--c-text-3)]">
                    <tr><th scope="col" className="px-4 py-3 font-medium">Employee</th><th scope="col" className="px-3 py-3 font-medium">Department</th><th scope="col" className="px-3 py-3 font-medium">Role</th>
                      <th scope="col" className="px-3 py-3 font-medium">Reports to</th><th scope="col" className="px-3 py-3 font-medium">Status</th><th scope="col" className="px-3 py-3 text-right font-medium">Clients</th>
                      <th scope="col" className="px-3 py-3 text-right font-medium">Open tasks</th><th scope="col" className="px-4 py-3"><span className="sr-only">Actions</span></th></tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--c-border)]">
                    {filtered.map(e => (
                      <tr key={e.id} className={e.accountStatus === 'disabled' ? 'opacity-70' : undefined}>
                        <th scope="row" className="px-4 py-3 font-normal">
                          <p className="font-medium text-[var(--c-text)]">{e.name}{e.isDemo && <span className="ml-2 align-middle"><StatusChip tone="warning">Demo</StatusChip></span>}</p>
                          <p className="text-meta text-[var(--c-text-3)]">{e.title || 'Title not confirmed'} · {e.email}</p>
                        </th>
                        <td className="px-3 py-3"><DepartmentChip department={e.department} /></td>
                        <td className="px-3 py-3 text-[var(--c-text-2)]">{ROLE_LABEL[e.role] ?? e.role}</td>
                        <td className="px-3 py-3 text-[var(--c-text-2)]">{e.reportingManagerName ?? <span className="text-[var(--c-text-3)]">Not confirmed</span>}</td>
                        <td className="px-3 py-3"><StatusChip tone={tone(e.accountStatus)}>{STATUS_LABEL[e.accountStatus]}</StatusChip>
                          {e.pendingLinkExpiresAt && <p className="mt-1 text-meta text-[var(--c-text-3)]">link to {fmt(e.pendingLinkExpiresAt)}</p>}
                          {e.accountStatus === 'disabled' && e.deactivatedAt && <p className="mt-1 text-meta text-[var(--c-text-3)]">since {fmt(e.deactivatedAt)}</p>}</td>
                        <td className="tabular px-3 py-3 text-right text-[var(--c-text)]">{e.activeAssignments}</td>
                        <td className="tabular px-3 py-3 text-right text-[var(--c-text)]">{e.openTasks}</td>
                        <td className="px-4 py-3 text-right"><button type="button" className="btn-outlined h-9" onClick={() => setSelectedId(e.id)} aria-label={`Manage ${e.name}`}>Manage</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {inviting && employees && (
        <InviteEmployeeDialog employees={employees} onClose={() => setInviting(false)}
          onCreated={(u, invitation) => { setInviting(false); changed(); setLink({ name: u.name, kind: 'invite', invitation }); }} />
      )}
      {selected && (
        <EmployeeDialog employee={selected} employees={employees!} me={{ id: user.id, role: user.role }} onClose={() => setSelectedId(null)} onChanged={changed}
          onLink={(e, kind, invitation) => { setSelectedId(null); setLink({ name: e.name, kind, invitation }); }} />
      )}
      {link && <SetupLinkDialog name={link.name} kind={link.kind} invitation={link.invitation} onClose={() => setLink(null)} />}
    </div>
  );
}
