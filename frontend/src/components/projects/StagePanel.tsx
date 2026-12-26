'use client';

import { useState } from 'react';
import { Check, Circle, CircleDot, OctagonAlert } from 'lucide-react';
import Dialog from '@/components/ui/Dialog';
import Panel from '@/components/ui/Panel';
import StatusChip from '@/components/ui/StatusChip';
import { useApp } from '@/contexts/AppContext';
import { isAssignable } from '@/lib/data';
import { api, ApiError } from '@/lib/adminApi';
import { dueText, plural, shortDate } from '@/lib/format';
import { dayOf, localDay } from '@/lib/taskDates';

export interface Stage { id: string; position: number; name: string; kind: 'work' | 'review' | 'client_approval' | 'release'; status: 'pending' | 'active' | 'blocked' | 'done'; owner_id: string | null; owner_name: string | null; due_date: string | null; completed_at: string | null; completed_by_name: string | null; approved_by_client: string | null; blocked_reason: string | null; revisions: number }
type Action = 'complete' | 'approve' | 'request_changes' | 'block' | 'unblock' | 'update' | 'add';
const KIND = { work: 'Work', review: 'Internal check', client_approval: 'Client approval', release: 'Release' };
const TITLE: Record<Action, string> = { complete: 'Finish this stage', approve: 'Approve', request_changes: 'Ask for changes', block: 'Mark as blocked', unblock: 'Clear the blocker', update: 'Owner and due date', add: 'Add a milestone' };

/** The delivery workflow of one project. The buttons mirror the server's rules: the stage owner does the work, the lead or operations decide checks, client answers and the release. */
export default function StagePanel({ projectId, stages, lead, userId, closed, onChanged }: { projectId: string; stages: Stage[]; lead: boolean; userId?: string; closed: boolean; onChanged: () => void }) {
  const [act, setAct] = useState<{ action: Action; stage?: Stage } | null>(null);
  const today = localDay(), done = stages.filter(s => s.status === 'done').length;
  if (!stages.length && !lead) return null;
  return (
    <Panel id="stages" title="Milestones" subtitle={stages.length ? `${done} of ${stages.length} finished` : 'Add milestones to track who is responsible for each step and by when.'}
      actions={lead && !closed ? <button type="button" className="link-btn" onClick={() => setAct({ action: 'add' })}>Add milestone</button> : undefined}>
      <ol>{stages.map(s => {
        const current = s.status === 'active' || s.status === 'blocked', owner = s.owner_id === userId, gate = s.kind === 'review' || s.kind === 'client_approval';
        const Icon = s.status === 'done' ? Check : s.status === 'blocked' ? OctagonAlert : s.status === 'active' ? CircleDot : Circle, due = dayOf(s.due_date);
        const button = (action: Action, label: string, primary = false) => <button type="button" className={`${primary ? 'btn-primary' : 'btn-secondary'} btn-sm`} onClick={() => setAct({ action, stage: s })}>{label}<span className="sr-only">: {s.name}</span></button>;
        return (
          <li key={s.id} aria-current={current ? 'step' : undefined} className="flex flex-wrap items-start gap-x-3 gap-y-2 border-b border-border py-3 last:border-0">
            <Icon aria-hidden className={`mt-0.5 h-[18px] w-[18px] flex-none ${s.status === 'done' ? 'text-success' : s.status === 'blocked' ? 'text-error' : current ? 'text-primary' : 'text-text-2'}`} />
            <div className="min-w-0 flex-1 basis-48 [overflow-wrap:anywhere]">
              <p className={current ? 'font-semibold' : 'font-medium'}>{s.name} <span className="ml-1 text-label font-normal text-text-2">{KIND[s.kind]}</span></p>
              <p className="text-label text-text-2">{s.status === 'done' ? `Finished ${s.completed_at ? shortDate(dayOf(s.completed_at)) : ''}${s.approved_by_client ? `, approved by ${s.approved_by_client} (client)` : s.completed_by_name ? ` by ${s.completed_by_name}` : ''}`
                : <>{s.owner_name ?? 'No owner'} · <span className={current && due && due < today ? 'text-error' : ''}>{due ? dueText(due, today) : 'No due date'}</span></>}{s.revisions > 0 && ` · ${plural(s.revisions, 'revision')}`}</p>
              {s.status === 'blocked' && <p className="mt-1 text-label text-error">Blocked: {s.blocked_reason}</p>}
            </div>
            {current && <StatusChip tone={s.status === 'blocked' ? 'danger' : 'primary'}>{s.status === 'blocked' ? 'Blocked' : 'Now'}</StatusChip>}
            {!closed && s.status !== 'done' && (lead || (current && owner)) && <div className="flex basis-full flex-wrap gap-2 pl-[30px]">
              {s.status === 'active' && (s.kind === 'work' ? button('complete', 'Finish', true) : lead && (gate ? <>{button('approve', 'Approve', true)}{button('request_changes', 'Ask for changes')}</> : button('complete', 'Release', true)))}
              {s.status === 'active' && button('block', 'Blocked')}{s.status === 'blocked' && button('unblock', 'Clear blocker', true)}
              {lead && button('update', 'Edit')}
            </div>}
          </li>);
      })}</ol>
      {act && <StageDialog projectId={projectId} {...act} onClose={() => setAct(null)} onDone={() => { setAct(null); onChanged(); }} />}
    </Panel>
  );
}

