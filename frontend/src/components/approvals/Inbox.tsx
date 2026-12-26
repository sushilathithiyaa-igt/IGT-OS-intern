'use client';

import { useCallback, useState } from 'react';
import Link from 'next/link';
import { FormDialog, INPUT, Lbl, Loading, TableBox } from '@/components/hr/shared';
import { field, Reason, when } from '@/components/register/RecordParts';
import { FilterBar, SearchField, SelectField } from '@/components/ui/Field';
import Panel from '@/components/ui/Panel';
import StatusChip from '@/components/ui/StatusChip';
import { useApp } from '@/contexts/AppContext';
import { DEPARTMENT_LABEL } from '@/lib/adminApi';
import { ACT, KIND, OUTCOME, waited, type Act, type HistoryItem, type InboxItem, type Rule } from '@/lib/approvals';
import { openTask, plural, shortDate } from '@/lib/format';
import { problem, send } from '@/lib/hr';
import { useApi } from '@/lib/useApi';
import { CorrectAccess, GiveAccess } from './AccessRequest';

const options = (list: [string, string | null | undefined][]) => [...new Map(list.filter(([k, v]) => k && v) as [string, string][])].sort((a, b) => a[1].localeCompare(b[1]));
const NONE = { kind: 'all', client: 'all', person: 'all', department: 'all' };

