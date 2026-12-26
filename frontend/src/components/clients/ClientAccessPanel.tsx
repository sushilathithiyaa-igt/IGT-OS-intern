'use client';

import { useCallback, useEffect, useState } from 'react';
import { Archive, ArchiveRestore, Plus, X } from 'lucide-react';
import Panel from '@/components/ui/Panel';
import StatusChip from '@/components/ui/StatusChip';
import { useConfirm } from '@/contexts/ConfirmContext';
import { useApp } from '@/contexts/AppContext';
import { api, ApiError, ASSIGNMENT_FUNCTION_LABEL, TEAM_FUNCTIONS } from '@/lib/adminApi';

interface Assignment { id: string; userId: string; userName: string; userStatus: string; function: string; note: string | null; assignedAt: string }
interface Person { id: string; name: string; accountStatus: string }
const msg = (e: unknown) => (e instanceof ApiError ? e.message : 'Could not reach the server.');

// Who works on this client (by function) and the archive/restore control. Leadership manages; operations may read.
// Archiving hides the client from default lists and new work but deletes nothing; restoring brings it back. Both are audited by the server.
export default function ClientAccessPanel({ client, canEdit, onChanged }: { client: any; canEdit: boolean; onChanged: (patch: Record<string, unknown>) => void }) {
  const confirm = useConfirm();
  const { reloadData } = useApp();
  const [rows, setRows] = useState<Assignment[] | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [userId, setUserId] = useState('');
  const [fn, setFn] = useState('operations');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reason, setReason] = useState('');
  const archived = !!client.archived_at;

  const load = useCallback(() => api<Assignment[]>(`/api/clients/${client.id}/assignments`).then(setRows).catch(e => setError(msg(e))), [client.id]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (canEdit) api<Person[]>('/api/users').then(u => setPeople(u.filter(p => p.accountStatus === 'active'))).catch(() => {}); }, [canEdit]);

  async function add(e: React.FormEvent) {
    e.preventDefault(); if (!userId) return;
    setBusy(true); setError('');
    try { await api(`/api/clients/${client.id}/assignments`, { method: 'POST', json: { userId, function: fn } }); setUserId(''); await load(); }
    catch (err) { setError(msg(err)); } finally { setBusy(false); }
  }
  async function end(a: Assignment) {
    setBusy(true); setError('');
    try { await api(`/api/clients/${client.id}/assignments/${a.id}`, { method: 'DELETE' }); await load(); }
    catch (err) { setError(msg(err)); } finally { setBusy(false); }
  }
  async function toggleArchive() {
    const verb = archived ? 'Restore' : 'Archive';
    const text = archived
      ? `Restore ${client.name}? It returns to the default client lists.`
      : `Archive ${client.name}? It leaves the default lists and cannot receive new tasks. Tasks, history and audit records are kept, and you can restore it at any time.`;
    if (!(await confirm(text, { confirmLabel: verb, danger: !archived }))) return;
    setBusy(true); setError('');
    try {
      const res = await api<{ archived: boolean }>(`/api/clients/${client.id}/${archived ? 'restore' : 'archive'}`, { method: 'POST', json: archived ? {} : { reason: reason || undefined } });
      onChanged({ archived_at: res.archived ? new Date().toISOString() : null }); setReason(''); reloadData();
    } catch (err) { setError(msg(err)); } finally { setBusy(false); }
  }

  return (
    <Panel id="access" title="Team & access" subtitle="Non-leadership staff see only clients they are assigned to or already work with."
      actions={archived ? <StatusChip tone="warning">Archived</StatusChip> : undefined}>
      {archived && <p role="status" className="mb-4 rounded-[var(--radius-control)] border border-[var(--c-warning)]/40 bg-[var(--c-warning)]/10 px-3 py-2 text-label text-[var(--c-text)]">Archived{client.archive_reason ? `: ${client.archive_reason}` : ''}. Hidden from default lists; history is preserved.</p>}
      {rows === null ? <p role="status" className="text-body text-[var(--c-text-3)]">Loading…</p> : rows.length === 0 ? (
        <p className="rounded-[var(--radius-control)] border border-dashed border-[var(--c-border-strong)] px-4 py-5 text-center text-body text-[var(--c-text-3)]">No one is assigned yet. Assignments are confirmed by the CEO and are never guessed.</p>
      ) : (
        <ul className="divide-y divide-[var(--c-border)] rounded-[var(--radius-control)] border border-[var(--c-border)]">
          {rows.map(a => (
            <li key={a.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
              <div className="min-w-0"><p className="truncate text-label font-medium text-[var(--c-text)]">{a.userName}{a.userStatus !== 'active' && <span className="ml-2 text-meta text-[var(--c-warning)]">{a.userStatus}</span>}</p>
                <p className="text-meta text-[var(--c-text-3)]">{ASSIGNMENT_FUNCTION_LABEL[a.function] ?? a.function} · since {new Date(a.assignedAt).toLocaleDateString('en-IN', { dateStyle: 'medium' })}</p></div>
              {canEdit && <button type="button" disabled={busy} onClick={() => end(a)} className="btn-ghost h-9 shrink-0" aria-label={`End ${ASSIGNMENT_FUNCTION_LABEL[a.function] ?? a.function} assignment for ${a.userName}`}><X className="h-4 w-4" aria-hidden />End</button>}
            </li>
          ))}
        </ul>
      )}

      {canEdit && !archived && (
        <form onSubmit={add} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <label className="block"><span className="text-label font-medium text-[var(--c-text-2)]">Employee</span>
            <select className="input-base mt-1" value={userId} onChange={e => setUserId(e.target.value)}><option value="">Select employee</option>{people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          <label className="block"><span className="text-label font-medium text-[var(--c-text-2)]">Function</span>
            <select className="input-base mt-1" value={fn} onChange={e => setFn(e.target.value)}>{TEAM_FUNCTIONS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <button type="submit" disabled={busy || !userId} className="btn-primary h-10 disabled:opacity-50"><Plus className="h-4 w-4" aria-hidden />Assign</button>
        </form>
      )}

      {canEdit && (
        <div className="mt-5 flex flex-wrap items-end gap-3 border-t border-[var(--c-border)] pt-4">
          {!archived && <label className="block min-w-[14rem] flex-1"><span className="text-label font-medium text-[var(--c-text-2)]">Archive reason <span className="font-normal text-[var(--c-text-3)]">(optional, audited)</span></span>
            <input className="input-base mt-1" value={reason} onChange={e => setReason(e.target.value)} maxLength={500} /></label>}
          <button type="button" disabled={busy} onClick={toggleArchive} className={`btn-outlined h-10 ${archived ? '' : '!text-[var(--c-error)]'}`}>
            {archived ? <><ArchiveRestore className="h-4 w-4" aria-hidden />Restore client</> : <><Archive className="h-4 w-4" aria-hidden />Archive client</>}</button>
        </div>
      )}
      {error && <p role="alert" className="mt-3 rounded-[var(--radius-control)] border border-[var(--c-error)]/40 bg-[var(--c-error)]/10 px-3 py-2 text-label text-[var(--c-error)]">{error}</p>}
    </Panel>
  );
}
