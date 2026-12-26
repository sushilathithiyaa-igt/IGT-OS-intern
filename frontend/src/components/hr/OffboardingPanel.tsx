'use client';

import { useState } from 'react';
import Link from 'next/link';
import { CircleCheck, CircleDashed } from 'lucide-react';
import { RemoveAccess, TransferRole } from '@/components/access/AccessRegister';
import PersonField from '@/components/access/PersonField';
import { FormDialog, INPUT, Lbl, Loading } from '@/components/hr/shared';
import Panel from '@/components/ui/Panel';
import StatusChip from '@/components/ui/StatusChip';
import { useApp } from '@/contexts/AppContext';
import { useConfirm } from '@/contexts/ConfirmContext';
import { openTask, plural, shortDate } from '@/lib/format';
import { problem, send } from '@/lib/hr';
import { LEVEL, PLATFORM } from '@/lib/ownership';
import { dayOf } from '@/lib/taskDates';
import { useApi } from '@/lib/useApi';

interface Item { key: string; label: string; critical: boolean; open: number; settledBy: string; rows: any[] | null }
interface Answer {
  today: string; person: { id: string; name: string }; items: Item[]; critical: number; rights: Record<'start' | 'handover' | 'access' | 'steps' | 'verify' | 'close' | 'disable', boolean>;
  case: { status: string; lastDay: string; startedBy: string | null; verifiedBy: string | null; verifiedAt: string | null; verifyNote: string | null; closedBy: string | null; closedAt: string | null; closeNote: string | null } | null;
}
const WHO: Record<string, string> = { operations: 'Operations settles this', hr: 'HR settles this', leadership: 'Leadership settles this' }, KIND: Record<string, string> = { owner: 'account owner', billing: 'billing administrator', secondary: 'second administrator' };
const text = (f: FormData, k: string) => String(f.get(k) ?? '').trim() || null;
type Open = 'start' | 'stop' | 'verify' | 'close' | { item: string; row: any } | null;

