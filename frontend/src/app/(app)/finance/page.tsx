'use client';

import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Billing, PreparationDialog, PrepareForm, ProfileForm } from '@/components/finance/Billing';
import { Collections, InvoiceDialog, InvoiceForm, Invoices, Ledger } from '@/components/finance/Invoices';
import { Payments, ReceiptDialog, ReceiptForm } from '@/components/finance/Payments';
import { FormDialog, INPUT, Lbl, Loading, PolicyNote } from '@/components/hr/shared';
import { field } from '@/components/register/RecordParts';
import PageHeader from '@/components/ui/PageHeader';
import Panel from '@/components/ui/Panel';
import Tabs from '@/components/ui/Tabs';
import type { Finance, Profile } from '@/lib/finance';
import { inr, plural } from '@/lib/format';
import { problem, send } from '@/lib/hr';
import { useApi } from '@/lib/useApi';

type Open = { kind: 'prep' | 'receipt' | 'invoice' | 'check'; id: string } | { kind: 'profile'; p: Profile | null } | { kind: 'prepare'; clientId: string | null; monthly?: boolean } | { kind: 'newInvoice' | 'newReceipt' | 'rules' } | null;
/** Company money, for leadership and Finance only. Zoho is the ledger: this page reads, prepares and matches. Payroll is not recorded, so no profit is shown. */
function FinancePage() {
  const q = useSearchParams(), prep = q.get('preparation'), { data: d, error, reload } = useApi<Finance>('/api/finance'), retainers = useApi<{ totalRetainers: number }>('/api/analytics/agency/finance');
  const [tab, setTab] = useState(prep ? 'billing' : ['invoices', 'billing', 'payments'].find(t => t === q.get('tab')) ?? 'collections'), [open, setOpen] = useState<Open>(prep ? { kind: 'prep', id: prep } : null), [busy, setBusy] = useState(false), [bad, setBad] = useState<string | null>(null);
  // a form closes itself after saving; by then the new record may already be open
  const closeForm = () => setOpen(o => (o?.kind === 'prepare' || o?.kind === 'newReceipt' ? null : o)), close = () => setOpen(null), done = () => { setOpen(null); reload(); }, read = async () => { setBusy(true); setBad(null); try { await send('/api/finance/ledger/refresh'); reload(); } catch (e) { setBad(problem(e)); } finally { setBusy(false); } };
  const invoice = open?.kind === 'invoice' || open?.kind === 'check' ? d?.invoices.find(i => i.id === open.id) ?? null : null;
  return <div className="ws">
    <PageHeader title="Finance" subtitle="What clients owe, what we bill next, and money that arrived." actions={d?.rights.settings && <button type="button" className="btn-secondary" onClick={() => setOpen({ kind: 'rules' })}>Rules</button>} />
    {d?.rights.settings && !d.settings.confirmedAt && <PolicyNote>An invoice counts for {plural(d.settings.staleDays, 'day')} after it was checked, and {d.settings.accountants === 'finance' ? 'only Finance confirms payments' : 'Finance and leadership confirm payments'}. These rules are a proposal and are not confirmed yet.</PolicyNote>}
    <div className="mt-[18px]"><Tabs label="Finance" value={tab} onChange={setTab} tabs={[{ key: 'collections', label: 'Collections' }, { key: 'invoices', label: 'Invoices' }, { key: 'billing', label: 'Billing' }, { key: 'payments', label: 'Payments', count: d?.receipts.filter(r => ['open', 'partly'].includes(r.state)).length }]} /></div>
    <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} tabIndex={0} className="mt-[18px] grid grid-cols-1 gap-[18px]">
      {!d ? <Panel title="Finance"><Loading error={error} reload={reload} what="Finance" /></Panel> : tab === 'collections' ? <><Collections d={d} retainers={retainers.data ? inr(retainers.data.totalRetainers) : null} /><Ledger d={d} onRefresh={read} busy={busy} problem={bad} /></> : tab === 'invoices' ? <Invoices d={d} onOpen={i => setOpen({ kind: 'invoice', id: i.id })} onNew={() => setOpen({ kind: 'newInvoice' })} />
        : tab === 'billing' ? <Billing d={d} onOpen={id => setOpen({ kind: 'prep', id })} onPrepare={(clientId, monthly) => setOpen({ kind: 'prepare', clientId, monthly })} onProfile={p => setOpen({ kind: 'profile', p })} /> : <Payments d={d} onOpen={id => setOpen({ kind: 'receipt', id })} onNew={() => setOpen({ kind: 'newReceipt' })} />}
    </div>
    {d && <>{open?.kind === 'invoice' && invoice && <InvoiceDialog i={invoice} onClose={close} onCheck={() => setOpen({ kind: 'check', id: invoice.id })} />}{((open?.kind === 'check' && invoice) || open?.kind === 'newInvoice') && <InvoiceForm d={d} i={invoice} onClose={close} onDone={done} />}
      {open?.kind === 'prep' && <PreparationDialog key={open.id} id={open.id} d={d} onClose={close} onChanged={reload} />}{open?.kind === 'prepare' && <PrepareForm d={d} clientId={open.clientId} monthly={open.monthly} onClose={closeForm} onDone={id => { reload(); setOpen({ kind: 'prep', id }); }} />}{open?.kind === 'profile' && <ProfileForm p={open.p} d={d} onClose={close} onDone={done} />}
      {open?.kind === 'receipt' && <ReceiptDialog key={open.id} id={open.id} d={d} onClose={close} onChanged={reload} />}{open?.kind === 'newReceipt' && <ReceiptForm d={d} onClose={closeForm} onDone={id => { reload(); setOpen({ kind: 'receipt', id }); }} />}
      {open?.kind === 'rules' && <FormDialog title="Rules" subtitle="When an invoice is too old to count, and who confirms" submit="Confirm" onClose={close} onSend={async f => { await send('/api/finance/settings', { staleDays: Number(field(f, 'days')), accountants: field(f, 'who') }, 'PUT'); done(); }}><Lbl label="An invoice counts after a check for (days)"><input name="days" type="number" min={1} max={60} required defaultValue={d.settings.staleDays} className={INPUT} data-autofocus /></Lbl><Lbl label="Who confirms payments and tax"><select name="who" defaultValue={d.settings.accountants} className={INPUT}><option value="finance">Finance only</option><option value="leadership">Finance and leadership</option></select></Lbl></FormDialog>}</>}
  </div>;
}
export default function Page() { return <Suspense fallback={null}><FinancePage /></Suspense>; }
