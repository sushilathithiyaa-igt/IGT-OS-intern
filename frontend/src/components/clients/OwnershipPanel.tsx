'use client';

import { useState } from 'react';
import PersonField from '@/components/access/PersonField';
import { FormDialog, INPUT, Lbl, Loading } from '@/components/hr/shared';
import Panel from '@/components/ui/Panel';
import StatusChip from '@/components/ui/StatusChip';
import { useApp } from '@/contexts/AppContext';
import { useAuth } from '@/contexts/AuthContext';
import { openTask, plural, shortDate } from '@/lib/format';
import { problem, send, span } from '@/lib/hr';
import { CHANNEL, FREQUENCY, type ClientOwnership, type CoverNeed, type Holder } from '@/lib/ownership';
import { useApi } from '@/lib/useApi';

const COVER_WORD: Record<string, string> = { asked: 'was asked and has not answered', declined: 'cannot take it', accepted: 'has accepted' };
const v = (f: FormData, k: string) => String(f.get(k) ?? '').trim() || null;

/** Who is responsible for this client, how the client is kept in touch with, and who covers approved leave. */
export default function OwnershipPanel({ clientId, onChanged }: { clientId: string; onChanged: () => void }) {
  const { data: d, error, reload } = useApi<ClientOwnership>(`/api/ownership/clients/${clientId}`), { user } = useAuth(), { showNotice } = useApp();
  const [dialog, setDialog] = useState<'owners' | 'plan' | CoverNeed | null>(null);
  if (!d) return <Panel id="ownership" title="Ownership"><Loading error={error} reload={reload} what="Ownership" /></Panel>;
  const done = () => { reload(); onChanged(); }, run = async (work: () => Promise<unknown>) => { try { await work(); } catch (e) { showNotice(problem(e)); } done(); };
  const holder = (label: string, h: Holder | null, gap: boolean, needed: string) => (
    <div><dt className="text-text-2">{label}</dt><dd className="text-right font-medium">{h ? <>{h.name}<small className="block font-normal text-text-2">{h.able ? `since ${shortDate(h.since)}` : 'has left or cannot sign in'}</small></> : !gap && <span className="font-normal text-text-2">Not set</span>}{gap && <StatusChip tone={label === 'Owner' ? 'danger' : 'warning'}>{needed}</StatusChip>}</dd></div>);
  const p = d.plan, suggestion = !d.primary && d.suggested.length ? d.suggested : [];
  return (
    <Panel id="ownership" title="Ownership" actions={d.rights.setOwners ? <button type="button" className="btn-secondary btn-sm" onClick={() => setDialog('owners')}>{d.primary ? 'Change owners' : 'Set owners'}</button> : undefined}>
      <div className="grid gap-x-8 gap-y-4 md:grid-cols-2">
        <dl className="ws-kv content-start">{holder('Owner', d.primary, d.gaps.includes('owner'), 'Owner needed')}{holder('Backup', d.backup, d.gaps.includes('backup'), 'Backup needed')}</dl>
        <dl className="ws-kv content-start">
          <div><dt className="text-text-2">Contact</dt><dd className="text-right font-medium">{p?.frequency ? `${FREQUENCY[p.frequency]}${p.channel ? `, ${CHANNEL[p.channel].toLowerCase()}` : ''}` : <span className="font-normal text-text-2">Not planned</span>}</dd></div>
          <div><dt className="text-text-2">Last contact</dt><dd className="tabular text-right font-medium">{p?.lastContactOn ? shortDate(p.lastContactOn) : <span className="font-normal text-text-2">Not recorded</span>}</dd></div>
          <div><dt className="text-text-2">Next review</dt><dd className="tabular text-right font-medium">{p?.nextReviewOn ? <>{shortDate(p.nextReviewOn)}{p.nextReviewOn < d.today && <span className="text-error"> (passed)</span>}</> : <span className="font-normal text-text-2">Not set</span>}</dd></div>
        </dl>
      </div>
      {suggestion.length > 0 && <p className="mt-3 text-label text-text-2">Earlier records name {suggestion.map(s => s.name).join(', ')} as account owner. This counts once leadership confirms it.</p>}
      {p?.note && <p className="mt-3 text-text-2 [overflow-wrap:anywhere]">{p.note}</p>}
      {d.rights.editPlan && <button type="button" className="btn-ghost btn-sm mt-2" onClick={() => setDialog('plan')}>{p ? 'Update contact plan' : 'Plan contact and review'}</button>}

      {d.cover.map(n => (
        <section key={n.leaveId} aria-label={`Leave cover ${span(n.from, n.to)}`} className="mt-4 border-t border-border pt-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 basis-64"><h3 className="font-semibold">{n.ownerName} is away {span(n.from, n.to)}</h3>
              <p className="text-text-2">{n.cover ? <>{n.cover.name} {n.cover.able ? COVER_WORD[n.cover.status] : 'has left, so somebody else is needed'}{n.cover.answerNote ? `: ${n.cover.answerNote}` : ''}.</> : <>Nobody covers yet.{n.backupName ? ` ${n.backupName} is the backup${n.backupAway ? ' but is away too' : ''}.` : ''}</>}</p></div>
            <StatusChip tone={n.settled ? 'success' : n.daysUntil <= 2 ? 'danger' : 'warning'}>{n.settled ? 'Covered' : n.cover?.status === 'asked' && n.cover.able ? 'Waiting for an answer' : 'Cover needed'}</StatusChip>
          </div>
          {n.cover?.note && n.cover.status !== 'declined' && <p className="mt-2 [overflow-wrap:anywhere]">{n.cover.note}</p>}
          {n.cover && ['asked', 'accepted'].includes(n.cover.status) && n.cover.steps.length > 0 && <ul className="mt-2">{n.cover.steps.map((s, i) => <li key={i}><label className="flex min-h-9 items-center gap-3 max-lg:min-h-11"><input type="checkbox" checked={s.done} disabled={!(d.rights.arrangeCover || n.mine)} onChange={e => run(() => send(`/api/ownership/cover/${n.cover!.id}/steps`, { index: i, done: e.target.checked }, 'PATCH'))} /><span className={s.done ? 'text-text-2' : ''}>{s.text}</span></label></li>)}</ul>}
          {!!n.work?.length && <details className="mt-2"><summary className="cursor-pointer py-1.5 font-medium">{plural(n.work.length, 'open task')} due by {shortDate(n.to)}</summary><ul>{n.work.map(t => <li key={t.id} className="flex justify-between gap-3 border-b border-border py-2 last:border-0">{d.rights.arrangeCover || user?.id === n.ownerId ? <button type="button" className="min-w-0 text-left hover:text-primary" onClick={() => openTask(t.id)}>{t.title}</button> : <span className="min-w-0">{t.title}</span>}<span className="tabular whitespace-nowrap text-text-2">{shortDate(t.due)}</span></li>)}</ul><p className="pt-1 text-label text-text-2">These tasks stay with {n.ownerName}. Reassign one only if it cannot wait.</p></details>}
          {n.mine && n.cover?.status === 'asked' && <CoverAnswer id={n.cover.id} client={d.name} onDone={done} />}
          {d.rights.arrangeCover && <button type="button" className="btn-secondary btn-sm mt-2" onClick={() => setDialog(n)}>{n.cover && ['asked', 'accepted'].includes(n.cover.status) ? 'Ask someone else' : 'Arrange cover'}</button>}
        </section>
      ))}

      {(d.history.length > 0 || d.pastCover.length > 0) && <details className="mt-4 border-t border-border pt-3"><summary className="cursor-pointer py-1 font-medium">History</summary><ul>
        {d.history.map(h => <li key={h.id} className="border-b border-border py-2 last:border-0"><b className="font-medium">{h.name}</b>, {h.function === 'account_owner' ? 'owner' : 'backup'} <span className="tabular text-text-2">from {shortDate(h.from)}{h.to ? ` to ${shortDate(h.to)}` : ''}{h.setBy ? `, set by ${h.setBy}` : ''}</span>{h.endReason && <small className="block text-label text-text-2">Ended: {h.endReason}</small>}</li>)}
        {d.pastCover.map(c => <li key={c.id} className="border-b border-border py-2 last:border-0"><b className="font-medium">{c.coverName}</b>, cover for {c.ownerName} <span className="tabular text-text-2">{span(c.from, c.to)}</span>{c.status === 'cancelled' && <small className="block text-label text-text-2">{c.endedReason ?? 'Withdrawn'}</small>}</li>)}</ul></details>}

      {dialog === 'owners' && <FormDialog title={d.primary ? 'Change owners' : 'Set owners'} subtitle={d.name} submit="Save owners" onClose={() => setDialog(null)} onSend={async f => { await send(`/api/ownership/clients/${clientId}/owners`, { primaryId: v(f, 'primaryId'), backupId: v(f, 'backupId'), from: v(f, 'from'), reason: v(f, 'reason'), expected: { primaryId: d.primary?.id ?? null, backupId: d.backup?.id ?? null } }, 'PUT'); done(); showNotice('Owners saved.'); }}>
        <PersonField name="primary" label="Owner" hint="Responsible for this client" id={d.primary?.able ? d.primary.id : d.primary ? '' : d.suggested[0]?.id} autoFocus />
        <PersonField name="backup" label="Backup" hint="Takes over when the owner is away" id={d.backup?.able ? d.backup.id : ''} />
        <Lbl label="From"><input name="from" type="date" max={d.today} defaultValue={d.today} required className={INPUT} /></Lbl>
        <Lbl label={d.primary || d.backup ? 'Why it changes' : 'Note (optional)'} wide hint="Kept in the history. Earlier unconfirmed owner entries end when you save."><input name="reason" maxLength={500} required={!!(d.primary && d.backup)} className={INPUT} /></Lbl></FormDialog>}
      {dialog === 'plan' && <FormDialog title="Contact plan" subtitle={d.name} submit="Save plan" onClose={() => setDialog(null)} onSend={async f => { await send(`/api/ownership/clients/${clientId}/plan`, { frequency: v(f, 'frequency'), channel: v(f, 'channel'), note: v(f, 'note'), lastContactOn: v(f, 'last'), nextReviewOn: v(f, 'next'), version: p?.version ?? 0 }, 'PUT'); done(); }}>
        <Lbl label="How often"><select name="frequency" defaultValue={p?.frequency ?? ''} className={INPUT} data-autofocus><option value="">Not planned</option>{Object.entries(FREQUENCY).map(([k, w]) => <option key={k} value={k}>{w}</option>)}</select></Lbl>
        <Lbl label="How"><select name="channel" defaultValue={p?.channel ?? ''} className={INPUT}><option value="">Not decided</option>{Object.entries(CHANNEL).map(([k, w]) => <option key={k} value={k}>{w}</option>)}</select></Lbl>
        <Lbl label="Last contact"><input name="last" type="date" max={d.today} defaultValue={p?.lastContactOn ?? ''} className={INPUT} /></Lbl><Lbl label="Next review"><input name="next" type="date" defaultValue={p?.nextReviewOn ?? ''} className={INPUT} /></Lbl>
        <Lbl label="What to cover" wide hint="Never write a password or code here."><textarea name="note" rows={3} maxLength={1000} defaultValue={p?.note ?? ''} className={INPUT} /></Lbl></FormDialog>}
      {dialog && typeof dialog === 'object' && <FormDialog title="Arrange cover" subtitle={`${d.name}, ${span(dialog.from, dialog.to)}`} submit="Ask to cover" onClose={() => setDialog(null)} onSend={async f => { await send('/api/ownership/cover', { clientId, leaveId: dialog.leaveId, userId: v(f, 'coverId'), note: v(f, 'note'), steps: String(f.get('steps')).split('\n').filter(s => s.trim()), replaces: dialog.cover?.id }); done(); showNotice('Request sent. It counts as covered once they accept.'); }}>
        <PersonField name="cover" label="Who covers" hint={dialog.backupName ? `${dialog.backupName} is the backup${dialog.backupAway ? ' but is away too' : ''}` : undefined} id={dialog.backupAway || dialog.cover?.userId === dialog.backupId ? '' : dialog.backupId} exclude={[dialog.ownerId, dialog.cover?.status !== 'declined' ? dialog.cover?.userId : null]} required autoFocus />
        <Lbl label="What they need to know" wide hint="Never write a password or code here."><textarea name="note" rows={3} maxLength={1000} className={INPUT} /></Lbl>
        <Lbl label="Handover steps, one on each line" wide><textarea name="steps" rows={4} defaultValue={'Client told who to contact\nOpen work explained\nFiles and links shared'} className={INPUT} /></Lbl></FormDialog>}
    </Panel>
  );
}

