'use client';

import { useState } from 'react';
import PersonField from '@/components/access/PersonField';
import { Fact, FormDialog, INPUT, Lbl, Loading } from '@/components/hr/shared';
import { AddFile, field, Files, History, Reason, when } from '@/components/register/RecordParts';
import Dialog from '@/components/ui/Dialog';
import StatusChip from '@/components/ui/StatusChip';
import { useApp } from '@/contexts/AppContext';
import { useAuth } from '@/contexts/AuthContext';
import { useConfirm } from '@/contexts/ConfirmContext';
import { DEPARTMENT_LABEL } from '@/lib/adminApi';
import { AUDIENCE } from '@/lib/approvals';
import { selectableClients } from '@/lib/clientEngagement';
import { shortDate } from '@/lib/format';
import { problem, send } from '@/lib/hr';
import { CATEGORY, docState, versionWord, type Doc, type Version } from '@/lib/knowledge';
import { addDays, localDay } from '@/lib/taskDates';
import { isStaffRole } from '@/lib/taskRights';
import { useApi } from '@/lib/useApi';
import DocText from './DocText';

function TextFields({ from, revision }: { from?: Version; revision?: boolean }) {
  return <><Lbl label="Text" hint="Start a heading with # and a list with - or 1. Never write passwords or patient details." wide><textarea name="body" rows={14} required maxLength={60000} defaultValue={from?.body} className={`${INPUT} font-mono text-label`} data-autofocus={revision || undefined} /></Lbl>
    <Lbl label={revision ? 'What changes' : 'Note for the reviewer'} wide><input name="changeNote" maxLength={500} required={revision} defaultValue={revision ? '' : from?.changeNote ?? ''} className={INPUT} /></Lbl>
    <Lbl label="Original file" hint="Link, for example in Drive. Its own access rules still apply."><input name="sourceUrl" type="url" maxLength={1000} placeholder="https://" defaultValue={from?.sourceUrl ?? ''} className={INPUT} /></Lbl><Lbl label="Applies from" hint="Empty: the day it is published"><input name="effectiveOn" type="date" defaultValue={revision ? '' : from?.effectiveOn ?? ''} className={INPUT} /></Lbl></>;
}
function DetailFields({ d }: { d?: Doc }) {
  const { state } = useApp(), { user } = useAuth(), staff = isStaffRole(user?.role), [category, setCategory] = useState(d?.category ?? 'sop'), today = localDay();
  return <><Lbl label="Title" wide><input name="title" required maxLength={200} defaultValue={d?.title} className={INPUT} data-autofocus /></Lbl>
    <Lbl label="Kind"><select name="category" value={category} onChange={e => setCategory(e.target.value)} className={INPUT}>{Object.entries(CATEGORY).map(([k, w]) => <option key={k} value={k}>{w}</option>)}</select></Lbl>
    {category === 'client' && <Lbl label="Client"><select name="clientId" required defaultValue={d?.clientId ?? ''} className={INPUT}><option value="">Choose</option>{selectableClients(state.clients, user).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Lbl>}
    <Lbl label="Department"><select name="department" defaultValue={d?.department ?? ''} className={INPUT}><option value="">All departments</option>{Object.entries(DEPARTMENT_LABEL).filter(([k]) => staff || k === user?.department || k === d?.department).map(([k, w]) => <option key={k} value={k}>{w}</option>)}</select></Lbl>
    <Lbl label="Who can read it"><select name="audience" defaultValue={d?.audience ?? 'everyone'} className={INPUT}>{Object.entries(AUDIENCE).map(([k, w]) => <option key={k} value={k}>{w}</option>)}</select></Lbl>
    <PersonField name="owner" label="Owner" hint="Keeps it correct" id={d ? d.ownerId : user?.id} /><Lbl label="Next review"><input name="reviewOn" type="date" min={d?.reviewOn && d.reviewOn < today ? d.reviewOn : today} defaultValue={d ? d.reviewOn ?? '' : addDays(today, 180)} className={INPUT} /></Lbl></>;
}
const detailBody = (f: FormData) => ({ title: field(f, 'title'), category: field(f, 'category'), clientId: field(f, 'clientId'), department: field(f, 'department'), audience: field(f, 'audience'), ownerId: field(f, 'ownerId'), reviewOn: field(f, 'reviewOn') });
const textBody = (f: FormData) => ({ body: field(f, 'body'), changeNote: field(f, 'changeNote'), sourceUrl: field(f, 'sourceUrl'), effectiveOn: field(f, 'effectiveOn') });
export function NewDoc({ onClose, onDone }: { onClose: () => void; onDone: (d: Doc) => void }) {
  return <FormDialog title="New document" subtitle="It starts as a draft. Colleagues can read it after a review." submit="Save as draft" size="lg" onClose={onClose} onSend={async f => onDone(await send<Doc>('/api/knowledge', { ...detailBody(f), ...textBody(f) }))}><DetailFields /><TextFields /></FormDialog>;
}

export default function DocDialog({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const { data: d, error, reload } = useApi<Doc>(`/api/knowledge/${id}`), { showNotice } = useApp(), confirm = useConfirm(), [dialog, setDialog] = useState<'edit' | 'revise' | 'details' | 'file' | 'reviewed' | 'archive' | 'reject' | 'corrections' | null>(null), [busy, setBusy] = useState(false), [chosen, setChosen] = useState<string | null>(null);
  if (!d) return <Dialog title="Document" onClose={onClose}><Loading error={error} reload={reload} what="This document" /></Dialog>;
  const versions = d.versions ?? [], open = versions.find(v => ['draft', 'review'].includes(v.status)), published = versions.find(v => v.status === 'published'), v = versions.find(x => x.id === chosen) ?? (d.rights.decide || d.rights.edit ? open ?? published : published ?? open) ?? versions[0], [word, tone] = docState(d), r = d.rights, base = `/api/knowledge/${id}`;
  const done = () => { setDialog(null); setChosen(null); reload(); onChanged(); }, b = (label: string, on: () => void, main?: boolean) => <button type="button" disabled={busy} className={main ? 'btn-primary btn-sm' : 'btn-secondary btn-sm'} onClick={on}>{label}</button>;
  const run = async (work: () => Promise<unknown>, said: string) => { setBusy(true); try { await work(); showNotice(said); } catch (e) { showNotice(problem(e)); } setBusy(false); done(); };
  const decide = (action: string, note?: string | null) => send(`/api/approvals/document/${id}/decision`, { action, version: String(open!.rev), note });
  const drop = async () => { if (await confirm(d.publishedVersion ? 'Drop this draft? The published text stays.' : 'Drop this draft? The document is archived.', { confirmLabel: 'Drop', danger: true })) await run(() => send(`${base}/drop`, { rev: open!.rev }), 'The draft was dropped.'); };
  return <Dialog title={d.title} subtitle={[CATEGORY[d.category], d.clientName, d.department && DEPARTMENT_LABEL[d.department]].filter(Boolean).join(', ')} size="lg" onClose={onClose} footer={<button type="button" className="btn-secondary" onClick={onClose}>Close</button>}>
    <div className="grid grid-cols-1 gap-5">
      <div className="flex flex-wrap items-center gap-2"><StatusChip tone={tone}>{word}</StatusChip>{v && <span className="text-label text-text-2">Version {v.version}{v.status !== 'published' ? `, ${versionWord[v.status].toLowerCase()}` : v.effectiveOn ? `, applies from ${shortDate(v.effectiveOn)}` : ''}</span>}</div>
      {d.archivedAt && <p className="[overflow-wrap:anywhere]"><b>Archived:</b> {d.archiveReason}</p>}
      {v && ['draft', 'review'].includes(v.status) && <p role="note" className="text-warning">This is a proposal. It is not valid until it is published.{published && ' The published version still applies.'}</p>}
      {v?.status === 'superseded' && <p role="note" className="text-warning">This version was replaced and no longer applies.</p>}
      <div className="flex flex-wrap gap-2">
        {r.decide && <>{b('Publish', () => run(() => decide('approve'), `Published: ${d.title}`), true)}{b('Ask for changes', () => setDialog('corrections'))}{b('Reject', () => setDialog('reject'))}</>}
        {r.submit && b('Send for review', () => run(() => send(`${base}/submit`, { rev: open!.rev }), 'Sent for review.'), true)}{r.edit && b('Change draft', () => setDialog('edit'))}{d.openStatus === 'review' && !r.decide && r.drop && b('Take back', () => run(() => send(`${base}/drop`, { back: true, rev: open!.rev }), 'It is a draft again.'))}{d.openStatus === 'draft' && r.drop && b('Drop draft', () => void drop())}
        {r.reviewed && b('Still correct', () => setDialog('reviewed'), d.reviewLate)}{r.revise && b('Suggest a new version', () => setDialog('revise'))}{r.details && !!d.publishedVersion && d.openStatus !== 'review' && b('Details', () => setDialog('details'))}{r.archive && d.openStatus !== 'review' && !!d.publishedVersion && b('Archive', () => setDialog('archive'))}{r.restore && b('Restore', () => run(() => send(`${base}/archive`, { restore: true }), 'The document is back.'))}
      </div>
      {v && <article aria-label="Text"><DocText text={v.body} />{v.sourceUrl && <p className="mt-3"><a href={v.sourceUrl} target="_blank" rel="noopener noreferrer" className="font-medium text-primary underline-offset-2 hover:underline">Open the original file</a></p>}</article>}
      <dl className="ws-kv"><Fact label="Owner">{d.ownerName ?? 'Nobody'}</Fact><Fact label="Next review">{d.reviewOn ? shortDate(d.reviewOn) : 'Not set'}</Fact><Fact label="Published">{d.publishedAt ? `${d.publishedBy ?? 'Somebody who left'}, ${when(d.publishedAt)}` : 'Not yet'}</Fact><Fact label="Who can read it">{AUDIENCE[d.audience]}</Fact></dl>
      {((d.files ?? []).length > 0 || r.evidence) && <section aria-label="Files"><div className="flex items-center justify-between gap-3"><h3 className="font-semibold">Files</h3>{r.evidence && b('Add', () => setDialog('file'))}</div><Files base={base} files={d.files ?? []} /></section>}
      {versions.length > 1 && <details><summary className="cursor-pointer py-1 font-medium">Versions</summary><ul>{versions.map(x => <li key={x.id} className="flex items-center justify-between gap-3 border-b border-border py-2 last:border-0"><span className="min-w-0 [overflow-wrap:anywhere]"><b className="font-medium">Version {x.version}</b> <span className="text-label text-text-2">{versionWord[x.status]}, by {x.by ?? 'somebody who left'}</span>{x.changeNote && <small className="block text-label text-text-2">{x.changeNote}</small>}</span>{x.id === v?.id ? <span className="text-label text-text-2">Shown</span> : <button type="button" className="btn-ghost btn-sm" aria-label={`Show version ${x.version}`} onClick={() => setChosen(x.id)}>Show</button>}</li>)}</ul></details>}
      {(d.history ?? []).length > 0 && <details><summary className="cursor-pointer py-1 font-medium">History</summary><History events={d.history!} /></details>}
    </div>
    {dialog === 'edit' && open && <FormDialog title="Change draft" subtitle={d.title} submit="Save draft" size="lg" onClose={() => setDialog(null)} onSend={async f => { await send(`${base}/draft`, { ...(d.publishedVersion ? {} : detailBody(f)), ...textBody(f), rev: open.rev }, 'PATCH'); done(); }}>{!d.publishedVersion && <DetailFields d={d} />}<TextFields from={open} /></FormDialog>}
    {dialog === 'revise' && <FormDialog title="New version" subtitle="The published text stays valid until this one is published." submit="Save as draft" size="lg" onClose={() => setDialog(null)} onSend={async f => { await send(`${base}/versions`, textBody(f)); done(); }}><TextFields from={published} revision /></FormDialog>}
    {dialog === 'details' && <FormDialog title="Details" subtitle={d.title} submit="Save" size="lg" onClose={() => setDialog(null)} onSend={async f => { await send(base, detailBody(f), 'PATCH'); done(); }}><DetailFields d={d} /></FormDialog>}
    {dialog === 'file' && <AddFile base={base} title={d.title} onClose={() => setDialog(null)} onDone={done} />}
    {dialog === 'reviewed' && <FormDialog title="Still correct" subtitle={d.title} submit="Confirm" onClose={() => setDialog(null)} onSend={async f => { await send(`${base}/reviewed`, { reviewOn: field(f, 'reviewOn'), note: field(f, 'note') }); done(); }}><Lbl label="Next review"><input name="reviewOn" type="date" required min={addDays(localDay(), 1)} defaultValue={addDays(localDay(), 180)} className={INPUT} data-autofocus /></Lbl><Lbl label="Note" wide><textarea name="note" rows={2} maxLength={500} className={INPUT} /></Lbl></FormDialog>}
    {dialog === 'archive' && <Reason title="Archive" subtitle={d.title} label="Why nobody needs it any more" submit="Archive" danger onClose={() => setDialog(null)} onSend={async note => { await send(`${base}/archive`, { note }); done(); }} />}
    {(dialog === 'reject' || dialog === 'corrections') && <Reason title={dialog === 'reject' ? 'Reject' : 'Ask for changes'} subtitle={d.title} label={dialog === 'reject' ? 'Why it is rejected' : 'What has to change'} submit={dialog === 'reject' ? 'Reject' : 'Send back'} danger={dialog === 'reject'} onClose={() => setDialog(null)} onSend={async note => { await decide(dialog, note); done(); }} />}
  </Dialog>;
}
