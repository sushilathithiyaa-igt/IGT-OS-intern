'use client';

import { useState } from 'react';
import PersonField from '@/components/access/PersonField';
import { Fact, FormDialog, INPUT, Lbl, Loading, TableBox } from '@/components/hr/shared';
import Dialog from '@/components/ui/Dialog';
import { FilterBar, SearchField, SelectField } from '@/components/ui/Field';
import Panel from '@/components/ui/Panel';
import StatusChip from '@/components/ui/StatusChip';
import { useApp } from '@/contexts/AppContext';
import { useAuth } from '@/contexts/AuthContext';
import { DEPARTMENT_LABEL } from '@/lib/adminApi';
import { AUDIENCE, decisionState, type Decision } from '@/lib/approvals';
import { selectableClients } from '@/lib/clientEngagement';
import { shortDate } from '@/lib/format';
import { problem, send } from '@/lib/hr';
import { isStaffRole } from '@/lib/taskRights';
import { useApi } from '@/lib/useApi';
import { AddFile, field, Files, History, Reason, when } from './RecordParts';

interface Answer { today: string; canPropose: boolean; decisions: Decision[] }
const about = (d: Decision) => (d.scope === 'client' ? d.clientName ?? 'Client' : d.scope === 'department' ? DEPARTMENT_LABEL[d.department ?? ''] ?? 'Department' : 'Whole company');

