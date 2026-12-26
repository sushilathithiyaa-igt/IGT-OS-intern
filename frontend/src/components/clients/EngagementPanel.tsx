'use client';

import { useRef, useState } from 'react';
import { FileText } from 'lucide-react';
import Panel from '@/components/ui/Panel';
import StatusChip from '@/components/ui/StatusChip';
import ProvenanceBadge from '@/components/ui/ProvenanceBadge';
import { useConfirm } from '@/contexts/ConfirmContext';
import { useApp } from '@/contexts/AppContext';
import { ENGAGEMENT_ORDER, ENGAGEMENT_TONE } from '@/lib/clientEngagement';

const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

// Engagement status for one client (raw API row). Leadership can change it: the server records who, when, from -> to; nothing is deleted.
export default function EngagementPanel({ client, canEdit, onChanged }: { client: any; canEdit: boolean; onChanged: (row: any) => void }) {
  const confirm = useConfirm();
  const { reloadData } = useApp();
  const status: string | null = client.engagement_status ?? null;
  const [next, setNext] = useState<string>(status ?? ENGAGEMENT_ORDER[0]);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false); // double-submit guard (the server is also idempotent)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const services: string[] = client.services || [];

  const save = async () => {
    if (next === status || inFlight.current) return;
    inFlight.current = true;
    const warn = next === 'Completed / Historical' ? 'Completed / Historical clients take no new current tasks.' : next === 'On Hold' ? 'On Hold clients leave default workload metrics and automatic allocation.' : '';
    if (!(await confirm(`Change ${client.name} from "${status ?? 'unclassified'}" to "${next}"? ${warn}`.trim(), { confirmLabel: 'Change status', danger: next !== 'Active Retainer' && next !== 'Active Project' }))) { inFlight.current = false; return; }
    setSaving(true); setMsg(null);
    try {
      const res = await fetch(`${API}/api/clients/${client.id}/engagement`, { method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ engagementStatus: next, note: note || undefined }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
      onChanged(body); setNote(''); setMsg({ ok: true, text: `Saved: ${body.engagement_status}. The change is in the audit log.` });
      reloadData();
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }); } finally { setSaving(false); inFlight.current = false; }
  };

  return (
    <Panel id="engagement" title="Engagement status" subtitle={client.engagement_confirmed_on ? `Confirmed ${String(client.engagement_confirmed_on).slice(0, 10)}` : 'Not in the client master'}
      actions={<ProvenanceBadge kind={status ? 'VALIDATED MANUAL IMPORT' : 'UNKNOWN'} note={client.data_source || 'No status has been confirmed for this client'} />}>
      <div className="flex flex-wrap items-center gap-3">
        <StatusChip tone={status ? ENGAGEMENT_TONE[status as keyof typeof ENGAGEMENT_TONE] : 'neutral'}>{status ?? 'Unclassified'}</StatusChip>
        {client.assignment_review_required && <span className="text-label text-[var(--c-text-2)]">Owner: unassigned (to confirm)</span>}
        {client.source_reference && <a href={client.source_reference} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-label font-medium text-[var(--c-primary)] hover:underline"><FileText className="w-4 h-4" aria-hidden />Source document</a>}
      </div>
      {services.length > 0 && (
        <div className="mt-4">
          <h3 className="text-label font-semibold text-[var(--c-text)]">Services (preserved from the client master)</h3>
          <ul className="mt-2 flex flex-wrap gap-1.5">{services.map(s => <li key={s} className="rounded-[var(--radius-chip)] bg-[var(--c-surface-2)] px-2 py-0.5 text-meta text-[var(--c-text-2)]">{s}</li>)}</ul>
          {client.service_scope_review_required && <p className="mt-2 text-label text-[var(--c-warning)]">Scope pending verification: current contracted quantities and deliverables are not confirmed.</p>}
        </div>
      )}
      {client.engagement_note && <p className="mt-3 text-label text-[var(--c-text-2)]">{client.engagement_note}</p>}
      {canEdit && (
        <div className="mt-5 flex flex-wrap items-end gap-3 border-t border-[var(--c-border)] pt-4">
          <label className="flex flex-col gap-1 min-w-[12rem]"><span className="text-meta font-medium text-[var(--c-text-2)]">Change status</span>
            <select value={next} onChange={e => setNext(e.target.value)} className="input-base h-9 !py-0">{ENGAGEMENT_ORDER.map(s => <option key={s}>{s}</option>)}</select></label>
          <label className="flex flex-col gap-1 flex-1 min-w-[12rem]"><span className="text-meta font-medium text-[var(--c-text-2)]">Note (optional, audited)</span>
            <input value={note} onChange={e => setNote(e.target.value)} maxLength={500} className="input-base h-9 !py-0" /></label>
          <button type="button" onClick={save} disabled={saving || next === status} className="btn-primary h-9 disabled:opacity-50">{saving ? 'Saving…' : 'Save status'}</button>
        </div>
      )}
      {msg && <p role={msg.ok ? 'status' : 'alert'} className="mt-3 text-label" style={{ color: msg.ok ? 'var(--c-success)' : 'var(--c-error)' }}>{msg.text}</p>}
    </Panel>
  );
}
