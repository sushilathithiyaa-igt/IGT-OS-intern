'use client';

import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Download, Plus } from 'lucide-react';
import SupplierBills from '@/components/finance/SupplierBills';
import PageHeader from '@/components/ui/PageHeader';
import Panel from '@/components/ui/Panel';
import StatusChip from '@/components/ui/StatusChip';
import Tabs from '@/components/ui/Tabs';
import { FormDialog, INPUT, Lbl, Loading } from '@/components/hr/shared';
import { useApp } from '@/contexts/AppContext';
import { useAuth } from '@/contexts/AuthContext';
import { selectableClients } from '@/lib/clientEngagement';
import { plural, shortDate } from '@/lib/format';
import { EXPENSE, problem, REQUEST_TONE, REQUEST_WORD, send } from '@/lib/hr';
import { localDay } from '@/lib/taskDates';
import { API_BASE, useApi } from '@/lib/useApi';

interface Claim { id: string; userId: string; name: string; amount: number; category: string; spentOn: string; purpose: string; clientName: string | null; receiptRef: string | null; receiptName: string | null; status: string; decisionNote: string | null; decidedByName: string | null; reimbursementRef: string | null }
type Decision = 'approved' | 'rejected' | 'reimbursed';
const money = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
const ASK: Record<Decision, { title: string; submit: string; label: string; need: boolean }> = {
  approved: { title: 'Approve this claim?', submit: 'Approve claim', label: 'Note (optional)', need: false }, rejected: { title: 'Reject this claim?', submit: 'Reject claim', label: 'Why is it rejected?', need: true },
  reimbursed: { title: 'Mark as reimbursed?', submit: 'Mark reimbursed', label: 'Payment reference', need: true },
};

