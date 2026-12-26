'use client';

import { useState } from 'react';
import Link from 'next/link';
import PersonField from '@/components/access/PersonField';
import { Fact, FormDialog, INPUT, Lbl, Loading, TableBox } from '@/components/hr/shared';
import NewTaskModal from '@/components/tasks/NewTaskModal';
import Dialog from '@/components/ui/Dialog';
import { FilterBar, SearchField, SelectField } from '@/components/ui/Field';
import Panel, { PanelLink } from '@/components/ui/Panel';
import StatusChip from '@/components/ui/StatusChip';
import { useApp } from '@/contexts/AppContext';
import { useAuth } from '@/contexts/AuthContext';
import { commitmentState, PARTY, type Commitment, type CommitmentList } from '@/lib/approvals';
import { selectableClients } from '@/lib/clientEngagement';
import { openTask, plural, shortDate } from '@/lib/format';
import { problem, send } from '@/lib/hr';
import { useApi } from '@/lib/useApi';
import { AddFile, field, Files, History, Reason, when } from './RecordParts';

type Named = { id: string; name: string };
const OPEN = ['open', 'in_progress'], isOpen = (c: Commitment) => OPEN.includes(c.status);

/** Write a commitment down, or change it. The owner and the date count once somebody responsible for the client confirms them. */
export function CommitmentForm({ old, clientId, onClose, onDone }: { old?: Commitment; clientId?: string; onClose: () => void; onDone: (c: Commitment) => void }) {
  const { state } = useApp(), { user } = useAuth(), [client, setClient] = useState(old?.clientId ?? clientId ?? ''), [due, setDue] = useState(old?.dueOn ?? '');
  const branches = useApi<Named[]>(client ? `/api/clients/${client}/branches` : null), projects = useApi<(Named & { client_id: string })[]>('/api/projects'), meetings = useApi<{ id: string; title: string }[]>('/api/meetings');
  const tasks = state.tasks.filter(t => t.clientId === client && (!['done', 'cancelled'].includes(t.status) || t.id === old?.task?.id)), mine = (projects.data ?? []).filter(p => p.client_id === client), later = !!old?.confirmed && !!old.dueOn && due > old.dueOn;
  const keep = (list: Named[], now?: Named | null) => (now && !list.some(x => x.id === now.id) ? [now, ...list] : list);
  return <FormDialog title={old ? (old.confirmed ? 'Change commitment' : 'Confirm commitment') : 'New commitment'} subtitle={old?.clientName ?? 'What we promised a client, who answers for it and until when.'} submit={old ? (old.confirmed ? 'Save' : 'Confirm') : 'Add'} onClose={onClose} onSend={async f => {
    const body = { title: field(f, 'title'), details: field(f, 'details'), ownerId: field(f, 'ownerId'), dueOn: field(f, 'dueOn'), branchId: field(f, 'branchId'), taskId: field(f, 'taskId'), projectId: field(f, 'projectId'), meetingId: field(f, 'meetingId') };
    onDone(old ? await send<Commitment>(`/api/commitments/${old.id}`, { ...body, reason: field(f, 'reason'), version: old.version }, 'PATCH') : await send<Commitment>('/api/commitments', { ...body, clientId: client })); }}>
    {!old && !clientId && <Lbl label="Client" wide><select value={client} onChange={e => setClient(e.target.value)} required className={INPUT} data-autofocus><option value="">Choose</option>{selectableClients(state.clients, user).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Lbl>}
    <Lbl label="What we promised" wide><input name="title" required maxLength={200} defaultValue={old?.title} className={INPUT} data-autofocus={old || clientId ? true : undefined} /></Lbl>
    <PersonField name="owner" label="Accountable" hint={old?.confirmed ? undefined : 'Leave empty if this is not known yet'} id={old?.owner?.able ? old.owner.id : ''} />
    <Lbl label="Promised for"><input name="dueOn" type="date" value={due} onChange={e => setDue(e.target.value)} className={INPUT} /></Lbl>
    {later && <Lbl label="Why the date moves" wide><input name="reason" required maxLength={500} className={INPUT} /></Lbl>}
    <Lbl label="Branch"><select key={`b${branches.data?.length}`} name="branchId" defaultValue={old?.branchId ?? ''} className={INPUT}><option value="">Whole client</option>{keep(branches.data ?? [], old?.branchId ? { id: old.branchId, name: old.branchName ?? '' } : null).map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Lbl>
    <Lbl label="Task that delivers it"><select name="taskId" defaultValue={old?.task?.id ?? ''} className={INPUT}><option value="">Not linked</option>{keep(tasks.map(t => ({ id: t.id, name: t.title })), old?.task ? { id: old.task.id, name: old.task.title } : null).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Lbl>
    <Lbl label="Project"><select key={`p${projects.data?.length}`} name="projectId" defaultValue={old?.project?.id ?? ''} className={INPUT}><option value="">Not linked</option>{keep(mine, old?.project).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Lbl>
    <Lbl label="Meeting where it was agreed"><select key={`m${meetings.data?.length}`} name="meetingId" defaultValue={old?.meeting?.id ?? ''} className={INPUT}><option value="">Not linked</option>{keep((meetings.data ?? []).map(m => ({ id: m.id, name: m.title })), old?.meeting ? { id: old.meeting.id, name: old.meeting.title } : null).map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></Lbl>
    <Lbl label="Details" wide hint="Never write a password or code here."><textarea name="details" rows={3} maxLength={2000} defaultValue={old?.details ?? ''} className={INPUT} /></Lbl></FormDialog>;
}

type Step = 'block' | 'escalate' | 'complete' | 'cancel' | 'reopen';
const STEP: Record<Step, { title: string; label: string; submit: string; danger?: boolean }> = {
  block: { title: 'Something is in the way', label: 'What is in the way', submit: 'Save blocker' }, escalate: { title: 'Ask for help', label: 'What you need', submit: 'Ask for help' }, complete: { title: 'Mark as kept', label: 'How the client got it', submit: 'Mark as kept' },
  cancel: { title: 'Cancel commitment', label: 'Why it is cancelled', submit: 'Cancel commitment', danger: true }, reopen: { title: 'Open again', label: 'Why it is open again', submit: 'Open again' },
};
/** One commitment with its evidence, history and the steps this person may take. */
export function CommitmentDialog({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const { data: c, error, reload } = useApi<Commitment>(`/api/commitments/${id}`), { showNotice } = useApp(), [dialog, setDialog] = useState<Step | 'edit' | 'file' | 'task' | null>(null);
  const done = () => { setDialog(null); reload(); onChanged(); };
  const step = async (action: string, body: object = {}) => { await send(`/api/commitments/${id}/${action}`, { version: c!.version, ...body }); done(); };
  const quick = async (action: string) => { try { await step(action); } catch (e) { showNotice(problem(e)); reload(); } };
  const link = async (taskId: string) => { try { await send(`/api/commitments/${id}`, { version: c!.version, title: c!.title, details: c!.details, ownerId: c!.owner?.able ? c!.owner.id : null, dueOn: c!.dueOn, branchId: c!.branchId, projectId: c!.project?.id, meetingId: c!.meeting?.id, taskId }, 'PATCH'); showNotice('Task created and linked.'); } catch (e) { showNotice(`The task was created but not linked. ${problem(e)}`); } done(); };
  if (!c) return <Dialog title="Commitment" onClose={onClose}><Loading error={error} reload={reload} what="This commitment" /></Dialog>;
  const [word, tone] = commitmentState(c), open = isOpen(c), b = (label: string, on: () => void, main?: boolean) => <button type="button" className={main ? 'btn-primary btn-sm' : 'btn-secondary btn-sm'} onClick={on}>{label}</button>;
  if (dialog === 'task') return <NewTaskModal isOpen onClose={() => setDialog(null)} defaultClientId={c.clientId} defaultTitle={c.title} onCreated={link} />;
  return (
    <Dialog title={c.title} subtitle={`${c.clientName}${c.branchName ? `, ${c.branchName}` : ''}`} size="lg" onClose={onClose} footer={<button type="button" className="btn-secondary" onClick={onClose}>Close</button>}>
      <div className="grid grid-cols-1 gap-5">
        <div className="flex flex-wrap items-center gap-2"><StatusChip tone={tone}>{word}</StatusChip>{c.status === 'in_progress' && <StatusChip tone="primary">In progress</StatusChip>}{c.unassigned && <StatusChip tone="danger">Nobody accountable</StatusChip>}{c.blocker && <StatusChip tone="danger">Waiting for {PARTY[c.waitingOn ?? 'agency']}</StatusChip>}{c.escalatedAt && <StatusChip tone="danger">Help asked for</StatusChip>}</div>
        {!c.confirmed && open && <p role="note" className="text-warning">This is a suggestion{c.createdBy ? ` from ${c.createdBy}` : ''}. {c.rights.manage ? 'Confirm who is accountable and the date.' : 'Operations or the client’s owner confirms it.'}</p>}
        {c.details && <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{c.details}</p>}
        <dl className="ws-kv"><Fact label="Accountable">{c.owner ? `${c.owner.name}${c.owner.able ? '' : ' (has left)'}` : 'Not set'}</Fact><Fact label="Promised for">{c.dueOn ? shortDate(c.dueOn) : 'Not set'}</Fact><Fact label="Client’s owner">{c.clientOwner?.name ?? 'Not set'}</Fact>
          <Fact label="Task">{c.task ? <button type="button" className="text-right text-primary underline-offset-2 hover:underline" onClick={() => { onClose(); openTask(c.task!.id); }}>{c.task.title}</button> : 'Not linked'}</Fact>{c.project && <Fact label="Project"><Link className="text-primary underline-offset-2 hover:underline" href={`/projects/${c.project.id}`}>{c.project.name}</Link></Fact>}{c.meeting && <Fact label="Agreed in">{c.meeting.title}</Fact>}</dl>
        {c.blocker && <p className="[overflow-wrap:anywhere]"><b>In the way:</b> {c.blocker}</p>}{c.escalationNote && <p className="[overflow-wrap:anywhere]"><b>{c.escalatedBy} needs:</b> {c.escalationNote}</p>}{c.closeNote && <p className="[overflow-wrap:anywhere]"><b>{word} by {c.closedBy}, {when(c.closedAt!)}:</b> {c.closeNote}</p>}
        <div className="flex flex-wrap gap-2">
          {open && c.rights.work && c.confirmed && b('Mark as kept', () => setDialog('complete'), true)}{open && c.rights.manage && b(c.confirmed ? 'Change' : 'Confirm', () => setDialog('edit'), !c.confirmed)}{c.status === 'open' && c.rights.work && c.confirmed && b('Start', () => quick('start'))}
          {open && c.rights.work && (c.blocker ? b('Blocker is gone', () => quick('unblock')) : b('Something is in the way', () => setDialog('block')))}{open && c.rights.work && !c.escalatedAt && b('Ask for help', () => setDialog('escalate'))}
          {open && c.rights.manage && !c.task && b('Create task', () => setDialog('task'))}{open && c.rights.manage && b('Cancel commitment', () => setDialog('cancel'))}{!open && c.rights.manage && b('Open again', () => setDialog('reopen'))}
        </div>
        <section aria-label="Evidence"><div className="flex items-center justify-between gap-3"><h3 className="font-semibold">Evidence</h3>{c.rights.work && b('Add', () => setDialog('file'))}</div><Files base={`/api/commitments/${id}`} files={c.files ?? []} /></section>
        <details><summary className="cursor-pointer py-1 font-medium">History</summary><History events={c.history ?? []} /></details>
      </div>
      {dialog === 'edit' && <CommitmentForm old={c} onClose={() => setDialog(null)} onDone={done} />}
      {dialog === 'file' && <AddFile base={`/api/commitments/${id}`} title={c.title} onClose={() => setDialog(null)} onDone={done} />}
      {dialog && dialog in STEP && <Reason {...STEP[dialog as Step]} subtitle={c.title} onClose={() => setDialog(null)} onSend={(note, f) => step(dialog, { note, waitingOn: field(f, 'waitingOn') })}>
        {dialog === 'block' && <Lbl label="Who has to act" wide><select name="waitingOn" required className={INPUT} data-autofocus><option value="">Choose</option><option value="client">The client</option><option value="agency">Our team</option><option value="vendor">A vendor</option></select></Lbl>}</Reason>}
    </Dialog>
  );
}
const Line = ({ c, onOpen, client }: { c: Commitment; onOpen: (id: string) => void; client?: boolean }) => { const [word, tone] = commitmentState(c); return (
  <li className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 border-b border-border py-2.5 last:border-0"><span className="min-w-0 flex-1 basis-56 [overflow-wrap:anywhere]"><button type="button" className="text-left font-medium hover:text-primary" onClick={() => onOpen(c.id)}>{c.title}</button>
    <small className="block text-label text-text-2">{[client && c.clientName, c.owner?.name ?? 'Nobody accountable', c.dueOn ? shortDate(c.dueOn) : 'No date', c.blocker && `waiting for ${PARTY[c.waitingOn ?? 'agency']}`].filter(Boolean).join(' · ')}</small></span><StatusChip tone={tone}>{word}</StatusChip></li>); };

/** The commitments of one client, on the client's page. */
export function ClientCommitments({ clientId }: { clientId: string }) {
  const { data, error, reload } = useApi<CommitmentList>(`/api/commitments?client=${clientId}`), { user } = useAuth(), [open, setOpen] = useState<string | null>(null), [adding, setAdding] = useState(false);
  const live = (data?.commitments ?? []).filter(isOpen), past = (data?.commitments ?? []).filter(c => !isOpen(c));
  return (
    <Panel id="commitments" title="Commitments" actions={user?.role !== 'viewer' && <button type="button" className="btn-secondary btn-sm" onClick={() => setAdding(true)}>Add</button>}>
      {!data ? <Loading error={error} reload={reload} what="Commitments" /> : live.length ? <ul>{live.map(c => <Line key={c.id} c={c} onOpen={setOpen} />)}</ul> : <p className="text-text-2">No open commitments.</p>}
      {past.length > 0 && <details className="mt-2"><summary className="cursor-pointer py-1 font-medium">{plural(past.length, 'closed commitment')}</summary><ul>{past.map(c => <Line key={c.id} c={c} onOpen={setOpen} />)}</ul></details>}
      {adding && <CommitmentForm clientId={clientId} onClose={() => setAdding(false)} onDone={reload} />}{open && <CommitmentDialog id={open} onClose={() => setOpen(null)} onChanged={reload} />}
    </Panel>
  );
}
/** What this person answers for, in My Day. Drawn only when there is something. */
export function MyCommitments() {
  const { data, reload } = useApi<CommitmentList>('/api/commitments'), { user } = useAuth(), [open, setOpen] = useState<string | null>(null);
  const mine = (data?.commitments ?? []).filter(c => isOpen(c) && c.owner?.id === user?.id);
  if (!mine.length && !open) return null; // an open dialog stays, also after the last one is kept
  return <Panel id="my-commitments" title="Promised to clients" actions={<PanelLink href="/register">All commitments</PanelLink>}><ul>{mine.slice(0, 6).map(c => <Line key={c.id} c={c} onOpen={setOpen} client />)}</ul>{mine.length > 6 && <p className="mt-2 text-label text-text-2">And {mine.length - 6} more.</p>}{open && <CommitmentDialog id={open} onClose={() => setOpen(null)} onChanged={reload} />}</Panel>;
}

const SHOW: [string, string, (c: Commitment, me?: string) => boolean][] = [['open', 'Open', isOpen], ['late', 'Late', c => c.state === 'late'], ['soon', 'Due soon', c => ['today', 'soon'].includes(c.state)], ['unowned', 'Nobody accountable', c => isOpen(c) && c.unassigned], ['unconfirmed', 'To confirm', c => isOpen(c) && !c.confirmed], ['help', 'Blocked or help asked for', c => isOpen(c) && (!!c.blocker || !!c.escalatedAt)], ['mine', 'Mine', (c, me) => isOpen(c) && c.owner?.id === me], ['closed', 'Kept or cancelled', c => !isOpen(c)]];
export function CommitmentRegister({ initial }: { initial?: string | null }) {
  const { data, error, reload } = useApi<CommitmentList>('/api/commitments'), { user } = useAuth();
  const [show, setShow] = useState(SHOW.some(([k]) => k === initial) ? initial! : 'open'), [client, setClient] = useState('all'), [person, setPerson] = useState('all'), [text, setText] = useState(''), [open, setOpen] = useState<string | null>(null), [adding, setAdding] = useState(false);
  const all = data?.commitments ?? [], test = SHOW.find(([k]) => k === show)![2], rows = all.filter(c => test(c, user?.id) && (client === 'all' || c.clientId === client) && (person === 'all' || c.owner?.id === person) && `${c.title} ${c.clientName}`.toLowerCase().includes(text.trim().toLowerCase()));
  const pick = (l: [string, string][]) => [...new Map(l)].sort((a, b) => a[1].localeCompare(b[1])).map(([k, w]) => <option key={k} value={k}>{w}</option>);
  return (
    <div className="grid grid-cols-1 gap-[18px]">
      <FilterBar active={show !== 'open' || client !== 'all' || person !== 'all' || !!text} onReset={() => { setShow('open'); setClient('all'); setPerson('all'); setText(''); }}>
        <SearchField label="Search" value={text} onChange={setText} /><SelectField label="Show" value={show} onChange={setShow}>{SHOW.map(([k, w, t]) => <option key={k} value={k}>{w}{data ? ` (${all.filter(c => t(c, user?.id)).length})` : ''}</option>)}</SelectField>
        <SelectField label="Client" value={client} onChange={setClient}><option value="all">All</option>{pick(all.map(c => [c.clientId, c.clientName]))}</SelectField><SelectField label="Accountable" value={person} onChange={setPerson}><option value="all">All</option>{pick(all.filter(c => c.owner).map(c => [c.owner!.id, c.owner!.name]))}</SelectField>
      </FilterBar>
      <Panel id="commitments" title="Promised to clients" subtitle="Who answers for it, and until when. The work itself stays in the linked task." actions={<button type="button" className="btn-primary btn-sm" onClick={() => setAdding(true)}>New commitment</button>}>
        {!data ? <Loading error={error} reload={reload} what="Commitments" /> : !rows.length ? <p className="text-text-2">{all.length ? 'Nothing matches these filters.' : 'No commitments are written down yet.'}</p>
          : <TableBox label="Commitments"><table className="ws-table"><thead><tr><th scope="col">Commitment</th><th scope="col">Status</th><th scope="col">Accountable</th><th scope="col">Promised for</th><th scope="col">Task</th></tr></thead><tbody>
            {rows.map(c => { const [word, tone] = commitmentState(c); return <tr key={c.id}><td className="min-w-[14rem] [overflow-wrap:anywhere]"><button type="button" className="text-left font-medium hover:text-primary" onClick={() => setOpen(c.id)}>{c.title}</button><small className="block text-label text-text-2">{c.clientName}{c.branchName ? `, ${c.branchName}` : ''}{c.blocker ? ` · ${c.blocker}` : ''}</small></td>
              <td><StatusChip tone={tone}>{word}</StatusChip>{c.escalatedAt && isOpen(c) && <small className="mt-1 block text-label text-error">Help asked for</small>}</td><td>{c.owner ? c.owner.name : <span className="text-error">Nobody</span>}{c.owner && !c.owner.able && isOpen(c) && <small className="block text-label text-error">Has left</small>}</td><td className="n whitespace-nowrap">{c.dueOn ? shortDate(c.dueOn) : 'Not set'}</td><td>{c.task ? <button type="button" className="text-left hover:text-primary" onClick={() => openTask(c.task!.id)}>{c.task.title}</button> : <span className="text-text-2">Not linked</span>}</td></tr>; })}</tbody></table></TableBox>}</Panel>
      {adding && <CommitmentForm onClose={() => setAdding(false)} onDone={reload} />}{open && <CommitmentDialog id={open} onClose={() => setOpen(null)} onChanged={reload} />}
    </div>
  );
}
