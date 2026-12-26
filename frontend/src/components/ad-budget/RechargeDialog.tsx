'use client';

import { useState } from 'react';
import { Fact, FormDialog, INPUT, Lbl, Loading } from '@/components/hr/shared';
import { AddFile, field, Files, History, Reason, when } from '@/components/register/RecordParts';
import Dialog from '@/components/ui/Dialog';
import StatusChip from '@/components/ui/StatusChip';
import { useApp } from '@/contexts/AppContext';
import { useConfirm } from '@/contexts/ConfirmContext';
import { BILLING, money, PAYER, PLATFORM, SOURCE, STATUS, type AdAccount, type Recharge } from '@/lib/adFunds';
import { plural, shortDate } from '@/lib/format';
import { problem, send } from '@/lib/hr';
import { localDay } from '@/lib/taskDates';
import { useApi } from '@/lib/useApi';

/** When a figure was seen. Empty means now; the typed time is the local time of the person who writes it down. */
export const SeenFields = ({ billing }: { billing: AdAccount['billingMode'] }) => <>
  <Lbl label={billing === 'postpaid' ? 'Amount owed' : 'Balance'} hint={billing === 'postpaid' ? 'What the platform says has not been paid yet' : 'What the platform shows as left'}><input name="amount" type="number" step="0.01" required inputMode="decimal" className={INPUT} data-autofocus /></Lbl>
  <Lbl label="Where it comes from"><select name="source" className={INPUT}>{Object.entries(SOURCE).filter(([k]) => k !== 'imported').map(([k, w]) => <option key={k} value={k}>{w}</option>)}</select></Lbl>
  <Lbl label="When you saw it" hint="Leave empty for now"><input name="seenAt" type="datetime-local" className={INPUT} /></Lbl>
</>;
export const seenBody = (f: FormData) => ({ amount: field(f, 'amount'), source: field(f, 'source'), seenAt: field(f, 'seenAt') ? new Date(field(f, 'seenAt')!).toISOString() : null, note: field(f, 'note') });

const RequestFields = ({ from, currency }: { from?: Recharge; currency: string }) => <>
  <Lbl label={`Amount (${currency})`}><input name="amount" type="number" min="0.01" step="0.01" required inputMode="decimal" defaultValue={from?.amount} className={INPUT} data-autofocus /></Lbl>
  <Lbl label="Needed by"><input name="neededBy" type="date" min={localDay()} defaultValue={from?.neededBy ?? ''} className={INPUT} /></Lbl>
  <Lbl label="Reason" hint="Never write card numbers or passwords." wide><textarea name="reason" rows={3} required maxLength={1000} defaultValue={from?.reason} className={INPUT} /></Lbl>
</>;
const requestBody = (f: FormData) => ({ amount: field(f, 'amount'), neededBy: field(f, 'neededBy'), reason: field(f, 'reason') });
export function AskRecharge({ a, onClose, onDone }: { a: AdAccount; onClose: () => void; onDone: (id: string) => void }) {
  const [key] = useState(() => crypto.randomUUID());
  return <FormDialog title="Ask for a recharge" subtitle={`${a.clientName}, ${a.label}`} submit="Send for approval" onClose={onClose} onSend={async f => {
    const r = await send<Recharge>('/api/ad-funds/recharges', { accountId: a.id, key, ...requestBody(f) }); // the same form sent again finds the same request
    if (r.status === 'draft') await send(`/api/ad-funds/recharges/${r.id}/submit`, { version: r.version });
    onDone(r.id);
  }}><RequestFields currency={a.currency} /><p className="text-label text-text-2 sm:col-span-2">Approval is not a payment. A person pays on the platform or by bank, and Finance writes it down here.</p></FormDialog>;
}