/** Expense claims with a receipt. Finance and leadership decide; nobody decides their own. No money moves here. */
function ExpensesPage() {
  const { state, showNotice } = useApp(), { user } = useAuth();
  const { data, error, reload } = useApi<{ canDecide: boolean; claims: Claim[] }>('/api/expenses');
  const q = useSearchParams(), bill = q.get('bill'), bills = !!user && (['super_admin', 'admin', 'ops'].includes(user.role) || (user.department === 'finance' && user.role !== 'viewer'));
  const [picked, setTab] = useState<string | null>(null), [add, setAdd] = useState(false), [act, setAct] = useState<{ c: Claim; to: Decision } | null>(null);
  const tab = picked ?? (bills && (bill || q.get('tab') === 'bills') ? 'bills' : 'mine'); // the user arrives after the first drawing
  const mine = (data?.claims ?? []).filter(c => c.userId === user?.id), others = (data?.claims ?? []).filter(c => c.userId !== user?.id), list = tab === 'mine' ? mine : others;
  const withdraw = async (c: Claim) => { try { await send(`/api/expenses/${c.id}/withdraw`); reload(); } catch (e) { showNotice(problem(e)); } };
  const row = (c: Claim) => (
    <li key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border py-3 last:border-0">
      <span className="min-w-0 flex-1 basis-64 [overflow-wrap:anywhere]"><b className="font-semibold">{c.purpose}</b><small className="block text-label text-text-2">{[tab === 'team' && c.name, EXPENSE[c.category], shortDate(c.spentOn), c.clientName, c.receiptRef && `Receipt ${c.receiptRef}`].filter(Boolean).join(' · ')}</small>
        {(c.decisionNote || c.reimbursementRef) && <small className="block text-label text-text-2">{[c.decisionNote && `${c.decidedByName}: ${c.decisionNote}`, c.reimbursementRef && `Paid, reference ${c.reimbursementRef}`].filter(Boolean).join(' · ')}</small>}</span>
      <span className="tabular font-semibold">{money(c.amount)}</span>
      {c.receiptName && <a className="icon-btn" href={`${API_BASE}/api/expenses/${c.id}/receipt`} aria-label={`Download the receipt for ${c.purpose}`} title="Download receipt"><Download aria-hidden className="h-4 w-4" /></a>}
      <StatusChip tone={REQUEST_TONE[c.status]}>{REQUEST_WORD[c.status]}</StatusChip>
      {tab === 'mine' && c.status === 'pending' && <button type="button" className="btn-secondary btn-sm" onClick={() => withdraw(c)}>Withdraw<span className="sr-only"> {c.purpose}</span></button>}
      {tab === 'team' && c.status === 'pending' && <span className="flex gap-2"><button type="button" className="btn-primary btn-sm" onClick={() => setAct({ c, to: 'approved' })}>Approve<span className="sr-only"> {c.purpose}</span></button><button type="button" className="btn-secondary btn-sm" onClick={() => setAct({ c, to: 'rejected' })}>Reject<span className="sr-only"> {c.purpose}</span></button></span>}
      {tab === 'team' && c.status === 'approved' && <button type="button" className="btn-secondary btn-sm" onClick={() => setAct({ c, to: 'reimbursed' })}>Mark reimbursed<span className="sr-only"> {c.purpose}</span></button>}
    </li>);
  return (
    <div className="ws">
      <PageHeader title="Expenses" subtitle="Claim what you spent for work. Finance decides and records the payment." actions={<button type="button" className="btn-primary" onClick={() => setAdd(true)}><Plus aria-hidden className="h-4 w-4" />New claim</button>} />
      {(data?.canDecide || bills) && <div className="mb-[18px]"><Tabs label="Expenses" tabs={[{ key: 'mine', label: 'My claims' }, ...(data?.canDecide ? [{ key: 'team', label: 'To decide', count: others.filter(c => c.status === 'pending').length }] : []), ...(bills ? [{ key: 'bills', label: 'Supplier bills' }] : [])]} value={tab} onChange={setTab} /></div>}
      <div role={data?.canDecide || bills ? 'tabpanel' : undefined} id={`panel-${tab}`} aria-labelledby={data?.canDecide || bills ? `tab-${tab}` : undefined}>
        {tab === 'bills' ? <SupplierBills first={bill} /> : <Panel id="claims" title={tab === 'mine' ? 'My claims' : 'Claims from the team'} actions={data && plural(list.length, 'claim')}>{!data ? <Loading error={error} reload={reload} what="Expenses" /> : !list.length ? <p className="text-text-2">{tab === 'mine' ? 'You have no expense claims.' : 'Nobody has claimed an expense.'}</p> : <ul>{list.map(row)}</ul>}</Panel>}
      </div>
      {add && <FormDialog title="New expense claim" submit="Send claim" onClose={() => setAdd(false)} onSend={async f => { if (!(f.get('receipt') as File)?.size) f.delete('receipt'); await send('/api/expenses', f); reload(); setTab('mine'); showNotice('Claim sent to Finance.'); }}>
        <Lbl label="Amount in rupees"><input name="amount" type="number" min="0.01" step="0.01" required className={INPUT} data-autofocus /></Lbl>
        <Lbl label="Category"><select name="category" className={INPUT}>{Object.entries(EXPENSE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Lbl>
        <Lbl label="Date spent"><input name="spentOn" type="date" required max={localDay()} defaultValue={localDay()} className={INPUT} /></Lbl>
        <Lbl label="Client (optional)"><select name="clientId" className={INPUT}><option value="">No client</option>{selectableClients(state.clients, user).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Lbl>
        <Lbl label="What was it for?" wide><input name="purpose" required maxLength={500} className={INPUT} /></Lbl>
        <Lbl label="Receipt or bill number"><input name="receiptRef" maxLength={120} className={INPUT} /></Lbl>
        <Lbl label="Receipt file" hint="PDF, JPG or PNG, up to 10 MB. A file or a number is needed."><input name="receipt" type="file" accept=".pdf,.jpg,.jpeg,.png" className={INPUT} /></Lbl>
      </FormDialog>}
      {act && <FormDialog size="sm" danger={act.to === 'rejected'} title={ASK[act.to].title} subtitle={`${act.c.name}, ${money(act.c.amount)}, ${act.c.purpose}`} submit={ASK[act.to].submit} onClose={() => setAct(null)} onSend={async f => { await send(`/api/expenses/${act.c.id}/decision`, { status: act.to, note: f.get('note') }); reload(); }}>
        {act.to === 'reimbursed' && <p className="sm:col-span-2">This only records a payment made outside IGT OS.</p>}
        <Lbl label={ASK[act.to].label} wide><input name="note" required={ASK[act.to].need} maxLength={500} className={INPUT} data-autofocus /></Lbl></FormDialog>}
    </div>
  );
}
export default function Page() { return <Suspense fallback={null}><ExpensesPage /></Suspense>; }