/** Leaving the company. Every open item is read from the real records, so it disappears when the work itself is done. */
export default function OffboardingPanel({ userId, onChanged }: { userId: string; onChanged?: () => void }) {
  const { data: d, error, reload } = useApi<Answer>(`/api/offboarding/${userId}`), { showNotice } = useApp(), confirm = useConfirm(), [dialog, setDialog] = useState<Open>(null);
  if (!d) return <Panel id="leaving" title="Leaving"><Loading error={error} reload={reload} what="Offboarding" /></Panel>;
  const c = d.case, live = c?.status === 'open', done = () => { reload(); onChanged?.(); }, close = () => setDialog(null), name = d.person.name;
  const run = async (work: () => Promise<unknown>) => { try { await work(); done(); } catch (e) { showNotice(problem(e)); } };
  const disable = async () => { if (await confirm(`Close ${name}’s sign-in now? They are signed out at once. This does not wait for the checklist.`, { confirmLabel: 'Close sign-in', danger: true })) run(() => send(`/api/users/${userId}/disable`, { reason: 'Leaving the company' })); };
  if (c?.status === 'closed') return <Panel id="leaving" title="Leaving" actions={<StatusChip tone="neutral">Closed</StatusChip>}><p>Left on {shortDate(c.lastDay)}. Checked by {c.verifiedBy} and signed off by {c.closedBy} on {shortDate(dayOf(c.closedAt!))}.</p>{c.verifyNote && <p className="mt-2 text-text-2">{c.verifyNote}</p>}</Panel>;

  const act = (i: Item, r: any): React.ReactNode => {
    if (i.key === 'tasks') return <button type="button" className="btn-ghost btn-sm" aria-label={`Open task: ${r.title}`} onClick={() => openTask(r.id)}>Open</button>;
    if (i.key === 'projects') return <Link className="btn-ghost btn-sm" href={`/projects/${r.id}`} aria-label={`Open project: ${r.name}`}>Open</Link>;
    if (i.key === 'content') return <Link className="btn-ghost btn-sm" href={`/social?item=${r.id}`} aria-label={`Open post: ${r.title}`}>Open</Link>;
    if (i.key === 'cover') return <Link className="btn-ghost btn-sm" href={`/clients/${r.clientId}#ownership`} aria-label={`Open client: ${r.clientName}`}>Open</Link>;
    if (i.key === 'clients') return live && d.rights.handover ? <button type="button" className="btn-secondary btn-sm" aria-label={`${r.status === 'asked' ? 'Ask someone else' : 'Hand over'}: ${r.name}`} onClick={() => setDialog({ item: 'clients', row: r })}>{r.status === 'asked' ? 'Ask someone else' : 'Hand over'}</button> : null;
    if (i.key === 'access') return d.rights.access ? <button type="button" className="btn-secondary btn-sm" aria-label={`${r.kind === 'grant' ? 'Record removal' : 'Transfer'}: ${r.label}`} onClick={() => setDialog({ item: 'access', row: r })}>{r.kind === 'grant' ? 'Record removal' : 'Transfer'}</button> : null;
    if (i.key === 'steps' || i.key === 'other_steps') return d.rights.steps ? <button type="button" className="btn-secondary btn-sm" aria-label={`Done: ${r.title}`} onClick={() => run(() => send(`/api/hr/checklist/${r.id}`, { done: true }, 'PATCH'))}>Done</button> : null;
    return null;
  };
  const line = (i: Item, r: any): [string, string] => i.key === 'clients' ? [r.name, `${r.role[0].toUpperCase()}${r.role.slice(1)}${r.status === 'asked' ? `. Waiting for ${r.successorName}` : r.answerNote ? `. Declined: ${r.answerNote}` : ''}`]
    : i.key === 'access' ? [r.label, `${PLATFORM[r.platform]}, ${r.clientName ?? 'our own company'}. ${r.kind === 'grant' ? LEVEL[r.level] : `Is the ${KIND[r.kind]}`}${r.soleAdmin ? '. Only one administrator: add another first' : ''}`]
      : i.key === 'loops' || i.key === 'tasks' || i.key === 'content' ? [r.title, r.clientName ?? ''] : i.key === 'projects' ? [r.name, r.clientName] : i.key === 'cover' ? [r.clientName, `${shortDate(r.from)} to ${shortDate(r.to)}`] : i.key === 'assignments' ? [r.clientName, r.function.replace(/_/g, ' ')] : [r.title ?? r.name ?? '', r.dueDate ? `Due ${shortDate(r.dueDate)}` : ''];
  const openItems = d.items.filter(i => i.open), settled = d.items.filter(i => i.critical && !i.open);
  return (
    <Panel id="leaving" title="Leaving" subtitle={live ? `Last working day ${shortDate(c.lastDay)}` : undefined} actions={live ? <StatusChip tone={d.critical ? 'danger' : 'success'}>{d.critical ? `${d.critical} critical open` : 'Nothing critical open'}</StatusChip> : d.rights.start ? <button type="button" className="btn-secondary btn-sm" onClick={() => setDialog('start')}>Start offboarding</button> : undefined}>
      {!live ? <p className="text-text-2">{d.critical ? `Offboarding has not started. ${plural(d.critical, 'item')} would have to be handed over.` : 'Offboarding has not started.'}</p> : <>
        <ul>{openItems.map(i => <li key={i.key} className="border-b border-border py-3 last:border-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><CircleDashed aria-hidden className={`h-4 w-4 ${i.critical ? 'text-error' : 'text-text-2'}`} /><b className="font-semibold">{i.label}{i.key !== 'account' && <span className="ml-1.5 tabular font-normal text-text-2">{i.open}</span>}</b><span className="text-label text-text-2">{i.critical ? 'Critical' : 'Can stay open'}{i.rows ? '' : `. ${WHO[i.settledBy]}`}</span>
            {i.key === 'account' && d.rights.disable && <button type="button" className="btn-danger btn-sm ml-auto" onClick={disable}>Close sign-in now</button>}</div>
          {i.key !== 'account' && i.rows && <details open={i.critical && i.open <= 6} className="mt-1 pl-7"><summary className="cursor-pointer py-1 text-label font-medium text-text-2">Show {plural(i.open, 'item')}</summary><ul>{i.rows.map((r, n) => { const [a, b] = line(i, r); return <li key={r.id ?? `${r.accountId}${r.kind}${n}`} className="flex flex-wrap items-center justify-between gap-2 py-1.5"><span className="min-w-0 [overflow-wrap:anywhere]"><span className="block font-medium">{a}</span>{b && <small className="block text-label text-text-2">{b}</small>}</span>{act(i, r)}</li>; })}</ul></details>}</li>)}</ul>
        {settled.length > 0 && <p className="mt-3 flex items-start gap-2 text-text-2"><CircleCheck aria-hidden className="mt-0.5 h-4 w-4 flex-none text-success" />Settled: {settled.map(i => (i.key === 'account' ? 'sign-in closed' : i.label.toLowerCase())).join(', ')}.</p>}
        {c.verifiedBy && <p className="mt-3">Checked by <b className="font-medium">{c.verifiedBy}</b>, {shortDate(dayOf(c.verifiedAt!))}. {c.verifyNote}</p>}
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border pt-4">
          {d.rights.verify && <button type="button" className={c.verifiedBy ? 'btn-secondary' : 'btn-primary'} disabled={d.critical > 0} onClick={() => setDialog('verify')}>{c.verifiedBy ? 'Check again' : 'Confirm everything is handed over'}</button>}
          {d.rights.close && c.verifiedBy && <button type="button" className="btn-primary" disabled={d.critical > 0 || c.lastDay > d.today} onClick={() => setDialog('close')}>Sign off and close</button>}
          {d.rights.start && <button type="button" className="btn-ghost" onClick={() => setDialog('stop')}>Stop offboarding</button>}
          <span className="basis-full text-label text-text-2">{d.critical ? 'Closing is possible once nothing critical is open.' : !c.verifiedBy ? 'One person confirms, then another administrator signs off.' : c.lastDay > d.today ? `Sign-off is possible from ${shortDate(c.lastDay)}.` : 'Waiting for the sign-off of an administrator who did not do the check.'}</span>
        </div></>}

      {dialog === 'start' && <FormDialog title="Start offboarding" subtitle={name} submit="Start" onClose={close} onSend={async f => { await send(`/api/offboarding/${userId}`, { lastDay: text(f, 'lastDay') }); done(); }}><Lbl label="Last working day" wide><input name="lastDay" type="date" required defaultValue={c?.lastDay ?? ''} className={INPUT} data-autofocus /></Lbl></FormDialog>}
      {dialog === 'stop' && <FormDialog title="Stop offboarding" subtitle={name} submit="Stop offboarding" danger onClose={close} onSend={async f => { await send(`/api/offboarding/${userId}/cancel`, { reason: text(f, 'reason') }); done(); }}><Lbl label="Why it stops" wide><input name="reason" required maxLength={500} className={INPUT} data-autofocus /></Lbl></FormDialog>}
      {dialog === 'verify' && <FormDialog title="Confirm the handover" subtitle={name} submit="Confirm" onClose={close} onSend={async f => { await send(`/api/offboarding/${userId}/verify`, { note: text(f, 'note') }); done(); }}><Lbl label="What you checked" wide hint="Never write a password or code."><textarea name="note" required rows={3} maxLength={1000} className={INPUT} data-autofocus /></Lbl></FormDialog>}
      {dialog === 'close' && <FormDialog title="Sign off and close" subtitle={name} submit="Sign off" onClose={close} onSend={async f => { await send(`/api/offboarding/${userId}/close`, { note: text(f, 'note') }); done(); }}><p className="sm:col-span-2">Their employment record becomes “Left”. Work, documents and history are kept.</p><Lbl label="Note (optional)" wide><input name="note" maxLength={1000} className={INPUT} data-autofocus /></Lbl></FormDialog>}
      {dialog && typeof dialog === 'object' && dialog.item === 'clients' && <FormDialog title="Hand over client" subtitle={dialog.row.name} submit="Ask to take over" onClose={close} onSend={async f => { await send(`/api/offboarding/${userId}/handover`, { clientId: dialog.row.id, function: dialog.row.function, successorId: text(f, 'nextId') }); done(); }}><PersonField name="next" label={`New ${dialog.row.role}`} hint="They become responsible once they accept." required exclude={[userId, dialog.row.successorId]} autoFocus /></FormDialog>}
      {dialog && typeof dialog === 'object' && dialog.item === 'access' && (dialog.row.kind === 'grant' ? <RemoveAccess accountId={dialog.row.accountId} grantId={dialog.row.grantId} person={name} label={dialog.row.label} onClose={close} onSaved={done} /> : <TransferRole accountId={dialog.row.accountId} role={dialog.row.kind} label={dialog.row.label} exclude={userId} onClose={close} onSaved={done} />)}
    </Panel>
  );
}
