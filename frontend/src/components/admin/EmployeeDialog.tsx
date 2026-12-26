'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, Plus, ShieldAlert, X } from 'lucide-react';
import Dialog from '@/components/ui/Dialog';
import Tabs from '@/components/ui/Tabs';
import StatusChip from '@/components/ui/StatusChip';
import {
  api, ApiError, AdminEmployee, Invitation, DEPARTMENT_LABEL, FUNCTION_LABEL, ROLE_LABEL, ASSIGNMENT_FUNCTION_LABEL, TEAM_FUNCTIONS, STATUS_LABEL,
} from '@/lib/adminApi';
import { NAV_SECTIONS } from '@/lib/data';

type Tab = 'profile' | 'pages' | 'clients' | 'account';
interface Assignment { id: string; clientId: string; clientName: string; clientArchived: boolean; function: string; note: string | null; assignedAt: string }
interface ClientOption { id: string; name: string }
export type LinkKind = 'invite' | 'reset' | 'reactivate';

const Banner = ({ tone, children }: { tone: 'error' | 'success' | 'warning'; children: React.ReactNode }) => (
  <p role={tone === 'error' ? 'alert' : 'status'} className="rounded-[var(--radius-control)] border px-3 py-2 text-label"
    style={{ color: `var(--c-${tone})`, borderColor: `color-mix(in srgb, var(--c-${tone}) 40%, transparent)`, background: `color-mix(in srgb, var(--c-${tone}) 10%, transparent)` }}>{children}</p>
);
const msg = (e: unknown) => (e instanceof ApiError ? e.message : 'Could not reach the server.');
const statusTone = (s: AdminEmployee['accountStatus']) => (s === 'active' ? 'success' : s === 'invited' ? 'info' : 'neutral');

export default function EmployeeDialog({ employee, employees, me, onClose, onChanged, onLink }: {
  employee: AdminEmployee; employees: AdminEmployee[]; me: { id: string; role: string };
  onClose: () => void; onChanged: () => void; onLink: (e: AdminEmployee, kind: LinkKind, inv: Invitation) => void;
}) {
  const [tab, setTab] = useState<Tab>('profile');
  const isSelf = employee.id === me.id;
  const privilegeLocked = employee.role === 'super_admin' && me.role !== 'super_admin';

  return (
    <Dialog title={employee.name} size="lg" onClose={onClose}
      subtitle={<span className="inline-flex flex-wrap items-center gap-2">{employee.email}<StatusChip tone={statusTone(employee.accountStatus)}>{STATUS_LABEL[employee.accountStatus]}</StatusChip></span>}>
      <div className="mb-4"><Tabs label="Employee sections" value={tab} onChange={k => setTab(k as Tab)} tabs={[
        { key: 'profile', label: 'Profile & reporting' }, { key: 'pages', label: 'Page access' }, { key: 'clients', label: 'Clients' }, { key: 'account', label: 'Account' },
      ]} /></div>
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === 'profile' && <ProfileTab employee={employee} employees={employees} me={me} isSelf={isSelf} privilegeLocked={privilegeLocked} onChanged={onChanged} />}
        {tab === 'pages' && <PagesTab employee={employee} />}
        {tab === 'clients' && <ClientsTab employee={employee} onChanged={onChanged} />}
        {tab === 'account' && <AccountTab employee={employee} isSelf={isSelf} privilegeLocked={privilegeLocked} onChanged={onChanged} onLink={onLink} onClose={onClose} />}
      </div>
    </Dialog>
  );
}

const initialOf = (e: AdminEmployee) => ({
  name: e.name, title: e.title ?? '', role: e.role, department: e.department ?? '',
  reportingManagerId: e.reportingManagerId ?? '', secondaryFunctions: e.secondaryFunctions ?? [], adminNote: e.adminNote ?? '',
});