/** Accept, or decline with a reason. Used on the client page and in My Day, for cover and for taking over a client. */
export function CoverAnswer({ id, client, onDone, path = `/api/ownership/cover/${id}/answer` }: { id: string; client: string; onDone: () => void; path?: string }) {
  const { showNotice } = useApp(), [declining, setDeclining] = useState(false), [busy, setBusy] = useState(false);
  const accept = async () => { setBusy(true); try { await send(path, { accept: true }); showNotice(`Accepted: ${client}.`); } catch (e) { showNotice(problem(e)); } setBusy(false); onDone(); };
  return (
    <span className="mt-2 inline-flex gap-2"><button type="button" className="btn-primary btn-sm" disabled={busy} aria-label={`Accept: ${client}`} onClick={accept}>Accept</button><button type="button" className="btn-secondary btn-sm" aria-label={`Decline: ${client}`} onClick={() => setDeclining(true)}>Decline</button>
      {declining && <FormDialog title="Decline" subtitle={client} submit="Send" onClose={() => setDeclining(false)} onSend={async f => { await send(path, { accept: false, note: v(f, 'note') }); onDone(); }}><Lbl label="Why you cannot take it" wide><input name="note" required maxLength={500} className={INPUT} data-autofocus /></Lbl></FormDialog>}</span>
  );
}