const STEPS: [string, string[]][] = [['Asked', ['submitted', 'returned', 'approved', 'paid', 'failed', 'completed']], ['Approved', ['approved', 'paid', 'failed', 'completed']], ['Paid', ['paid', 'completed']], ['Balance confirmed', ['completed']]];
export default function RechargeDialog({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const base = `/api/ad-funds/recharges/${id}`, { data: r, error, reload } = useApi<Recharge>(base), { showNotice } = useApp(), confirm = useConfirm(), [busy, setBusy] = useState(false), [dialog, setDialog] = useState<'edit' | 'corrections' | 'reject' | 'pay' | 'fail' | 'confirm' | 'cancel' | 'file' | null>(null);
  if (!r || !r.account) return <Dialog title="Recharge" onClose={onClose}><Loading error={error} reload={reload} what="This request" /></Dialog>;
  const a = r.account, [word, tone] = STATUS[r.status], may = r.rights, cur = r.currency, c = r.context, close = () => setDialog(null), done = () => { setDialog(null); reload(); onChanged(); }, sum = money(r.amount, cur);
  const run = async (path: string, body: object, said: string) => { setBusy(true); try { await send(path, body); showNotice(said); } catch (e) { showNotice(problem(e)); } setBusy(false); done(); };
  const b = (label: string, on: () => void, main?: boolean) => <button key={label} type="button" disabled={busy} className={main ? 'btn-primary btn-sm' : 'btn-secondary btn-sm'} onClick={on}>{label}</button>;
  const decide = (action: string, note?: string | null) => send(`/api/approvals/recharge/${id}/decision`, { action, version: String(r.version), note });
  const approve = async () => { if (await confirm(`Approve ${sum} for ${a.clientName}, ${a.label}? This does not pay anything.`, { confirmLabel: 'Approve' })) { setBusy(true); try { await decide('approve'); showNotice('Approved. Finance was told.'); } catch (e) { showNotice(problem(e)); } setBusy(false); done(); } };
  return <Dialog title={`Recharge ${r.number}`} subtitle={[a.clientName, a.branchName, a.label].filter(Boolean).join(', ')} size="lg" onClose={onClose} footer={<button type="button" className="btn-secondary" onClick={onClose}>Close</button>}>
    <div className="grid grid-cols-1 gap-5">
      <div className="flex flex-wrap items-baseline justify-between gap-3"><b className="tabular text-[1.5rem] font-semibold leading-8">{sum}</b><StatusChip tone={tone}>{word}</StatusChip></div>
      <ol aria-label="Steps" className="flex flex-wrap gap-x-5 gap-y-1 text-label">{STEPS.map(([w, on]) => { const yes = on.includes(r.status); return <li key={w} className={yes ? 'font-medium text-success' : 'text-text-2'}><span aria-hidden>{yes ? '✓' : '○'}</span> {w}<span className="sr-only">{yes ? ', done' : ', open'}</span></li>; })}</ol>
      <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{r.reason}</p>
      {r.status === 'returned' && <p role="note" className="text-warning [overflow-wrap:anywhere]">Sent back by {r.decidedBy}: {r.decisionNote}</p>}{r.status === 'rejected' && <p role="note" className="text-error [overflow-wrap:anywhere]">Rejected by {r.decidedBy}: {r.decisionNote}</p>}{r.status === 'failed' && <p role="note" className="text-error [overflow-wrap:anywhere]">The payment failed: {r.failureNote}</p>}
      <div className="flex flex-wrap gap-2 empty:hidden">
        {may.decide && <>{b('Approve', approve, true)}{b('Ask for changes', () => setDialog('corrections'))}{b('Reject', () => setDialog('reject'))}</>}
        {may.submit && b(r.status === 'returned' ? 'Send again' : 'Send for approval', () => run(`${base}/submit`, { version: r.version }, 'Sent for approval.'), true)}{may.edit && b('Change', () => setDialog('edit'))}{may.takeBack && b('Take back', () => run(`${base}/take-back`, { version: r.version }, 'Taken back. It is a draft again.'))}
        {may.pay && b('Record the payment', () => setDialog('pay'), true)}{may.confirm && b('Confirm the balance', () => setDialog('confirm'), true)}{may.fail && b('Payment failed', () => setDialog('fail'))}{may.cancel && b('Cancel request', () => setDialog('cancel'))}
      </div>
      <dl className="ws-kv"><Fact label="Asked by">{r.requestedBy ?? 'Somebody who left'}{r.submittedAt ? `, ${when(r.submittedAt)}` : ''}</Fact>{r.neededBy && <Fact label="Needed by">{shortDate(r.neededBy)}</Fact>}<Fact label="Platform">{PLATFORM[a.platform]}</Fact><Fact label="Way of paying">{a.billingMode ? BILLING[a.billingMode] : 'Not recorded'}</Fact>{a.payer && <Fact label="Who pays">{PAYER[a.payer]}</Fact>}
        {c && <><Fact label={c.billingMode === 'postpaid' ? 'Owed when asked' : 'Balance when asked'}>{c.balance ? `${money(c.balance.amount, cur)}, seen ${when(c.balance.seenAt)}` : 'Not recorded'}</Fact><Fact label="Would last (estimate)">{c.days !== null ? `About ${plural(c.days, 'day')}` : c.why ?? 'Not known'}</Fact>{c.budget !== null && <Fact label="Budget of the month">{money(c.budget, cur)}{c.spent !== null ? `, ${money(c.spent, cur)} spent` : ''}</Fact>}</>}
        {r.decidedAt && r.decidedBy && <Fact label="Decided by">{r.decidedBy}, {when(r.decidedAt)}</Fact>}{r.paidOn && <><Fact label={r.status === 'failed' ? 'Failed payment' : 'Paid'}>{money(r.paidAmount!, cur)} on {shortDate(r.paidOn)}</Fact><Fact label="Payment reference">{r.paymentRef}</Fact><Fact label="Written down by">{r.paidBy ?? 'Somebody who left'}</Fact></>}{r.confirmedAt && <Fact label="Balance confirmed by">{r.confirmedBy ?? 'Somebody who left'}, {when(r.confirmedAt)}</Fact>}</dl>
      <section aria-label="Payment documents"><div className="flex items-center justify-between gap-3"><h3 className="font-semibold">Documents</h3>{may.evidence && b('Add', () => setDialog('file'))}</div><Files base={base} files={r.files ?? []} /></section>
      <details><summary className="cursor-pointer py-1 font-medium">History</summary><History events={r.history ?? []} /></details>
    </div>
    {dialog === 'edit' && <FormDialog title="Change the request" subtitle={`Recharge ${r.number}`} submit="Save" onClose={close} onSend={async f => { await send(base, { ...requestBody(f), version: r.version }, 'PATCH'); done(); }}><RequestFields from={r} currency={cur} /></FormDialog>}
    {dialog === 'pay' && <FormDialog title="Record the payment" subtitle={`${sum} approved. IGT OS does not pay anything.`} submit="Record" onClose={close} onSend={async f => { await send(`${base}/pay`, { version: r.version, amount: field(f, 'amount'), paidOn: field(f, 'paidOn'), reference: field(f, 'reference'), note: field(f, 'note') }); done(); }}>
      <Lbl label={`Amount paid (${cur})`}><input name="amount" type="number" min="0.01" max={r.amount} step="0.01" required defaultValue={r.amount} className={INPUT} data-autofocus /></Lbl><Lbl label="Day of the payment"><input name="paidOn" type="date" max={localDay()} required defaultValue={localDay()} className={INPUT} /></Lbl>
      <Lbl label="Payment reference" hint="From the bank or the platform. Never a card number." wide><input name="reference" required maxLength={120} className={INPUT} /></Lbl><Lbl label="Note (optional)" wide><input name="note" maxLength={500} className={INPUT} /></Lbl></FormDialog>}
    {dialog === 'confirm' && <FormDialog title="Confirm the balance" subtitle={`${a.label}: look at the platform and write down what it shows now`} submit="Confirm" onClose={close} onSend={async f => { await send(`${base}/confirm`, { version: r.version, ...seenBody(f) }); done(); }}><SeenFields billing={a.billingMode} /><Lbl label="Note" hint="Needed when the balance does not show the payment" wide><input name="note" maxLength={500} className={INPUT} /></Lbl></FormDialog>}
    {dialog === 'fail' && <Reason title="Payment failed" subtitle={`Recharge ${r.number}`} label="What went wrong" submit="Record" danger onClose={close} onSend={async note => { await send(`${base}/fail`, { version: r.version, note }); done(); }} />}
    {dialog === 'cancel' && <Reason title="Cancel the request" subtitle={`Recharge ${r.number}`} label="Why it is cancelled" submit="Cancel the request" danger onClose={close} onSend={async note => { await send(`${base}/cancel`, { version: r.version, note }); done(); }} />}
    {(dialog === 'reject' || dialog === 'corrections') && <Reason title={dialog === 'reject' ? 'Reject' : 'Ask for changes'} subtitle={`Recharge ${r.number}`} label={dialog === 'reject' ? 'Why it is rejected' : 'What has to change'} submit={dialog === 'reject' ? 'Reject' : 'Send back'} danger={dialog === 'reject'} onClose={close} onSend={async note => { await decide(dialog, note); done(); }} />}
    {dialog === 'file' && <AddFile base={base} title={`Recharge ${r.number}`} onClose={close} onDone={done} />}
  </Dialog>;
}
