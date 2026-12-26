'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Fact, FormDialog, INPUT, Lbl, TableBox } from '@/components/hr/shared';
import { field, when } from '@/components/register/RecordParts';
import Dialog from '@/components/ui/Dialog';
import { FilterBar, SearchField, SelectField } from '@/components/ui/Field';
import KpiCard from '@/components/ui/KpiCard';
import Panel from '@/components/ui/Panel';
import StatusChip from '@/components/ui/StatusChip';
import { AGING, CONNECTION, invoiceState, rupees, SOURCE, type Finance, type Invoice } from '@/lib/finance';
import { plural, shortDate } from '@/lib/format';
import { monthName, send } from '@/lib/hr';
import { localDay } from '@/lib/taskDates';
import { API_BASE } from '@/lib/useApi';

const owed = (i: Invoice) => ['open', 'partly', 'late'].includes(i.state);
/** Where the figures come from, when they were read, and what could not be placed. */
export function Ledger({ d, onRefresh, busy, problem }: { d: Finance; onRefresh: () => void; busy: boolean; problem: string | null }) {
  const l = d.ledger, [word, tone] = CONNECTION[l.status], run = l.lastRun, issues = run?.ok ? run.problems : [];
  return <Panel id="ledger" title="Zoho" subtitle="The official books. IGT OS only reads from it." actions={<StatusChip tone={tone}>{word}</StatusChip>}>
    <p>{l.status === 'not_connected' ? 'Zoho is not connected. Look an invoice up in Zoho and enter what you see: it then counts as checked.' : l.status === 'demo' ? 'These invoices are fictional. Reading again shows how it works; no account is used.' : l.status === 'needs_authorization' ? 'Zoho has not given access yet, or has withdrawn it. The administrator renews it.' : run?.ok === false ? run.error : `${plural(run?.seen ?? 0, 'invoice')} read.`}{l.lastOk && <> Last read {when(l.lastOk)}.</>}</p>
    {l.missing.length > 0 && <details className="mt-2"><summary className="cursor-pointer py-1 font-medium">What is needed to connect</summary><p>These settings are missing on the server: {l.missing.join(', ')}. The steps are in FINANCE.md. Reading stays switched off until they are there.</p></details>}
    {l.mode && <button type="button" className="btn-secondary btn-sm mt-3" disabled={busy} onClick={onRefresh}>{busy ? 'Reading…' : 'Read again'}</button>}{problem && <p role="alert" className="mt-2 text-error">{problem}</p>}
    {issues.length > 0 && <div className="mt-3"><h3 className="font-semibold">Not taken over</h3><ul>{issues.map((p, i) => <li key={i} className="border-b border-border py-2 last:border-0"><b className="font-medium">{p.ref}</b>: {p.why}</li>)}</ul></div>}
  </Panel>;
}
export function Collections({ d, retainers }: { d: Finance; retainers: string | null }) {
  const c = d.collections;
  return <>
    <section aria-label="Key figures" className="grid gap-[18px] sm:grid-cols-2 xl:grid-cols-4"><KpiCard label="Still owed" value={rupees(c.owed)} hint={plural(c.count, 'invoice')} tone="info" /><KpiCard label="Past the due date" value={rupees(c.late)} hint={plural(c.lateCount, 'invoice')} tone={c.lateCount ? 'danger' : 'success'} /><KpiCard label="Not counted" value={c.notCounted.count} hint={c.notCounted.count ? `${rupees(c.notCounted.amount)}: not checked in Zoho lately` : 'Every open invoice is checked'} tone={c.notCounted.count ? 'warning' : 'neutral'} /><KpiCard label="Monthly retainers" value={retainers} hint="Agreed with active clients" /></section>
    <div className="grid grid-cols-1 gap-[18px] lg:grid-cols-2">
      <Panel id="aging" title="How late"><table className="ws-table"><thead><tr><th scope="col">Open invoices</th><th scope="col">Count</th><th scope="col">Owed</th></tr></thead><tbody>{c.aging.map(a => <tr key={a.key}><td>{AGING[a.key]}</td><td className="tabular">{a.count}</td><td className="tabular">{rupees(a.amount)}</td></tr>)}</tbody></table></Panel>
      <Panel id="months" title="By month of the invoice" subtitle="Before any payment that Zoho does not show yet"><table className="ws-table"><thead><tr><th scope="col">Month</th><th scope="col">Invoiced</th><th scope="col">Paid</th></tr></thead><tbody>{c.months.map(m => <tr key={m.month}><td>{monthName(m.month)}</td><td className="tabular">{rupees(m.invoiced)}</td><td className="tabular">{rupees(m.paid)}</td></tr>)}</tbody></table></Panel>
    </div>
    <Panel id="owing" title="Clients who owe">{!c.clients.length ? <p className="text-text-2">No checked invoice is open.</p> : <TableBox label="Clients who owe"><table className="ws-table"><thead><tr><th scope="col">Client</th><th scope="col">Owed</th><th scope="col">Past due</th><th scope="col">Oldest</th></tr></thead><tbody>{c.clients.map(x => <tr key={x.id}><td><Link className="font-medium underline-offset-2 hover:underline" href={`/clients/${x.id}`}>{x.name}</Link></td><td className="tabular">{rupees(x.owed)}</td><td className="tabular">{x.late ? rupees(x.late) : 'Nothing'}</td><td>{x.oldest ? `${plural(x.oldest, 'day')} late` : 'Not due yet'}</td></tr>)}</tbody></table></TableBox>}</Panel>
  </>;
}
const SHOW: [string, string, (i: Invoice) => boolean][] = [['open', 'Open', owed], ['late', 'Past the due date', i => i.state === 'late'], ['unchecked', 'Not checked lately', i => owed(i) && i.trust !== 'checked'], ['waits', 'Paid, not in Zoho yet', i => i.waitsForZoho > 0], ['paid', 'Paid', i => ['paid', 'credited'].includes(i.state)], ['all', 'All', () => true]];
export function Invoices({ d, onOpen, onNew }: { d: Finance; onOpen: (i: Invoice) => void; onNew: () => void }) {
  const [show, setShow] = useState('open'), [text, setText] = useState(''), find = text.trim().toLowerCase(), rows = d.invoices.filter(i => SHOW.find(([k]) => k === show)![2](i) && `${i.number} ${i.clientName}`.toLowerCase().includes(find));
  return <><FilterBar active={!!text || show !== 'open'} onReset={() => { setText(''); setShow('open'); }}><SearchField label="Client or number" value={text} onChange={setText} /><SelectField label="Show" value={show} onChange={setShow}>{SHOW.map(([k, w, t]) => <option key={k} value={k}>{w} ({d.invoices.filter(t).length})</option>)}</SelectField></FilterBar>
    <Panel id="invoices" title="Invoices" actions={<><a className="btn-secondary btn-sm" href={`${API_BASE}/api/finance/export`}>Export</a><button type="button" className="btn-secondary btn-sm" onClick={onNew}>Enter from Zoho</button></>}>{!rows.length ? <p className="text-text-2">{d.invoices.length ? 'No invoice matches.' : 'No invoice is recorded yet.'}</p> : <TableBox label="Invoices"><table className="ws-table"><thead><tr><th scope="col">Invoice</th><th scope="col">Client</th><th scope="col">Total</th><th scope="col">Still owed</th><th scope="col">Due</th><th scope="col">State</th><th scope="col">Source</th></tr></thead><tbody>{rows.slice(0, 300).map(i => { const [word, tone] = invoiceState(i), sure = i.trust === 'checked'; return <tr key={i.id}><td><button type="button" className="text-left font-medium underline-offset-2 hover:underline" onClick={() => onOpen(i)}>{i.number}</button></td><td>{i.clientName}</td><td className="tabular">{rupees(i.total)}</td><td className="tabular">{owed(i) ? rupees(i.balance) : ''}{i.waitsForZoho > 0 && <small className="block text-label text-text-2">{rupees(i.waitsForZoho)} arrived, not in Zoho yet</small>}</td><td className="whitespace-nowrap">{i.dueOn ? shortDate(i.dueOn) : 'No date'}</td><td><StatusChip tone={sure ? tone : 'neutral'}>{sure || i.state !== 'late' ? word : 'Open'}</StatusChip></td><td>{SOURCE[i.source]}{i.trust === 'old' && <small className="block text-label text-warning">Too old, not counted</small>}</td></tr>; })}</tbody></table></TableBox>}{rows.length > 300 && <p className="mt-3 text-label text-text-2">The first 300 of {rows.length}. Search to see others.</p>}</Panel></>;
}
/** What somebody saw in Zoho. It never changes Zoho. */
export function InvoiceForm({ d, i, onClose, onDone }: { d: Finance; i: Invoice | null; onClose: () => void; onDone: () => void }) {
  const [status, setStatus] = useState(i && ['draft', 'cancelled', 'paid'].includes(i.status) ? i.status : 'pending');
  return <FormDialog title={i ? 'Check the invoice' : 'Enter an invoice from Zoho'} subtitle="Write what Zoho shows now. Nothing is changed in Zoho." submit="Save" size="lg" onClose={onClose} onSend={async f => { await send('/api/finance/invoices', { clientId: i?.clientId ?? field(f, 'clientId'), number: i?.number ?? field(f, 'number'), status, issuedOn: field(f, 'issuedOn'), dueOn: field(f, 'dueOn'), total: field(f, 'total'), paid: field(f, 'paid'), credited: field(f, 'credited') }); onDone(); }}>
    {i ? <p className="sm:col-span-2"><b className="font-medium">{i.number}</b>, {i.clientName}</p> : <><Lbl label="Client"><select name="clientId" required defaultValue="" className={INPUT} data-autofocus><option value="">Choose</option>{d.profiles.map(p => <option key={p.clientId} value={p.clientId}>{p.clientName}</option>)}</select></Lbl><Lbl label="Invoice number"><input name="number" required maxLength={60} className={INPUT} /></Lbl></>}
    <Lbl label="Status in Zoho" wide><select value={status} onChange={e => setStatus(e.target.value)} className={INPUT} data-autofocus={i ? true : undefined}><option value="pending">Sent, not or partly paid</option><option value="paid">Paid</option><option value="draft">Draft</option><option value="cancelled">Void</option></select></Lbl>
    <Lbl label="Invoice date"><input name="issuedOn" type="date" required max={localDay()} defaultValue={i?.issuedOn ?? ''} className={INPUT} /></Lbl><Lbl label="Due date"><input name="dueOn" type="date" defaultValue={i?.dueOn ?? ''} className={INPUT} /></Lbl>
    <Lbl label="Total with tax (₹)"><input name="total" type="number" min="0.01" step="0.01" required defaultValue={i?.total ?? ''} className={INPUT} /></Lbl><Lbl label="Paid (₹)"><input name="paid" type="number" min="0" step="0.01" defaultValue={i?.paid || ''} className={INPUT} /></Lbl><Lbl label="Credit notes (₹)"><input name="credited" type="number" min="0" step="0.01" defaultValue={i?.credited || ''} className={INPUT} /></Lbl></FormDialog>;
}
export function InvoiceDialog({ i, onCheck, onClose }: { i: Invoice; onCheck: () => void; onClose: () => void }) {
  const [word, tone] = invoiceState(i), read = ['zoho', 'demo'].includes(i.source);
  return <Dialog title={i.number} subtitle={i.clientName} onClose={onClose} footer={<button type="button" className="btn-secondary" onClick={onClose}>Close</button>}><div className="grid gap-4"><div className="flex flex-wrap items-center justify-between gap-3"><b className="tabular text-panel font-semibold">{rupees(i.total)}</b><StatusChip tone={i.trust === 'checked' ? tone : 'neutral'}>{i.trust === 'checked' ? word : 'Not checked lately'}</StatusChip></div>
    {i.waitsForZoho > 0 && <p role="note" className="text-warning">Finance found {rupees(i.waitsForZoho)} for this invoice. Zoho does not show it yet, so it still counts as owed.</p>}
    <dl className="ws-kv"><Fact label="Paid in Zoho">{rupees(i.paid)}</Fact><Fact label="Credit notes">{rupees(i.credited)}</Fact><Fact label="Still owed">{rupees(i.balance)}</Fact><Fact label="Invoice date">{i.issuedOn ? shortDate(i.issuedOn) : 'Not recorded'}</Fact><Fact label="Due">{i.dueOn ? shortDate(i.dueOn) : 'Not recorded'}</Fact><Fact label="Source">{SOURCE[i.source]}</Fact><Fact label="Checked">{i.checkedAt ? `${when(i.checkedAt)}${i.checkedBy ? `, ${i.checkedBy}` : ''}` : 'Never'}</Fact></dl>
    {read ? <p className="text-text-2">Change this invoice in Zoho, then read again.</p> : <div><button type="button" className="btn-primary btn-sm" onClick={onCheck}>Check it now</button></div>}</div></Dialog>;
}
