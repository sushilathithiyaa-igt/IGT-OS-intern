'use client';

import { FormDialog, INPUT, Lbl } from '@/components/hr/shared';
import { eventWord, type Evidence, type RecordEvent } from '@/lib/approvals';
import { clockTime, shortDate } from '@/lib/format';
import { send } from '@/lib/hr';
import { dayOf } from '@/lib/taskDates';
import { API_BASE } from '@/lib/useApi';

// What decisions and commitments share: documents, history, and the dialog that adds a document.
export const field = (f: FormData, k: string) => String(f.get(k) ?? '').trim() || null;
export const when = (iso: string) => `${shortDate(dayOf(iso))}, ${clockTime(iso)}`;

export function Files({ base, files }: { base: string; files: Evidence[] }) {
  if (!files.length) return <p className="text-text-2">Nothing added yet.</p>;
  return <ul>{files.map(f => <li key={f.id} className="border-b border-border py-2 last:border-0"><a className="font-medium text-primary underline-offset-2 hover:underline [overflow-wrap:anywhere]" href={f.url ?? `${API_BASE}${base}/evidence/${f.id}`} target="_blank" rel="noopener noreferrer">{f.label}</a><small className="block text-label text-text-2">{f.fileName ?? 'Link'}, added by {f.by ?? 'somebody who left'} on {shortDate(dayOf(f.at))}</small></li>)}</ul>;
}
const FIELD: Record<string, string> = { due_on: 'date', owner_id: 'accountable person', title: 'title', amount: 'amount', reason: 'reason', details: 'details', branch_id: 'branch', task_id: 'task', project_id: 'project', meeting_id: 'meeting', decision: 'wording', rationale: 'reason', maker_id: 'who decided', decided_on: 'day decided', effective_on: 'start day', supersedes_id: 'what it replaces', scope: 'scope', audience: 'readers', category: 'kind', review_on: 'review day', client_id: 'client', department: 'department', organisation: 'company', contact_name: 'contact person', contact_phone: 'phone', contact_email: 'e-mail', city: 'city', source: 'where they come from', services: 'services', need: 'what they need', one_time: 'project fee', monthly: 'monthly fee', fee: 'fee', ad_costs: 'advertising costs' };
export function History({ events }: { events: RecordEvent[] }) {
  return <ol>{events.map(e => {
    const c = e.changes ?? {}, fields = Array.isArray(c.fields) ? (c.fields as string[]) : ['edited', 'confirmed'].includes(e.kind) ? Object.keys(c) : [], before = (c.before ?? {}) as Record<string, string | null>, due = c.due_on as { from?: string; to?: string } | undefined;
    return <li key={e.id} className="border-b border-border py-2 last:border-0"><b className="font-medium">{eventWord(e.kind)}</b> <span className="text-label text-text-2">by {e.by ?? 'somebody who left'}, {when(e.at)}, version {e.version}</span>
      {fields.length > 0 && <small className="block text-label text-text-2">Changed: {fields.map(k => FIELD[k] ?? k).join(', ')}{due?.to ? ` (${due.from ? shortDate(due.from) : 'no date'} to ${shortDate(due.to)})` : ''}</small>}
      {before.decision && <details className="text-label text-text-2"><summary className="cursor-pointer py-1">Earlier wording</summary><p className="whitespace-pre-wrap">{before.decision}</p></details>}
      {e.note && <p className="[overflow-wrap:anywhere]">{e.note}</p>}</li>;
  })}</ol>;
}
export function AddFile({ base, title, onClose, onDone }: { base: string; title: string; onClose: () => void; onDone: () => void }) {
  return <FormDialog title="Add a document" subtitle={title} submit="Add" onClose={onClose} onSend={async f => { const file = f.get('file'); if (file instanceof File && !file.size) f.delete('file'); if (!field(f, 'url')) f.delete('url'); await send(`${base}/evidence`, f); onDone(); }}>
    <Lbl label="Name" wide><input name="label" required maxLength={200} className={INPUT} data-autofocus /></Lbl>
    <Lbl label="Link" hint="Add a link or a file, not both"><input name="url" type="url" maxLength={1000} placeholder="https://" className={INPUT} /></Lbl><Lbl label="File" hint="PDF, image or Office file"><input name="file" type="file" className={INPUT} /></Lbl></FormDialog>;
}
/** A single free-text answer, for steps that need a reason. */
export function Reason({ title, subtitle, label, hint, submit, danger, optional, onSend, onClose, children }: { title: string; subtitle?: string; label: string; hint?: string; submit: string; danger?: boolean; optional?: boolean; onSend: (note: string | null, f: FormData) => Promise<unknown>; onClose: () => void; children?: React.ReactNode }) {
  return <FormDialog title={title} subtitle={subtitle} submit={submit} danger={danger} onClose={onClose} onSend={f => onSend(field(f, 'note'), f)}>{children}<Lbl label={label} hint={hint} wide><textarea name="note" rows={3} maxLength={1000} required={!optional} className={INPUT} data-autofocus={!children || undefined} /></Lbl></FormDialog>;
}