/** The items themselves, with filters. `sent` shows what this person asked for; otherwise what they may decide. */
export function Inbox({ items, sent, reload }: { items: InboxItem[]; sent?: boolean; reload: () => void }) {
  const { showNotice, reloadData } = useApp();
  const [f, setF] = useState(NONE), [text, setText] = useState(''), [others, setOthers] = useState(false), [act, setAct] = useState<{ item: InboxItem; act: Act } | null>(null), [fix, setFix] = useState<string | null>(null), [busy, setBusy] = useState('');
  const list = items.filter(i => (sent ? i.mine : !i.mine)), set = (k: keyof typeof NONE) => (v: string) => setF(o => ({ ...o, [k]: v }));
  const shown = list.filter(i => (f.kind === 'all' || i.kind === f.kind) && (f.client === 'all' || i.clientId === f.client) && (f.person === 'all' || i.requester?.id === f.person) && (f.department === 'all' || i.requester?.department === f.department) && `${i.title} ${i.clientName ?? ''} ${i.requester?.name ?? ''}`.toLowerCase().includes(text.trim().toLowerCase()));
  const mine = sent ? shown : shown.filter(i => i.forMe), rest = sent ? [] : shown.filter(i => !i.forMe);
  const done = useCallback(() => { setAct(null); reload(); void reloadData?.(); }, [reload, reloadData]), closeFix = useCallback(() => setFix(null), []);
  const decide = async (item: InboxItem, action: Act, body: object = {}) => { await send(`/api/approvals/${item.kind}/${item.id}/decision`, { action, version: item.version, ...body }); showNotice(`${action === 'approve' ? 'Approved' : action === 'reject' ? 'Rejected' : 'Sent back'}: ${item.title}`); done(); };
  // approving needs a note for a client's answer and for a leaver's check; everything else is one click
  const press = async (item: InboxItem, action: Act) => {
    if (action !== 'approve' || item.kind === 'client' || (item.kind === 'offboarding' && item.version === 'verify')) { setAct({ item, act: action }); return; }
    setBusy(item.key); try { await decide(item, action); } catch (e) { showNotice(problem(e)); reload(); } setBusy('');
  };
  const withdraw = async (item: InboxItem) => { try { await send(`/api/access-requests/${item.id}/withdraw`); showNotice(`Withdrawn: ${item.title}`); } catch (e) { showNotice(problem(e)); } reload(); };
  const row = (i: InboxItem) => (
    <li key={i.key} data-kind={i.kind} className="border-b border-border py-3.5 last:border-0">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-72 [overflow-wrap:anywhere]">
          {i.taskId && i.kind !== 'creative' && i.kind !== 'client' ? <button type="button" className="text-left font-semibold hover:text-primary" onClick={() => openTask(i.taskId!)}>{i.title}</button> : <Link href={i.link} className="font-semibold hover:text-primary">{i.title}</Link>}
          <p className="text-label text-text-2">{[KIND[i.kind] ?? i.kind, i.stage !== KIND[i.kind] && i.stage, i.clientName, !sent && i.requester?.name && `from ${i.requester.name}`, i.round > 1 && `round ${i.round}`].filter(Boolean).join(' · ')}</p>
          {i.detail && <p className="mt-1">{i.detail}</p>}
          {i.facts.length > 0 && <p className="mt-1 text-label text-text-2">{i.facts.map(([k, v]) => `${k}: ${/^\d{4}-\d\d-\d\d$/.test(v) ? shortDate(v) : v}`).join(' · ')}</p>}
          {i.returned !== null ? <p className="mt-1 text-warning">Sent back: {i.returned || 'see the item'}</p> : i.waitsFor ? <p className="mt-1 text-label text-text-2">{i.waitsFor}</p> : i.why && !sent ? <p className="mt-1 text-label text-text-2">{i.why}.</p> : null}
        </div>
        <div className="text-right max-sm:text-left"><StatusChip tone={i.late === 'escalated' ? 'danger' : i.late ? 'warning' : 'neutral'}>{i.late === 'escalated' ? 'Escalated, ' : ''}{i.returned !== null ? 'with you' : 'waiting'} {waited(i.hours)}</StatusChip>
          {i.returned === null && !i.forMe && i.waitingOn.some(Boolean) && <small className="mt-1 block text-label text-text-2">With {i.waitingOn.filter(Boolean).slice(0, 2).join(', ')}{i.waitingOn.length > 2 ? ` and ${i.waitingOn.length - 2} more` : ''}</small>}</div>
      </div>
      {!sent && i.actions.length > 0 && <div className="mt-2.5 flex flex-wrap gap-2">{i.actions.map(a => <button key={a} type="button" disabled={busy === i.key} className={a === 'approve' || a === 'give' ? 'btn-primary btn-sm' : 'btn-secondary btn-sm'} onClick={() => press(i, a)}>{i.kind === 'client' && a === 'approve' ? 'Record client’s approval' : i.kind === 'offboarding' && i.version === 'verify' ? 'Confirm the check' : ACT[a]}<span className="sr-only">: {i.title}</span></button>)}</div>}
      {sent && i.kind === 'access' && <div className="mt-2.5 flex flex-wrap gap-2">{i.returned !== null && <button type="button" className="btn-primary btn-sm" onClick={() => setFix(i.id)}>Correct and send again<span className="sr-only">: {i.title}</span></button>}<button type="button" className="btn-secondary btn-sm" onClick={() => withdraw(i)}>Withdraw<span className="sr-only">: {i.title}</span></button></div>}
    </li>);
  const filtered = Object.values(f).some(v => v !== 'all') || !!text;
  return (
    <div className="grid grid-cols-1 gap-[18px]">
      {list.length > 0 && <FilterBar active={filtered} onReset={() => { setF(NONE); setText(''); }}>
        <SearchField label="Search" value={text} onChange={setText} />
        <SelectField label="Type" value={f.kind} onChange={set('kind')}><option value="all">All</option>{options(list.map(i => [i.kind, KIND[i.kind]])).map(([k, w]) => <option key={k} value={k}>{w}</option>)}</SelectField>
        <SelectField label="Client" value={f.client} onChange={set('client')}><option value="all">All</option>{options(list.map(i => [i.clientId ?? '', i.clientName])).map(([k, w]) => <option key={k} value={k}>{w}</option>)}</SelectField>
        {!sent && <><SelectField label="Employee" value={f.person} onChange={set('person')}><option value="all">All</option>{options(list.map(i => [i.requester?.id ?? '', i.requester?.name])).map(([k, w]) => <option key={k} value={k}>{w}</option>)}</SelectField>
          <SelectField label="Department" value={f.department} onChange={set('department')}><option value="all">All</option>{options(list.map(i => [i.requester?.department ?? '', DEPARTMENT_LABEL[i.requester?.department ?? '']])).map(([k, w]) => <option key={k} value={k}>{w}</option>)}</SelectField></>}
      </FilterBar>}
      <Panel id={sent ? 'sent' : 'reviews'} title={sent ? 'What you asked for' : 'Waiting for you'} subtitle={sent ? 'It leaves this list once it is decided.' : 'The longest wait is first.'}>
        {mine.length ? <ul>{mine.map(row)}</ul> : <p className="text-text-2">{filtered ? 'Nothing matches these filters.' : sent ? 'Nothing you asked for is waiting.' : 'Nothing is waiting for you.'}</p>}</Panel>
      {rest.length > 0 && <Panel id="others" title="With somebody else" subtitle={`${plural(rest.length, 'request')} you can see. Another person is asked first.`} actions={<button type="button" className="btn-ghost btn-sm" aria-expanded={others || filtered} onClick={() => setOthers(v => !v)}>{others || filtered ? 'Hide' : 'Show'}</button>}>
        {(others || filtered) && <ul>{rest.map(row)}</ul>}</Panel>}
      {act?.act === 'give' && <GiveAccess item={act.item} onClose={() => setAct(null)} onDone={() => { showNotice(`Recorded: ${act.item.title}`); done(); }} />}
      {act && act.act !== 'give' && (act.item.kind === 'client' && act.act === 'approve'
        ? <FormDialog title="Record client’s approval" subtitle={act.item.title} submit="Record" onClose={() => setAct(null)} onSend={f2 => decide(act.item, 'approve', { clientApprovedBy: field(f2, 'by'), note: field(f2, 'note') })}>
          <Lbl label="Who approved it at the client" wide><input name="by" required maxLength={120} className={INPUT} data-autofocus /></Lbl><Lbl label="How they confirmed it" wide hint="For example: email of 3 May"><textarea name="note" rows={2} required maxLength={1000} className={INPUT} /></Lbl></FormDialog>
        : <Reason title={act.act === 'approve' ? 'Confirm the check' : ACT[act.act]} subtitle={act.item.title} label={act.act === 'approve' ? 'What you checked' : act.act === 'reject' ? 'Why it is rejected' : 'What has to change'} submit={act.act === 'approve' ? 'Confirm' : act.act === 'reject' ? 'Reject' : 'Send back'} danger={act.act === 'reject'} onClose={() => setAct(null)} onSend={note => decide(act.item, act.act, { note })} />)}
      {fix && <CorrectAccess id={fix} onClose={closeFix} onDone={() => { showNotice('Sent again.'); reload(); }} />}
    </div>
  );
}

