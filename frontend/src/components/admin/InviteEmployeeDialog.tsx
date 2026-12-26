'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import Dialog from '@/components/ui/Dialog';
import { api, ApiError, AdminEmployee, Invitation, DEPARTMENT_LABEL, FUNCTION_LABEL, ROLE_LABEL } from '@/lib/adminApi';

const INVITE_ROLES = ['team', 'ops', 'admin', 'viewer'];

export default function InviteEmployeeDialog({ employees, onClose, onCreated }: {
  employees: AdminEmployee[]; onClose: () => void; onCreated: (user: { id: string; name: string }, invitation: Invitation) => void;
}) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [title, setTitle] = useState('');
  const [role, setRole] = useState('team');
  const [department, setDepartment] = useState('');
  const [managerId, setManagerId] = useState('');
  const [functions, setFunctions] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const managers = employees.filter(e => e.accountStatus === 'active');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const res = await api<{ user: { id: string; name: string }; invitation: Invitation }>('/api/users', {
        method: 'POST',
        json: { name, email, title: title || undefined, role, department: department || undefined, reportingManagerId: managerId || undefined, secondaryFunctions: functions },
      });
      onCreated(res.user, res.invitation);
    } catch (err) { setError(err instanceof ApiError ? err.message : 'Could not reach the server.'); } finally { setBusy(false); }
  }

  return (
    <Dialog title="Invite an employee" subtitle="They receive a single-use setup link and choose their own password." onClose={onClose}
      footer={<>
        <button type="button" className="btn-ghost h-10" onClick={onClose}>Cancel</button>
        <button type="submit" form="invite-form" className="btn-primary h-10 disabled:opacity-50" disabled={busy || !name.trim() || !email.trim()}>
          {busy ? <><Loader2 className="h-4 w-4 animate-spin" aria-hidden />Creating…</> : 'Create invitation'}
        </button>
      </>}>
      <form id="invite-form" onSubmit={submit} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <label className="block"><span className="text-label font-medium text-[var(--c-text-2)]">Full name</span>
          <input className="input-base mt-1" value={name} onChange={e => setName(e.target.value)} required maxLength={120} data-autofocus autoComplete="off" /></label>
        <label className="block"><span className="text-label font-medium text-[var(--c-text-2)]">Work email</span>
          <input className="input-base mt-1" type="email" value={email} onChange={e => setEmail(e.target.value)} required maxLength={200} autoComplete="off" /></label>
        <label className="block sm:col-span-2"><span className="text-label font-medium text-[var(--c-text-2)]">Job title</span>
          <input className="input-base mt-1" value={title} onChange={e => setTitle(e.target.value)} maxLength={120} placeholder="As confirmed by the CEO, e.g. Graphic Designer" /></label>
        <label className="block"><span className="text-label font-medium text-[var(--c-text-2)]">Access role</span>
          <select className="input-base mt-1" value={role} onChange={e => setRole(e.target.value)}>{INVITE_ROLES.map(r => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select></label>
        <label className="block"><span className="text-label font-medium text-[var(--c-text-2)]">Department</span>
          <select className="input-base mt-1" value={department} onChange={e => setDepartment(e.target.value)}>
            <option value="">Not set</option>{Object.entries(DEPARTMENT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label className="block sm:col-span-2"><span className="text-label font-medium text-[var(--c-text-2)]">Reporting manager</span>
          <select className="input-base mt-1" value={managerId} onChange={e => setManagerId(e.target.value)}>
            <option value="">None / not confirmed</option>{managers.map(m => <option key={m.id} value={m.id}>{m.name}{m.title ? ` · ${m.title}` : ''}</option>)}</select></label>
        <fieldset className="sm:col-span-2">
          <legend className="text-label font-medium text-[var(--c-text-2)]">Additional functions <span className="font-normal text-[var(--c-text-3)]">(optional)</span></legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {Object.entries(FUNCTION_LABEL).map(([k, v]) => {
              const on = functions.includes(k);
              return <label key={k} className={`inline-flex h-9 cursor-pointer items-center gap-2 rounded-[var(--radius-chip)] border px-3 text-label focus-within:ring-2 focus-within:ring-[var(--c-focus)] ${on ? 'border-[var(--c-primary)] bg-[var(--c-primary)]/10 text-[var(--c-text)]' : 'border-[var(--c-border)] text-[var(--c-text-2)]'}`}>
                <input type="checkbox" className="sr-only" checked={on} onChange={() => setFunctions(f => on ? f.filter(x => x !== k) : [...f, k])} />{v}</label>;
            })}
          </div>
        </fieldset>
        {error && <p role="alert" className="sm:col-span-2 rounded-[var(--radius-control)] border border-[var(--c-error)]/40 bg-[var(--c-error)]/10 px-3 py-2 text-label text-[var(--c-error)]">{error}</p>}
      </form>
    </Dialog>
  );
}