function ProfileTab({ employee, employees, me, isSelf, privilegeLocked, onChanged }: { employee: AdminEmployee; employees: AdminEmployee[]; me: { role: string }; isSelf: boolean; privilegeLocked: boolean; onChanged: () => void }) {
  const [f, setF] = useState(() => initialOf(employee));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');
  const roles = ['team', 'ops', 'admin', 'viewer', ...(me.role === 'super_admin' || employee.role === 'super_admin' ? ['super_admin'] : [])];
  const managers = employees.filter(e => e.accountStatus === 'active' && e.id !== employee.id);
  const sensitive = f.role !== employee.role || (f.department || null) !== employee.department;
  const dirty = useMemo(() => JSON.stringify(f) !== JSON.stringify(initialOf(employee)), [f, employee]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(''); setOk('');
    try {
      const res = await api<{ sessionsRevoked: boolean }>(`/api/users/${employee.id}`, {
        method: 'PUT',
        json: { name: f.name, title: f.title, role: f.role, department: f.department || null, reportingManagerId: f.reportingManagerId || null, secondaryFunctions: f.secondaryFunctions, adminNote: f.adminNote },
      });
      setOk(res.sessionsRevoked ? 'Saved. Role or department changed, so this employee’s sessions were ended and they must sign in again.' : 'Saved.');
      onChanged();
    } catch (err) { setError(msg(err)); } finally { setBusy(false); }
  }

  return (
    <form onSubmit={save} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      {employee.isDemo && <div className="sm:col-span-2"><Banner tone="warning">Local demo account: it has no usable password and exists only for developer testing.</Banner></div>}
      <label className="block"><span className="text-label font-medium text-[var(--c-text-2)]">Full name</span>
        <input className="input-base mt-1" value={f.name} onChange={e => setF({ ...f, name: e.target.value })} maxLength={120} required /></label>
      <label className="block"><span className="text-label font-medium text-[var(--c-text-2)]">Job title</span>
        <input className="input-base mt-1" value={f.title} onChange={e => setF({ ...f, title: e.target.value })} maxLength={120} /></label>
      <label className="block"><span className="text-label font-medium text-[var(--c-text-2)]">Access role</span>
        <select className="input-base mt-1" value={f.role} onChange={e => setF({ ...f, role: e.target.value })} disabled={isSelf || privilegeLocked} aria-describedby="role-help">
          {roles.map(r => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select>
        <span id="role-help" className="mt-1 block text-meta text-[var(--c-text-3)]">{isSelf ? 'You cannot change your own role.' : privilegeLocked ? 'Only a super admin can change a super admin.' : 'Enforced by the server on every request.'}</span></label>
      <label className="block"><span className="text-label font-medium text-[var(--c-text-2)]">Department</span>
        <select className="input-base mt-1" value={f.department} onChange={e => setF({ ...f, department: e.target.value })}>
          <option value="">Not set</option>{Object.entries(DEPARTMENT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
      <label className="block sm:col-span-2"><span className="text-label font-medium text-[var(--c-text-2)]">Reporting manager</span>
        <select className="input-base mt-1" value={f.reportingManagerId} onChange={e => setF({ ...f, reportingManagerId: e.target.value })}>
          <option value="">None / not confirmed</option>{managers.map(m => <option key={m.id} value={m.id}>{m.name}{m.title ? ` · ${m.title}` : ''}</option>)}</select>
        <span className="mt-1 block text-meta text-[var(--c-text-3)]">Only active employees; the server rejects loops in the reporting line.</span></label>
      <fieldset className="sm:col-span-2">
        <legend className="text-label font-medium text-[var(--c-text-2)]">Additional functions</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {Object.entries(FUNCTION_LABEL).map(([k, v]) => {
            const on = f.secondaryFunctions.includes(k);
            return <label key={k} className={`inline-flex h-9 cursor-pointer items-center gap-2 rounded-[var(--radius-chip)] border px-3 text-label focus-within:ring-2 focus-within:ring-[var(--c-focus)] ${on ? 'border-[var(--c-primary)] bg-[var(--c-primary)]/10 text-[var(--c-text)]' : 'border-[var(--c-border)] text-[var(--c-text-2)]'}`}>
              <input type="checkbox" className="sr-only" checked={on} onChange={() => setF({ ...f, secondaryFunctions: on ? f.secondaryFunctions.filter(x => x !== k) : [...f.secondaryFunctions, k] })} />{v}</label>;
          })}
        </div>
      </fieldset>
      <label className="block sm:col-span-2"><span className="text-label font-medium text-[var(--c-text-2)]">Admin note <span className="font-normal text-[var(--c-text-3)]">(visible to administrators only)</span></span>
        <textarea className="input-base mt-1 min-h-[72px]" value={f.adminNote} onChange={e => setF({ ...f, adminNote: e.target.value })} maxLength={1000} /></label>
      {sensitive && !isSelf && <div className="sm:col-span-2"><Banner tone="warning">Changing role or department signs this employee out immediately.</Banner></div>}
      {error && <div className="sm:col-span-2"><Banner tone="error">{error}</Banner></div>}
      {ok && <div className="sm:col-span-2"><Banner tone="success">{ok}</Banner></div>}
      <div className="sm:col-span-2 flex justify-end">
        <button type="submit" className="btn-primary h-10 disabled:opacity-50" disabled={busy || !dirty}>{busy ? <><Loader2 className="h-4 w-4 animate-spin" aria-hidden />Saving…</> : 'Save changes'}</button>
      </div>
    </form>
  );
}

function PagesTab({ employee }: { employee: AdminEmployee }) {
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');
  const leadership = ['admin', 'super_admin', 'ops'].includes(employee.role);
  useEffect(() => {
    api<{ pages: string[] }>(`/api/page-access/${employee.id}`)
      .then(r => setChecked(Object.fromEntries(r.pages.map(p => [p, true])))).catch(e => setError(msg(e))).finally(() => setLoading(false));
  }, [employee.id]);
  async function save() {
    setBusy(true); setError(''); setOk('');
    try { await api(`/api/page-access/${employee.id}`, { method: 'PUT', json: { pages: Object.keys(checked).filter(k => checked[k]) } }); setOk('Page access saved.'); }
    catch (e) { setError(msg(e)); } finally { setBusy(false); }
  }
  if (loading) return <p role="status" className="text-body text-[var(--c-text-3)]">Loading…</p>;
  return (
    <div className="space-y-3">
      <p className="text-body text-[var(--c-text-2)]">Extra pages beyond what this role already allows. Unticking removes only an explicit grant; data permissions stay enforced by the server regardless.</p>
      {leadership && <Banner tone="warning">{ROLE_LABEL[employee.role]} roles already include broad access. Explicit grants matter mostly for team members.</Banner>}
      <ul className="grid max-h-[320px] grid-cols-1 gap-1 overflow-y-auto sm:grid-cols-2">
        {NAV_SECTIONS.map(s => (
          <li key={s.href}><label className="flex min-h-9 cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 hover:bg-[var(--c-hover)]">
            <input type="checkbox" checked={!!checked[s.href]} onChange={e => setChecked(c => ({ ...c, [s.href]: e.target.checked }))} className="h-4 w-4 accent-[var(--c-primary)]" />
            <span className="text-label text-[var(--c-text)]">{s.label}</span><span className="ml-auto font-mono text-meta text-[var(--c-text-3)]">{s.href}</span></label></li>
        ))}
      </ul>
      {error && <Banner tone="error">{error}</Banner>}{ok && <Banner tone="success">{ok}</Banner>}
      <div className="flex justify-end"><button type="button" className="btn-primary h-10 disabled:opacity-50" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save page access'}</button></div>
    </div>
  );
}

function ClientsTab({ employee, onChanged }: { employee: AdminEmployee; onChanged: () => void }) {
  const [rows, setRows] = useState<Assignment[] | null>(null);
  const [clients, setClients] = useState<ClientOption[]>([]);
  const [clientId, setClientId] = useState('');
  const [fn, setFn] = useState('operations');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const canAssign = employee.accountStatus === 'active';
  const load = useCallback(() => api<Assignment[]>(`/api/users/${employee.id}/assignments`).then(setRows).catch(e => setError(msg(e))), [employee.id]);
  useEffect(() => { load(); api<ClientOption[]>('/api/clients').then(c => setClients(c.map(x => ({ id: x.id, name: x.name })))).catch(() => {}); }, [load]);

  async function add(e: React.FormEvent) {
    e.preventDefault(); if (!clientId) return;
    setBusy(true); setError('');
    try { await api(`/api/clients/${clientId}/assignments`, { method: 'POST', json: { userId: employee.id, function: fn } }); setClientId(''); await load(); onChanged(); }
    catch (err) { setError(msg(err)); } finally { setBusy(false); }
  }
  async function end(a: Assignment) {
    setBusy(true); setError('');
    try { await api(`/api/clients/${a.clientId}/assignments/${a.id}`, { method: 'DELETE' }); await load(); onChanged(); }
    catch (err) { setError(msg(err)); } finally { setBusy(false); }
  }
  return (
    <div className="space-y-4">
      <p className="text-body text-[var(--c-text-2)]">Clients this person works on, by function. Non-leadership staff see only clients they are assigned to or already working with; the server enforces this.</p>
      {rows === null ? <p role="status" className="text-body text-[var(--c-text-3)]">Loading…</p> : rows.length === 0 ? (
        <p className="rounded-[var(--radius-control)] border border-dashed border-[var(--c-border-strong)] px-4 py-6 text-center text-body text-[var(--c-text-3)]">No client assignments. Nothing has been assigned yet; assignments are confirmed by the CEO.</p>
      ) : (
        <ul className="divide-y divide-[var(--c-border)] rounded-[var(--radius-control)] border border-[var(--c-border)]">
          {rows.map(a => (
            <li key={a.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
              <div className="min-w-0"><p className="truncate text-label font-medium text-[var(--c-text)]">{a.clientName}{a.clientArchived && <span className="ml-2 text-meta text-[var(--c-text-3)]">archived</span>}</p>
                <p className="text-meta text-[var(--c-text-3)]">{ASSIGNMENT_FUNCTION_LABEL[a.function] ?? a.function} · since {new Date(a.assignedAt).toLocaleDateString('en-IN', { dateStyle: 'medium' })}</p></div>
              <button type="button" onClick={() => end(a)} disabled={busy} className="btn-ghost h-9 shrink-0" aria-label={`End ${ASSIGNMENT_FUNCTION_LABEL[a.function] ?? a.function} assignment for ${a.clientName}`}><X className="h-4 w-4" aria-hidden />End</button>
            </li>
          ))}
        </ul>
      )}
      {canAssign ? (
        <form onSubmit={add} className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <label className="block"><span className="text-label font-medium text-[var(--c-text-2)]">Client</span>
            <select className="input-base mt-1" value={clientId} onChange={e => setClientId(e.target.value)}><option value="">Select client</option>{clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
          <label className="block"><span className="text-label font-medium text-[var(--c-text-2)]">Function</span>
            <select className="input-base mt-1" value={fn} onChange={e => setFn(e.target.value)}>{TEAM_FUNCTIONS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <button type="submit" className="btn-primary h-10 disabled:opacity-50" disabled={busy || !clientId}><Plus className="h-4 w-4" aria-hidden />Assign</button>
        </form>
      ) : <Banner tone="warning">Only active employees can be assigned to clients.</Banner>}
      {error && <Banner tone="error">{error}</Banner>}
    </div>
  );
}

function AccountTab({ employee, isSelf, privilegeLocked, onChanged, onLink, onClose }: {
  employee: AdminEmployee; isSelf: boolean; privilegeLocked: boolean; onChanged: () => void; onLink: (e: AdminEmployee, k: LinkKind, i: Invitation) => void; onClose: () => void;
}) {
  const [pending, setPending] = useState<'reset' | 'disable' | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const first = employee.name.split(' ')[0];

  async function run(kind: 'invite' | 'reset' | 'reactivate' | 'disable') {
    setBusy(true); setError('');
    try {
      if (kind === 'disable') {
        await api(`/api/users/${employee.id}/disable`, { method: 'POST', json: { reason: reason || undefined } });
        onChanged(); onClose(); return;
      }
      const path = { invite: 'invitations', reset: 'admin-reset-password', reactivate: 'reactivate' }[kind];
      const res = await api<{ invitation: Invitation }>(`/api/users/${employee.id}/${path}`, { method: 'POST' });
      onChanged(); onLink(employee, kind, res.invitation);
    } catch (err) { setError(msg(err)); setPending(null); } finally { setBusy(false); }
  }

  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-1 gap-3 text-label sm:grid-cols-3">
        <div><dt className="text-meta text-[var(--c-text-3)]">Status</dt><dd className="text-[var(--c-text)]">{STATUS_LABEL[employee.accountStatus]}</dd></div>
        <div><dt className="text-meta text-[var(--c-text-3)]">Open tasks (kept on record)</dt><dd className="tabular text-[var(--c-text)]">{employee.openTasks}</dd></div>
        <div><dt className="text-meta text-[var(--c-text-3)]">Client assignments</dt><dd className="tabular text-[var(--c-text)]">{employee.activeAssignments}</dd></div>
        {employee.accountStatus === 'disabled' && <div className="sm:col-span-3"><dt className="text-meta text-[var(--c-text-3)]">Disabled</dt>
          <dd className="text-[var(--c-text)]">{employee.deactivatedAt ? new Date(employee.deactivatedAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : ''}{employee.deactivationReason ? ` · ${employee.deactivationReason}` : ''}</dd></div>}
        {employee.pendingLinkExpiresAt && <div className="sm:col-span-3"><dt className="text-meta text-[var(--c-text-3)]">Setup link</dt><dd className="text-[var(--c-text)]">Outstanding, expires {new Date(employee.pendingLinkExpiresAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</dd></div>}
      </dl>

      {privilegeLocked && <Banner tone="warning">Only a super admin can change the account of a super admin.</Banner>}
      {isSelf && <Banner tone="warning">This is your own account: it cannot be disabled here.</Banner>}
      {employee.isDemo && <Banner tone="warning">Local demo account. It has no password to reset.</Banner>}

      {!pending && !privilegeLocked && !employee.isDemo && (
        <div className="flex flex-wrap gap-2">
          {employee.accountStatus === 'invited' && <button type="button" className="btn-primary h-10" disabled={busy} onClick={() => run('invite')}>Issue a new invitation link</button>}
          {employee.accountStatus === 'active' && <button type="button" className="btn-outlined h-10" onClick={() => setPending('reset')}>Reset access…</button>}
          {employee.accountStatus === 'active' && !isSelf && <button type="button" className="btn-outlined h-10 !text-[var(--c-error)]" onClick={() => setPending('disable')}>Disable account…</button>}
          {employee.accountStatus === 'disabled' && <button type="button" className="btn-primary h-10" disabled={busy} onClick={() => run('reactivate')}>Reactivate and issue setup link</button>}
        </div>
      )}

      {pending === 'reset' && (
        <div className="space-y-3 rounded-[var(--radius-control)] border border-[var(--c-warning)]/50 bg-[var(--c-warning)]/10 p-4">
          <p className="flex items-start gap-2 text-body text-[var(--c-text)]"><ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[var(--c-warning)]" aria-hidden />
            {first}’s current password stops working and every session ends right away. You receive a single-use link for {first} to choose a new password. You never see or set a password.</p>
          <div className="flex gap-2"><button type="button" className="btn-primary h-10" disabled={busy} onClick={() => run('reset')}>{busy ? 'Working…' : 'Reset access'}</button><button type="button" className="btn-ghost h-10" onClick={() => setPending(null)}>Cancel</button></div>
        </div>
      )}
      {pending === 'disable' && (
        <div className="space-y-3 rounded-[var(--radius-control)] border border-[var(--c-error)]/50 bg-[var(--c-error)]/10 p-4">
          <p className="flex items-start gap-2 text-body text-[var(--c-text)]"><ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[var(--c-error)]" aria-hidden />
            {first} is signed out immediately and cannot sign in again. Tasks, comments, time logs and audit history stay attributed to {first}; nothing is deleted. Open work is not reassigned automatically.</p>
          <label className="block"><span className="text-label font-medium text-[var(--c-text-2)]">Reason (kept in the audit trail)</span>
            <input className="input-base mt-1" value={reason} onChange={e => setReason(e.target.value)} maxLength={500} data-autofocus /></label>
          <div className="flex gap-2"><button type="button" className="btn-primary h-10 !bg-[var(--c-error)]" disabled={busy} onClick={() => run('disable')}>{busy ? 'Working…' : 'Disable account'}</button><button type="button" className="btn-ghost h-10" onClick={() => setPending(null)}>Cancel</button></div>
        </div>
      )}
      {error && <Banner tone="error">{error}</Banner>}
    </div>
  );
}