/** Decisions already taken: by this person, for this person, or ones they are allowed to oversee. */
export function DecidedList() {
  const { state } = useApp();
  const [f, setF] = useState({ kind: '', client: '', person: '', department: '', outcome: '', mine: '', from: '', to: '' }), set = (k: keyof typeof f) => (v: string) => setF(o => ({ ...o, [k]: v }));
  const query = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  const { data, error, reload } = useApi<{ items: HistoryItem[]; more: boolean; limit: number }>(`/api/approvals/history${query ? `?${query}` : ''}`);
  const date = (k: 'from' | 'to', label: string) => <label className="flex min-w-[9rem] flex-col gap-1"><span className="text-meta font-medium text-text-2">{label}</span><input type="date" value={f[k]} onChange={e => set(k)(e.target.value)} className="input-base h-9 !py-0" /></label>;
  return (
    <div className="grid grid-cols-1 gap-[18px]">
      <FilterBar active={!!query} onReset={() => setF({ kind: '', client: '', person: '', department: '', outcome: '', mine: '', from: '', to: '' })}>
        <SelectField label="Show" value={f.mine} onChange={set('mine')}><option value="">All I can see</option><option value="decided">Decided by me</option><option value="sent">Asked by me</option></SelectField>
        <SelectField label="Result" value={f.outcome} onChange={set('outcome')}><option value="">All</option>{Object.entries(OUTCOME).map(([k, [w]]) => <option key={k} value={k}>{w}</option>)}</SelectField>
        <SelectField label="Type" value={f.kind} onChange={set('kind')}><option value="">All</option>{Object.entries(KIND).filter(([k]) => k !== 'ad_recharge').map(([k, w]) => <option key={k} value={k}>{w}</option>)}</SelectField>
        <SelectField label="Client" value={f.client} onChange={set('client')}><option value="">All</option>{[...state.clients].sort((a, b) => a.name.localeCompare(b.name)).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</SelectField>
        <SelectField label="Employee" value={f.person} onChange={set('person')}><option value="">All</option>{[...state.teamMembers].sort((a, b) => a.name.localeCompare(b.name)).map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</SelectField>
        <SelectField label="Department" value={f.department} onChange={set('department')}><option value="">All</option>{Object.entries(DEPARTMENT_LABEL).map(([k, w]) => <option key={k} value={k}>{w}</option>)}</SelectField>
        {date('from', 'From')}{date('to', 'To')}
      </FilterBar>
      <Panel id="history" title="Decided" subtitle={data?.more ? `The newest ${data.limit} are shown. Use the filters to see older ones.` : undefined}>
        {!data ? <Loading error={error} reload={reload} what="The history" /> : !data.items.length ? <p className="text-text-2">{query ? 'Nothing matches these filters.' : 'Nothing has been decided yet.'}</p>
          : <TableBox label="Decided requests"><table className="ws-table"><thead><tr><th scope="col">Request</th><th scope="col">Result</th><th scope="col">Decided by</th><th scope="col">Asked by</th><th scope="col">Reason</th></tr></thead><tbody>
            {data.items.map((h, n) => { const [word, tone] = OUTCOME[h.outcome] ?? [h.outcome, 'neutral' as const]; return <tr key={`${h.kind}${h.id}${h.at}${n}`}><td className="min-w-[14rem]">{h.taskId && !['creative', 'client'].includes(h.kind) ? <button type="button" className="text-left font-medium hover:text-primary" onClick={() => openTask(h.taskId!)}>{h.title}</button> : h.link ? <Link href={h.link} className="font-medium hover:text-primary">{h.title}</Link> : <b className="font-medium">{h.title}</b>}<small className="block text-label text-text-2">{[KIND[h.kind], h.clientName].filter(Boolean).join(' · ')}</small></td>
              <td><StatusChip tone={tone}>{word}</StatusChip></td><td>{h.byMe ? 'You' : h.deciderName ?? 'Not recorded'}<small className="block whitespace-nowrap text-label text-text-2">{when(h.at)}</small></td><td>{h.requesterName ?? 'Not recorded'}</td><td className="min-w-[12rem] [overflow-wrap:anywhere]">{h.note ?? <span className="text-text-2">None given</span>}</td></tr>; })}</tbody></table></TableBox>}</Panel>
    </div>
  );
}

const TARGET: Record<string, string> = { primary: 'The client’s owner', backup: 'The backup owner', operations: 'Operations', leadership: 'Leadership' };
/** When people are reminded and when a wait is passed upwards. Leadership only. */
export function Reminders() {
  const { data, error, reload } = useApi<Rule[]>('/api/approvals/rules'), { showNotice } = useApp(), [edit, setEdit] = useState<Rule | null>(null);
  const word = (h: number | null) => (h ? `After ${plural(h, 'hour')}` : 'Off'), name = (k: string) => (k === 'commitment' ? 'Late client commitment' : KIND[k]);
  return (
    <Panel id="rules" title="Reminders" subtitle="Messages stay inside IGT OS. Each wait gets one reminder and one escalation.">
      {!data ? <Loading error={error} reload={reload} what="The rules" /> : <TableBox label="Reminder rules"><table className="ws-table"><thead><tr><th scope="col">Type</th><th scope="col">Remind</th><th scope="col">Escalate</th><th scope="col">To</th><th scope="col"><span className="sr-only">Change</span></th></tr></thead><tbody>
        {data.map(r => <tr key={r.kind}><td className="font-medium">{name(r.kind)}{r.soonDays ? <small className="block font-normal text-label text-text-2">Due soon means within {plural(r.soonDays, 'day')}</small> : null}</td><td>{word(r.remindAfter)}</td><td>{word(r.escalateAfter)}</td><td>{r.kind === 'commitment' ? r.escalateTo.map(t => TARGET[t]).join(', ') : 'The CEO'}</td><td><button type="button" className="btn-secondary btn-sm" onClick={() => setEdit(r)}>Change<span className="sr-only">: {name(r.kind)}</span></button></td></tr>)}</tbody></table></TableBox>}
      {edit && <FormDialog title="Change reminders" subtitle={name(edit.kind)} submit="Save" onClose={() => setEdit(null)} onSend={async f => { await send(`/api/approvals/rules/${edit.kind}`, { remindAfter: field(f, 'remind'), escalateAfter: field(f, 'escalate'), escalateTo: f.getAll('to'), soonDays: field(f, 'soon') }, 'PUT'); showNotice('Reminders saved.'); reload(); }}>
        <Lbl label="Remind after (hours)" hint="Empty means off"><input name="remind" type="number" min={1} max={720} defaultValue={edit.remindAfter ?? ''} className={INPUT} data-autofocus /></Lbl><Lbl label="Escalate after (hours)" hint="Empty means off"><input name="escalate" type="number" min={1} max={1440} defaultValue={edit.escalateAfter ?? ''} className={INPUT} /></Lbl>
        {edit.kind === 'commitment' && <><Lbl label="Due soon means within (days)"><input name="soon" type="number" min={1} max={60} required defaultValue={edit.soonDays ?? 7} className={INPUT} /></Lbl>
          <fieldset className="sm:col-span-2"><legend className="text-label font-medium text-text-2">Who is told when it escalates</legend>{Object.entries(TARGET).map(([k, w]) => <label key={k} className="flex min-h-9 items-center gap-3 max-lg:min-h-11"><input type="checkbox" name="to" value={k} defaultChecked={edit.escalateTo.includes(k)} />{w}</label>)}</fieldset></>}
      </FormDialog>}
    </Panel>
  );
}
