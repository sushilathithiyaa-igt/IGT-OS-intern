'use client';

import { useState } from 'react';
import Dialog from '@/components/ui/Dialog';
import { api, ApiError } from '@/lib/adminApi';

export interface Branch { id: string; name: string; city: string | null; is_active: boolean; address?: string | null; contact_name?: string | null; contact_phone?: string | null }
const FIELDS = [['name', 'Branch name', 120], ['city', 'City', 120], ['address', 'Address', 500], ['contactName', 'Contact person', 120], ['contactPhone', 'Contact phone', 40]] as const;

/** Adds or edits one branch of a client. A closed branch keeps its history and leaves the pickers. */
export default function BranchDialog({ clientId, branch, onClose, onSaved }: { clientId: string; branch?: Branch; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState<Record<string, string>>({ name: branch?.name ?? '', city: branch?.city ?? '', address: branch?.address ?? '', contactName: branch?.contact_name ?? '', contactPhone: branch?.contact_phone ?? '' });
  const [active, setActive] = useState(branch?.is_active ?? true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('');
    try { await api(`/api/clients/${clientId}/branches${branch ? `/${branch.id}` : ''}`, { method: branch ? 'PATCH' : 'POST', json: { ...form, ...(branch ? { isActive: active } : {}) } }); onSaved(); onClose(); }
    catch (err) { setError(err instanceof ApiError ? err.message : 'The server could not be reached.'); setBusy(false); }
  };
  return (
    <Dialog title={branch ? 'Edit branch' : 'Add branch'} onClose={onClose} footer={<><button type="button" className="btn-secondary" onClick={onClose}>Cancel</button><button form="branch-form" className="btn-primary" disabled={busy || !form.name.trim()}>{busy ? 'Saving…' : 'Save branch'}</button></>}>
      <form id="branch-form" onSubmit={save} className="grid gap-3 sm:grid-cols-2">
        {FIELDS.map(([k, label, max]) => <label key={k} className={`block text-label font-medium text-text-2 ${k === 'address' ? 'sm:col-span-2' : ''}`}>{label}<input className="input-base mt-1" maxLength={max} required={k === 'name'} value={form[k]} onChange={e => setForm({ ...form, [k]: e.target.value })} /></label>)}
        {branch && <label className="flex min-h-11 items-center gap-2 sm:col-span-2"><input type="checkbox" checked={active} onChange={e => setActive(e.target.checked)} />This branch is open</label>}
        {error && <p role="alert" className="text-error sm:col-span-2">{error}</p>}
      </form>
    </Dialog>
  );
}