/** Draft a decision or change a draft. `replaces` starts a new draft from a decision that is in force. */
function DecisionForm({ old, replaces, today, list, onClose, onDone }: { old?: Decision; replaces?: Decision; today: string; list: Decision[]; onClose: () => void; onDone: (d: Decision) => void }) {
  const { state } = useApp(), { user } = useAuth(), from = old ?? replaces, staff = isStaffRole(user?.role), [scope, setScope] = useState<string>(from?.scope ?? 'company'), [client, setClient] = useState(from?.clientId ?? '');
  const meetings = useApi<{ id: string; title: string }[]>('/api/meetings'), projects = useApi<{ id: string; name: string; client_id: string }[]>('/api/projects'), inForce = list.filter(d => d.status === 'approved' && d.id !== old?.id);
  return <FormDialog title={old ? 'Change draft' : 'New decision'} subtitle="A draft binds nobody. It counts once leadership approves it." submit={old ? 'Save draft' : 'Save as draft'} size="lg" onClose={onClose} onSend={async f => {
    const body = { title: field(f, 'title'), decision: field(f, 'decision'), rationale: field(f, 'rationale'), scope, department: field(f, 'department'), clientId: scope === 'client' ? client : null, projectId: scope === 'client' ? field(f, 'projectId') : null, meetingId: field(f, 'meetingId'), audience: field(f, 'audience'), decidedOn: field(f, 'decidedOn'), effectiveOn: field(f, 'effectiveOn'), makerId: field(f, 'makerId'), supersedesId: field(f, 'supersedesId') };
    onDone(await (old ? send<Decision>(`/api/decisions/${old.id}`, { ...body, version: old.version }, 'PATCH') : send<Decision>('/api/decisions', body))); }}>
    <Lbl label="Title" wide><input name="title" required maxLength={200} defaultValue={from?.title} className={INPUT} data-autofocus /></Lbl>
    <Lbl label="What was decided" wide><textarea name="decision" rows={4} required maxLength={4000} defaultValue={from?.decision} className={INPUT} /></Lbl>
    <Lbl label="Why" wide><textarea name="rationale" rows={3} maxLength={4000} defaultValue={old?.rationale ?? ''} className={INPUT} /></Lbl>
    <Lbl label="About"><select value={scope} onChange={e => setScope(e.target.value)} className={INPUT}><option value="company">Whole company</option><option value="department">One department</option><option value="client">One client</option></select></Lbl>
    {scope === 'department' && <Lbl label="Department"><select name="department" required defaultValue={from?.department ?? (staff ? '' : user?.department ?? '')} className={INPUT}><option value="">Choose</option>{Object.entries(DEPARTMENT_LABEL).filter(([k]) => staff || k === user?.department).map(([k, w]) => <option key={k} value={k}>{w}</option>)}</select></Lbl>}
    {scope === 'client' && <><Lbl label="Client"><select value={client} onChange={e => setClient(e.target.value)} required className={INPUT}><option value="">Choose</option>{selectableClients(state.clients, user).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Lbl>
      <Lbl label="Project"><select key={`${client}${projects.data?.length}`} name="projectId" defaultValue={from?.projectId ?? ''} className={INPUT}><option value="">Not linked</option>{(projects.data ?? []).filter(p => p.client_id === client).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Lbl></>}
    <PersonField name="maker" label="Who decided" id={from?.makerId} required />
    <Lbl label="Who can read it"><select name="audience" defaultValue={from?.audience ?? 'managers'} className={INPUT}>{Object.entries(AUDIENCE).map(([k, w]) => <option key={k} value={k}>{w}</option>)}</select></Lbl>
    <Lbl label="Decided on"><input name="decidedOn" type="date" required max={today} defaultValue={old?.decidedOn ?? today} className={INPUT} /></Lbl><Lbl label="Takes effect on"><input name="effectiveOn" type="date" required defaultValue={old?.effectiveOn ?? today} className={INPUT} /></Lbl>
    <Lbl label="Replaces"><select name="supersedesId" defaultValue={old?.supersedesId ?? replaces?.id ?? ''} className={INPUT}><option value="">Nothing</option>{inForce.map(d => <option key={d.id} value={d.id}>D-{d.number} {d.title}</option>)}</select></Lbl>
    <Lbl label="Meeting"><select key={`m${meetings.data?.length}`} name="meetingId" defaultValue={old?.meetingId ?? ''} className={INPUT}><option value="">Not linked</option>{(meetings.data ?? []).map(m => <option key={m.id} value={m.id}>{m.title}</option>)}</select></Lbl></FormDialog>;
}

function DecisionDialog({ id, today, list, onClose, onChanged, onOpen }: { id: string; today: string; list: Decision[]; onClose: () => void; onChanged: () => void; onOpen: (id: string) => void }) {
  const { data: d, error, reload } = useApi<Decision>(`/api/decisions/${id}`), { showNotice } = useApp(), [dialog, setDialog] = useState<'edit' | 'replace' | 'void' | 'file' | 'reject' | 'corrections' | null>(null), [busy, setBusy] = useState(false);
  const done = () => { setDialog(null); reload(); onChanged(); };
  if (!d) return <Dialog title="Decision" onClose={onClose}><Loading error={error} reload={reload} what="This decision" /></Dialog>;
  const [word, tone] = decisionState(d), b = (label: string, on: () => void, main?: boolean) => <button type="button" disabled={busy} className={main ? 'btn-primary btn-sm' : 'btn-secondary btn-sm'} onClick={on}>{label}</button>;
  const run = async (work: () => Promise<unknown>, said: string) => { setBusy(true); try { await work(); showNotice(said); } catch (e) { showNotice(problem(e)); } setBusy(false); done(); };
  const decide = (action: string, note?: string | null) => send(`/api/approvals/decision/${id}/decision`, { action, version: String(d.version), note });
  return (
    <Dialog title={d.title} subtitle={`D-${d.number}, ${about(d)}`} size="lg" onClose={onClose} footer={<button type="button" className="btn-secondary" onClick={onClose}>Close</button>}>
      <div className="grid grid-cols-1 gap-5">
        <div><StatusChip tone={tone}>{word}</StatusChip></div>
        {d.status === 'draft' && <p role="note" className="text-warning">This is a proposal. It is not company policy until leadership approves it.</p>}
        {d.supersededById && <p>Replaced by <button type="button" className="font-medium text-primary underline-offset-2 hover:underline" onClick={() => onOpen(d.supersededById!)}>D-{d.supersededByNumber}</button>.</p>}
        {d.status === 'void' && <p className="[overflow-wrap:anywhere]"><b>Why it is void:</b> {d.endReason}</p>}
        <p className="whitespace-pre-wrap text-body [overflow-wrap:anywhere]">{d.decision}</p>{d.rationale && <div><h3 className="font-semibold">Why</h3><p className="whitespace-pre-wrap text-text-2 [overflow-wrap:anywhere]">{d.rationale}</p></div>}
        <dl className="ws-kv"><Fact label="Decided by">{d.makerName}, {shortDate(d.decidedOn)}</Fact><Fact label="Takes effect">{shortDate(d.effectiveOn)}</Fact><Fact label="Approved">{d.approvedBy ? `${d.approvedBy}, ${when(d.approvedAt!)}` : 'Not yet'}</Fact><Fact label="Who can read it">{AUDIENCE[d.audience]}</Fact>{d.projectName && <Fact label="Project">{d.projectName}</Fact>}{d.meetingTitle && <Fact label="Meeting">{d.meetingTitle}</Fact>}
          {d.supersedesId && <Fact label={d.status === 'draft' ? 'Would replace' : 'Replaces'}><button type="button" className="text-right text-primary underline-offset-2 hover:underline" onClick={() => onOpen(d.supersedesId!)}>D-{d.supersedesNumber} {d.supersedesTitle}</button></Fact>}</dl>
        <div className="flex flex-wrap gap-2">
          {d.rights.decide && <>{b('Approve', () => run(() => decide('approve'), `Approved: ${d.title}`), true)}{b('Ask for changes', () => setDialog('corrections'))}{b('Reject', () => setDialog('reject'))}</>}
          {d.rights.submit && b('Send for approval', () => run(() => send(`/api/decisions/${id}/submit`, { version: d.version }), 'Sent for approval.'), true)}{d.rights.edit && b('Change draft', () => setDialog('edit'))}{d.rights.replace && b('Write a replacement', () => setDialog('replace'))}{d.rights.void && b(d.status === 'draft' ? 'Drop draft' : 'Void', () => setDialog('void'))}
        </div>
        <section aria-label="Documents"><div className="flex items-center justify-between gap-3"><h3 className="font-semibold">Documents</h3>{d.rights.evidence && b('Add', () => setDialog('file'))}</div><Files base={`/api/decisions/${id}`} files={d.files ?? []} /></section>
        <details><summary className="cursor-pointer py-1 font-medium">History</summary><History events={d.history ?? []} /></details>
      </div>
      {dialog === 'edit' && <DecisionForm old={d} today={today} list={list} onClose={() => setDialog(null)} onDone={done} />}
      {dialog === 'replace' && <DecisionForm replaces={d} today={today} list={list} onClose={() => setDialog(null)} onDone={n => { onChanged(); onOpen(n.id); }} />}
      {dialog === 'file' && <AddFile base={`/api/decisions/${id}`} title={d.title} onClose={() => setDialog(null)} onDone={done} />}
      {dialog === 'void' && <Reason title={d.status === 'draft' ? 'Drop draft' : 'Void decision'} subtitle={d.title} label="Why" submit={d.status === 'draft' ? 'Drop' : 'Void'} danger onClose={() => setDialog(null)} onSend={async note => { await send(`/api/decisions/${id}/void`, { version: d.version, note }); done(); }} />}
      {(dialog === 'reject' || dialog === 'corrections') && <Reason title={dialog === 'reject' ? 'Reject' : 'Ask for changes'} subtitle={d.title} label={dialog === 'reject' ? 'Why it is rejected' : 'What has to change'} submit={dialog === 'reject' ? 'Reject' : 'Send back'} danger={dialog === 'reject'} onClose={() => setDialog(null)} onSend={async note => { await decide(dialog, note); done(); }} />}
    </Dialog>
  );
}

const SHOW: [string, string, (d: Decision) => boolean][] = [['force', 'In force', d => d.status === 'approved'], ['draft', 'Drafts', d => d.status === 'draft'], ['old', 'Replaced or void', d => ['superseded', 'void'].includes(d.status)], ['all', 'All', () => true]];
export function DecisionRegister({ initial }: { initial?: string | null }) {
  const { data, error, reload } = useApi<Answer>('/api/decisions'), [show, setShow] = useState('force'), [scope, setScope] = useState('all'), [text, setText] = useState(''), [open, setOpen] = useState<string | null>(initial ?? null), [adding, setAdding] = useState(false);
  const all = data?.decisions ?? [], rows = all.filter(d => SHOW.find(([k]) => k === show)![2](d) && (scope === 'all' || d.scope === scope || d.clientId === scope || d.department === scope) && `D-${d.number} ${d.title} ${d.decision} ${d.clientName ?? ''}`.toLowerCase().includes(text.trim().toLowerCase()));
  const clients = [...new Map(all.filter(d => d.clientId).map(d => [d.clientId!, d.clientName ?? 'Client']))], departments = [...new Set(all.map(d => d.department).filter(Boolean))] as string[];
  return (
    <div className="grid grid-cols-1 gap-[18px]">
      <FilterBar active={show !== 'force' || scope !== 'all' || !!text} onReset={() => { setShow('force'); setScope('all'); setText(''); }}>
        <SearchField label="Search" value={text} onChange={setText} /><SelectField label="Show" value={show} onChange={setShow}>{SHOW.map(([k, w, t]) => <option key={k} value={k}>{w}{data ? ` (${all.filter(t).length})` : ''}</option>)}</SelectField>
        <SelectField label="About" value={scope} onChange={setScope}><option value="all">Everything</option><option value="company">Whole company</option>{departments.map(d => <option key={d} value={d}>{DEPARTMENT_LABEL[d] ?? d}</option>)}{clients.map(([k, w]) => <option key={k} value={k}>{w}</option>)}</SelectField>
      </FilterBar>
      <Panel id="decisions" title="Decisions" subtitle="Approved decisions are never edited. A new one replaces them." actions={data?.canPropose && <button type="button" className="btn-primary btn-sm" onClick={() => setAdding(true)}>New decision</button>}>
        {!data ? <Loading error={error} reload={reload} what="Decisions" /> : !rows.length ? <p className="text-text-2">{all.length ? 'Nothing matches these filters.' : 'No decisions are written down yet.'}</p>
          : <TableBox label="Decisions"><table className="ws-table"><thead><tr><th scope="col">Decision</th><th scope="col">Status</th><th scope="col">Decided by</th><th scope="col">Takes effect</th></tr></thead><tbody>{rows.map(d => { const [word, tone] = decisionState(d); return <tr key={d.id}><td className="min-w-[14rem] [overflow-wrap:anywhere]"><button type="button" className="text-left font-medium hover:text-primary" onClick={() => setOpen(d.id)}>{d.title}</button><small className="block text-label text-text-2">D-{d.number} · {about(d)}{d.supersededByNumber ? ` · replaced by D-${d.supersededByNumber}` : ''}</small></td><td><StatusChip tone={tone}>{word}</StatusChip></td><td>{d.makerName}</td><td className="n whitespace-nowrap">{shortDate(d.effectiveOn)}</td></tr>; })}</tbody></table></TableBox>}</Panel>
      {adding && data && <DecisionForm today={data.today} list={all} onClose={() => setAdding(false)} onDone={d => { reload(); setOpen(d.id); }} />}{open && data && <DecisionDialog key={open} id={open} today={data.today} list={all} onClose={() => setOpen(null)} onChanged={reload} onOpen={setOpen} />}
    </div>
  );
}