function StageDialog({ projectId, action, stage, onClose, onDone }: { projectId: string; action: Action; stage?: Stage; onClose: () => void; onDone: () => void }) {
  const { state } = useApp();
  const [form, setForm] = useState({ note: '', approvedByClient: '', name: '', kind: 'work', ownerId: stage?.owner_id ?? '', dueDate: dayOf(stage?.due_date) });
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm({ ...form, [k]: e.target.value });
  const people = action === 'add' || action === 'update', client = action === 'approve' && stage?.kind === 'client_approval', must = action === 'block' || action === 'request_changes';
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('');
    const json = action === 'add' ? { name: form.name, kind: form.kind, ownerId: form.ownerId || undefined, dueDate: form.dueDate || null }
      : action === 'update' ? { action, ownerId: form.ownerId || undefined, dueDate: form.dueDate || null } : { action, note: form.note, approvedByClient: form.approvedByClient };
    try { await api(`/api/projects/${projectId}/stages${stage ? `/${stage.id}` : ''}`, { method: stage ? 'PATCH' : 'POST', json }); onDone(); }
    catch (err) { setError(err instanceof ApiError ? err.message : 'The server could not be reached.'); setBusy(false); }
  };
  const label = 'block text-label font-medium text-text-2';
  return (
    <Dialog title={TITLE[action]} subtitle={stage?.name} onClose={onClose} size="sm" footer={<><button type="button" className="btn-secondary" onClick={onClose}>Cancel</button><button form="stage-form" className="btn-primary" disabled={busy}>{busy ? 'Saving…' : action === 'add' ? 'Add' : 'Save'}</button></>}>
      <form id="stage-form" onSubmit={submit} className="grid gap-3">
        {action === 'add' && <><label className={label}>Milestone name<input required maxLength={120} className="input-base mt-1" value={form.name} onChange={set('name')} /></label>
          <label className={label}>Type<select className="input-base mt-1" value={form.kind} onChange={set('kind')}>{Object.entries(KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label></>}
        {people && <><label className={label}>Responsible<select className="input-base mt-1" value={form.ownerId} onChange={set('ownerId')}><option value="">{action === 'add' ? 'Project lead' : 'Keep as it is'}</option>{state.teamMembers.filter(isAssignable).map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
          <label className={label}>Due date<input type="date" className="input-base mt-1" value={form.dueDate} onChange={set('dueDate')} /></label></>}
        {client && <label className={label}>Who approved it at the client?<input required maxLength={200} className="input-base mt-1" value={form.approvedByClient} onChange={set('approvedByClient')} /></label>}
        {!people && <label className={label}>{action === 'block' ? 'What is blocking it?' : action === 'request_changes' ? 'What needs to change?' : 'Note (optional)'}<textarea rows={3} required={must} maxLength={1000} className="input-base mt-1" value={form.note} onChange={set('note')} /></label>}
        {action === 'request_changes' && <p className="text-label text-text-2">The last work stage opens again, and everything after it is checked again.</p>}
        {error && <p role="alert" className="text-error">{error}</p>}
      </form>
    </Dialog>
  );
}
