'use client';

import { useEffect, useState } from 'react';
import { CalendarPlus } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import Panel from '@/components/ui/Panel';
import StatusChip from '@/components/ui/StatusChip';
import Tabs from '@/components/ui/Tabs';
import { FilterBar, SearchField, SelectField } from '@/components/ui/Field';
import { FormDialog, INPUT, Lbl, Loading, PolicyNote, TableBox } from '@/components/hr/shared';
import { useApp } from '@/contexts/AppContext';
import { useAuth } from '@/contexts/AuthContext';
import { api, DEPARTMENT_LABEL } from '@/lib/adminApi';
import { days, managesHr, num, PART, problem, REQUEST_TONE, REQUEST_WORD, seesTeam, send, span, type Balance, type BalanceAnswer, type LeaveRequest, type LedgerRow, type Split } from '@/lib/hr';
import { plural, shortDate } from '@/lib/format';
import { addDays, localDay } from '@/lib/taskDates';
import { getJson, useApi } from '@/lib/useApi';

const UNDECIDED_TYPES = [{ code: 'general', name: 'Leave' }, { code: 'sick', name: 'Sick leave' }]; // only until the company's own leave types are approved
const ENTRY: Record<string, string> = { opening: 'Opening balance', accrual: 'Credited', expiry: 'Lapsed', leave: 'Leave taken', restored: 'Given back', adjustment: 'Adjustment' };
const typeName = (list: { code: string; name: string }[], code: string) => list.find(t => t.code === code)?.name ?? UNDECIDED_TYPES.find(t => t.code === code)?.name ?? code.charAt(0).toUpperCase() + code.slice(1);
const splitWords = (r: LeaveRequest) => (r.paid_days == null ? 'Paid or unpaid not decided' : `${num(r.paid_days)} paid, ${num(r.unpaid_days)} unpaid`);
const Status = ({ r }: { r: LeaveRequest }) => <StatusChip tone={REQUEST_TONE[r.status]}>{REQUEST_WORD[r.status] ?? r.status}</StatusChip>;

/** The proposed use of a request, worked out by the server while the person is still choosing dates. */
function SplitBox({ s }: { s: Split }) {
  if (s.clash) return <PolicyNote>You already have {s.clash.status === 'approved' ? 'approved' : 'requested'} leave on {span(s.clash.from, s.clash.to)}.</PolicyNote>;
  if (!s.decided) return <PolicyNote>{s.why} You can still send the request.</PolicyNote>;
  return (
    <div className="rounded-[var(--radius-control)] bg-hover px-4 py-3">
      <dl className="ws-kv">
        <div><dt className="text-text-2">Paid leave you can use</dt><dd className="tabular font-medium">{s.available == null ? 'None for this type' : days(s.available)}</dd></div>
        <div><dt className="text-text-2">Leave needed</dt><dd className="tabular font-medium">{days(s.days)}</dd></div>
        <div><dt className="text-text-2">Paid</dt><dd className="tabular font-medium">{days(s.paidDays)}</dd></div>
        <div><dt className="text-text-2">Unpaid</dt><dd className={`tabular font-medium ${s.unpaidDays ? 'text-warning' : ''}`}>{days(s.unpaidDays)}</dd></div>
      </dl>
      {s.message ? <p className="mt-2 font-medium text-warning">{s.message}</p> : !!s.unpaidDays && <p className="mt-2 text-label text-text-2">{s.why ?? 'Paid leave covers only part of this request.'} The rest may be treated as unpaid leave, subject to approval.</p>}
      <p className="mt-2 text-label text-text-2">Nothing is deducted until the request is approved.</p>
    </div>
  );
}

function RequestDialog({ types, onClose, onDone }: { types: { code: string; name: string }[]; onClose: () => void; onDone: (s: Split) => void }) {
  const [f, setF] = useState({ type: types[0].code, from: '', to: '', part: 'full' });
  const [got, setGot] = useState<{ key: string; split?: Split; error?: string } | null>(null);
  const to = f.part === 'full' ? f.to || f.from : f.from, ready = !!f.from && to >= f.from;
  const key = ready ? new URLSearchParams({ type: f.type, fromDate: f.from, toDate: to, dayPart: f.part }).toString() : '';
  useEffect(() => {
    if (!key) return; let live = true;
    const t = setTimeout(() => api<Split>(`/api/leave-requests/preview?${key}`).then(split => live && setGot({ key, split }), e => live && setGot({ key, error: problem(e) })), 250);
    return () => { live = false; clearTimeout(t); };
  }, [key]);
  const now = got?.key === key ? got : null, set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF(p => ({ ...p, [k]: e.target.value }));
  return (
    <FormDialog title="Request leave" submit="Send request" disabled={!ready || !!now?.error || !!now?.split?.clash} onClose={onClose}
      onSend={async d => { const r = await send<{ data: { split: Split } }>('/api/leave-requests', { type: f.type, fromDate: f.from, toDate: to, dayPart: f.part, reason: d.get('reason') }); onDone(r.data.split); }}>
      <Lbl label="Leave type"><select className={INPUT} value={f.type} onChange={set('type')}>{types.map(t => <option key={t.code} value={t.code}>{t.name}</option>)}</select></Lbl>
      <Lbl label="Length"><select className={INPUT} value={f.part} onChange={set('part')}>{Object.entries(PART).map(([k, v]) => <option key={k} value={k}>{k === 'full' ? 'Full days' : `Half day, ${v.toLowerCase()}`}</option>)}</select></Lbl>
      <Lbl label={f.part === 'full' ? 'First day' : 'Date'}><input type="date" required className={INPUT} value={f.from} onChange={set('from')} /></Lbl>
      {f.part === 'full' && <Lbl label="Last day"><input type="date" required min={f.from} className={INPUT} value={to} onChange={set('to')} /></Lbl>}
      <Lbl label="Reason" wide><textarea name="reason" required maxLength={2000} rows={2} className={INPUT} /></Lbl>
      <div className="sm:col-span-2" aria-live="polite">{!ready ? <p className="text-text-2">Choose the dates to see what is paid and what is unpaid.</p> : !now ? <p className="text-text-2">Checking your balance…</p> : now.error ? <p className="text-error">{now.error}</p> : <SplitBox s={now.split!} />}</div>
    </FormDialog>
  );
}

function CancelDialog({ r, own, onClose, onDone }: { r: LeaveRequest; own: boolean; onClose: () => void; onDone: () => void }) {
  return (
    <FormDialog size="sm" danger title={r.status === 'pending' ? 'Withdraw this request?' : 'Cancel this leave?'} subtitle={`${own ? '' : `${r.user_name}, `}${span(r.from_date, r.to_date, r.day_part)}`} submit={r.status === 'pending' ? 'Withdraw request' : 'Cancel leave'} onClose={onClose}
      onSend={async d => { await send(`/api/leave-requests/${r.id}/cancel`, { reason: d.get('reason') }); onDone(); }}>
      <p className="sm:col-span-2">{r.status === 'approved' && r.paid_days ? `${days(r.paid_days)} of paid leave will go back to ${own ? 'your' : 'the'} balance.` : 'No balance is affected.'}</p>
      {(r.status === 'approved' || !own) && <Lbl label="Reason" wide><input name="reason" required maxLength={500} className={INPUT} data-autofocus /></Lbl>}
    </FormDialog>
  );
}

function BalanceCard({ b }: { b: Balance }) {
  if (!b.paid) return <div className="kpi-card p-4"><h3 className="font-semibold">{b.name}</h3><p className="ws-fig mt-2"><b>{num(b.unpaidUsed)}</b>unpaid days taken this leave year</p></div>;
  const line = [['Brought forward', b.opening], ['Credited', b.accrued], ['Adjusted', b.adjusted], ['Lapsed', -b.expired], ['Used', -b.used]] as const;
  return (
    <div className="kpi-card p-4" data-balance={b.code}>
      <h3 className="font-semibold">{b.name}</h3>
      <p className="ws-fig mt-2"><b>{num(b.available)}</b>{b.available === 1 ? 'day' : 'days'} you can use</p>
      {b.available < 0.5 && <p className="mt-1 text-label font-medium text-warning">{b.opening + b.accrued + b.adjusted > 0 || b.used > 0 || b.adjusted < 0 ? 'Paid leave exhausted' : 'Nothing credited yet'}</p>}
      <dl className="ws-kv mt-3 text-label">
        {line.filter(([l, n]) => n || l === 'Credited' || l === 'Used').map(([l, n]) => <div key={l}><dt className="text-text-2">{l}</dt><dd className="tabular font-medium">{num(n)}</dd></div>)}
        <div><dt className="font-medium">Remaining</dt><dd className="tabular font-semibold">{num(b.remaining)}</dd></div>
        <div><dt className="text-text-2">Waiting for approval</dt><dd className="tabular font-medium">{num(b.pending)}</dd></div>
        {b.unpaidUsed > 0 && <div><dt className="text-text-2">Taken as unpaid</dt><dd className="tabular font-medium">{num(b.unpaidUsed)}</dd></div>}
      </dl>
      <p className="mt-3 text-meta text-text-2">{num(b.yearlyDays)} days a year, credited {b.accrual === 'monthly' ? 'monthly' : 'once a year'}. {b.carryMax ? `Up to ${num(b.carryMax)} carry forward${b.carryMonths ? ` and must be used within ${plural(b.carryMonths, 'month')}` : ''}.` : 'Unused days lapse at the end of the leave year.'}</p>
    </div>
  );
}

function LedgerTable({ rows, types }: { rows: LedgerRow[]; types: { code: string; name: string }[] }) {
  if (!rows.length) return <p className="text-text-2">No entries yet.</p>;
  return (
    <TableBox label="Leave ledger"><table className="ws-table min-w-[720px]"><thead><tr><th>Date</th><th>Leave</th><th>Entry</th><th className="!text-right">Days</th><th className="!text-right">Balance</th><th>Reason</th><th>By</th></tr></thead>
      <tbody>{rows.map(l => <tr key={l.id}><td className="n">{shortDate(l.date)}</td><td>{typeName(types, l.type)}</td><td className="n">{ENTRY[l.entry]}</td><td className="n text-right tabular">{l.days > 0 ? '+' : ''}{num(l.days)}{l.unpaidDays ? <small className="block text-text-2">{num(l.unpaidDays)} unpaid</small> : null}</td><td className="n text-right tabular">{num(l.balance)}</td><td>{l.reason.replace(/\d{4}-\d{2}-\d{2}/g, shortDate)}</td><td>{l.actorName}</td></tr>)}</tbody></table></TableBox>
  );
}

function MyLeave({ stamp, bump }: { stamp: number; bump: () => void }) {
  const { showNotice } = useApp();
  const bal = useApi<BalanceAnswer>(`/api/leave-requests/balance?v=${stamp}`), list = useApi<LeaveRequest[]>(`/api/leave-requests/me?v=${stamp}`), ledger = useApi<LedgerRow[]>(`/api/leave-requests/ledger?v=${stamp}`);
  const [cancel, setCancel] = useState<LeaveRequest | null>(null), today = localDay(), b = bal.data;
  return (
    <div className="grid gap-[18px]">
      {!b ? <Loading error={bal.error} reload={bal.reload} what="Your balance" /> : <>
        {!b.ready && <PolicyNote>Leave balances are not shown yet. The company still has to decide: {b.missing.join(', ')}. You can request leave now; paid or unpaid will be worked out after that decision.</PolicyNote>}
        {b.ready && b.joiningDateMissing && <PolicyNote>Your joining date is not on record, so no leave has been credited. Ask HR to add it.</PolicyNote>}
        {b.ready && <section aria-label="My balances"><p className="mb-3 text-text-2">Leave year {shortDate(b.year!.start)} to {shortDate(addDays(b.year!.next, -1))}</p><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{b.balances.map(x => <BalanceCard key={x.code} b={x} />)}</div></section>}
      </>}
      <Panel id="my-requests" title="My requests">
        {!list.data ? <Loading error={list.error} reload={list.reload} what="Your requests" /> : !list.data.length ? <p className="text-text-2">You have not requested any leave.</p> : (
          <ul>{list.data.map(r => <li key={r.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border py-3 last:border-0">
            <span className="min-w-0 flex-1 basis-64 [overflow-wrap:anywhere]"><b className="font-semibold">{span(r.from_date, r.to_date, r.day_part)}</b><small className="block text-label text-text-2">{typeName(b?.types ?? [], r.type)} · {splitWords(r)} · {r.reason}</small>
              {(r.decision_note || r.cancel_reason) && <small className="block text-label text-text-2">{r.cancel_reason ? `Cancelled: ${r.cancel_reason}` : `${r.decided_by_name ?? 'Reviewer'}: ${r.decision_note}`}</small>}</span>
            <Status r={r} />
            {(r.status === 'pending' || (r.status === 'approved' && r.from_date > today)) && <button type="button" className="btn-secondary btn-sm" onClick={() => setCancel(r)}>{r.status === 'pending' ? 'Withdraw' : 'Cancel'}<span className="sr-only"> leave on {span(r.from_date, r.to_date)}</span></button>}
          </li>)}</ul>)}
      </Panel>
      <Panel id="ledger" title="Leave ledger" subtitle="Every change to your balance, with its reason.">{!ledger.data ? <Loading error={ledger.error} what="The ledger" /> : <LedgerTable rows={ledger.data} types={b?.types ?? []} />}</Panel>
      {cancel && <CancelDialog r={cancel} own onClose={() => setCancel(null)} onDone={() => { bump(); showNotice(cancel.status === 'pending' ? 'Request withdrawn.' : 'Leave cancelled. The paid days are back in your balance.'); }} />}
    </div>
  );
}

function DecideDialog({ r, status, types, onClose, onDone }: { r: LeaveRequest; status: 'approved' | 'rejected'; types: { code: string; name: string }[]; onClose: () => void; onDone: () => void }) {
  const yes = status === 'approved';
  return (
    <FormDialog size="sm" danger={!yes} title={yes ? 'Approve this leave?' : 'Reject this leave?'} subtitle={`${r.user_name}, ${span(r.from_date, r.to_date, r.day_part)}`} submit={yes ? 'Approve leave' : 'Reject leave'} onClose={onClose}
      onSend={async d => { try { await send(`/api/leave-requests/${r.id}`, { status, note: d.get('note'), ...(yes ? { expected: { paidDays: r.paid_days, unpaidDays: r.unpaid_days } } : {}) }, 'PATCH'); } finally { onDone(); } }}>
      <dl className="ws-kv sm:col-span-2"><div><dt className="text-text-2">Leave</dt><dd className="font-medium">{typeName(types, r.type)}</dd></div>{r.paid_days == null ? <div><dt className="text-text-2">Paid or unpaid</dt><dd className="font-medium">Not decided</dd></div> : <><div><dt className="text-text-2">Paid</dt><dd className="tabular font-medium">{days(r.paid_days)}</dd></div><div><dt className="text-text-2">Unpaid</dt><dd className="tabular font-medium">{days(r.unpaid_days)}</dd></div></>}<div><dt className="text-text-2">Reason</dt><dd className="text-right">{r.reason}</dd></div></dl>
      <Lbl label={yes ? 'Note for the employee (optional)' : 'Why is it rejected?'} wide><input name="note" required={!yes} maxLength={1000} className={INPUT} data-autofocus /></Lbl>
    </FormDialog>
  );
}

interface Absence { id: number; userId: string; name: string; department: string | null; from: string; to: string; dayPart: string }
function TeamLeave({ stamp, bump, types }: { stamp: number; bump: () => void; types: { code: string; name: string }[] }) {
  const { user } = useAuth(), { showNotice } = useApp(), today = localDay();
  const list = useApi<{ canDecide: boolean; requests: LeaveRequest[] }>(`/api/leave-requests?v=${stamp}`), away = useApi<Absence[]>(`/api/leave-requests/absences?from=${today}&to=${addDays(today, 30)}&v=${stamp}`);
  const [q, setQ] = useState(''), [show, setShow] = useState('pending'), [dept, setDept] = useState('all');
  const [act, setAct] = useState<{ r: LeaveRequest; do: 'approved' | 'rejected' | 'cancel' } | null>(null);
  const rows = (list.data?.requests ?? []).filter(r => (show === 'all' || r.status === show) && (dept === 'all' || r.department === dept) && r.user_name.toLowerCase().includes(q.trim().toLowerCase()));
  const settle = async (r: LeaveRequest) => { try { const s = await send<Split>(`/api/leave-requests/${r.id}/settle`); showNotice(`Worked out: ${days(s.paidDays)} paid, ${days(s.unpaidDays)} unpaid.`); bump(); } catch (e) { showNotice(problem(e)); } };
  return (
    <div className="grid gap-[18px]">
      {list.data?.canDecide === false ? <PolicyNote>HR and operations decide leave requests. Department heads can decide only once leadership approves that rule.</PolicyNote> : <>
        <FilterBar active={!!q || show !== 'pending' || dept !== 'all'} onReset={() => { setQ(''); setShow('pending'); setDept('all'); }}>
          <SearchField label="Employee" value={q} onChange={setQ} placeholder="Name" />
          <SelectField label="Department" value={dept} onChange={setDept}><option value="all">All</option>{Object.entries(DEPARTMENT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</SelectField>
          <SelectField label="Status" value={show} onChange={setShow}>{['pending', 'approved', 'rejected', 'cancelled'].map(s => <option key={s} value={s}>{REQUEST_WORD[s]}</option>)}<option value="all">All</option></SelectField>
        </FilterBar>
        <Panel id="team-requests" title="Leave requests" actions={list.data && plural(rows.length, 'request')}>
          {!list.data ? <Loading error={list.error} reload={list.reload} what="Leave requests" /> : !rows.length ? <p className="text-text-2">{show === 'pending' ? 'No request is waiting.' : 'No request matches these filters.'}</p> : (
            <ul>{rows.map(r => <li key={r.id} data-request={r.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border py-3 last:border-0">
              <span className="min-w-0 flex-1 basis-72 [overflow-wrap:anywhere]"><b className="font-semibold">{r.user_name}</b> <span>{span(r.from_date, r.to_date, r.day_part)}</span>
                <small className="block text-label text-text-2">{typeName(types, r.type)} · <span className={r.unpaid_days ? 'font-medium text-warning' : ''}>{splitWords(r)}</span> · {r.reason}</small>
                {r.status !== 'pending' && <small className="block text-label text-text-2">{r.cancel_reason ? `Cancelled: ${r.cancel_reason}` : [r.decided_by_name, r.decision_note].filter(Boolean).join(': ')}</small>}</span>
              <Status r={r} />
              {r.canDecide && r.status === 'pending' && <span className="flex gap-2"><button type="button" className="btn-primary btn-sm" onClick={() => setAct({ r, do: 'approved' })}>Approve<span className="sr-only"> {r.user_name}</span></button><button type="button" className="btn-secondary btn-sm" onClick={() => setAct({ r, do: 'rejected' })}>Reject<span className="sr-only"> {r.user_name}</span></button></span>}
              {r.canDecide && r.status === 'approved' && <span className="flex gap-2">{r.paid_days == null && managesHr(user) && <button type="button" className="btn-secondary btn-sm" onClick={() => settle(r)}>Work out paid days<span className="sr-only"> for {r.user_name}</span></button>}<button type="button" className="btn-secondary btn-sm" onClick={() => setAct({ r, do: 'cancel' })}>Cancel leave<span className="sr-only"> of {r.user_name}</span></button></span>}
            </li>)}</ul>)}
        </Panel>
      </>}
      <Panel id="away" title="Away in the next 30 days">{!away.data ? <Loading error={away.error} what="Absences" /> : !away.data.length ? <p className="text-text-2">No approved leave in the next 30 days.</p> : <ul>{away.data.map(a => <li key={a.id} className="flex flex-wrap justify-between gap-x-4 border-b border-border py-2.5 last:border-0"><span><b className="font-medium">{a.name}</b> <span className="text-text-2">{DEPARTMENT_LABEL[a.department ?? ''] ?? ''}</span></span><span className="tabular">{span(a.from, a.to, a.dayPart)}</span></li>)}</ul>}</Panel>
      {act && (act.do === 'cancel' ? <CancelDialog r={act.r} own={false} onClose={() => setAct(null)} onDone={() => { bump(); showNotice('Leave cancelled.'); }} />
        : <DecideDialog r={act.r} status={act.do} types={types} onClose={() => setAct(null)} onDone={bump} />)}
    </div>
  );
}

function Balances({ stamp, bump, types }: { stamp: number; bump: () => void; types: { code: string; name: string; paid: boolean }[] }) {
  const { data, error, reload } = useApi<{ ready: boolean; missing: string[]; people: { id: string; name: string; department: string | null; joined: string | null; balances: Balance[] }[] }>(`/api/leave-requests/balances?v=${stamp}`);
  const { user } = useAuth(), { showNotice } = useApp();
  const [q, setQ] = useState(''), [edit, setEdit] = useState<{ id: string; name: string } | null>(null), [open, setOpen] = useState<{ id: string; name: string; rows: LedgerRow[] } | null>(null);
  const paid = types.filter(t => t.paid);
  const history = async (p: { id: string; name: string }) => { try { setOpen({ ...p, rows: await getJson<LedgerRow[]>(`/api/leave-requests/ledger?userId=${p.id}`) }); } catch (e) { showNotice((e as Error).message); } };
  if (!data) return <Loading error={error} reload={reload} what="Balances" />;
  if (!data.ready) return <PolicyNote>Balances start once leadership has approved: {data.missing.join(', ')}. Propose these rules in HR, Policy.</PolicyNote>;
  const rows = data.people.filter(p => p.name.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className="grid gap-[18px]">
      <FilterBar active={!!q} onReset={() => setQ('')}><SearchField label="Employee" value={q} onChange={setQ} placeholder="Name" /></FilterBar>
      <Panel id="balances" title="Leave balances" subtitle="Days each person can use now, after leave that is waiting for approval." bodyClassName="px-4 pb-4 pt-3 md:px-[22px]">
        <TableBox label="Leave balances"><table className="ws-table min-w-[640px]"><thead><tr><th>Employee</th>{paid.map(t => <th key={t.code} className="!text-right">{t.name}</th>)}<th className="!text-right">Unpaid taken</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{rows.map(p => <tr key={p.id}><td><b className="font-medium">{p.name}</b><small className="block text-text-2">{p.joined ? DEPARTMENT_LABEL[p.department ?? ''] ?? '' : 'Joining date missing, nothing credited'}</small></td>
            {paid.map(t => { const b = p.balances.find(x => x.code === t.code); return <td key={t.code} className="n text-right tabular">{b ? <><b className="font-semibold">{num(b.available)}</b><small className="block text-text-2">{b.pending ? `${num(b.pending)} waiting` : b.available < 0.5 && p.joined ? (b.accrued || b.opening ? 'exhausted' : 'not credited') : `${num(b.used)} used`}</small></> : '—'}</td>; })}
            <td className="n text-right tabular">{num(p.balances.reduce((n, b) => n + b.unpaidUsed, 0))}</td>
            <td className="n text-right"><button type="button" className="btn-ghost btn-sm" onClick={() => history(p)}>Ledger<span className="sr-only"> of {p.name}</span></button>{p.id !== user?.id && <button type="button" className="btn-secondary btn-sm" onClick={() => setEdit(p)}>Adjust<span className="sr-only"> {p.name}</span></button>}</td></tr>)}</tbody></table></TableBox>
      </Panel>
      {open && <Panel id="person-ledger" title={`Ledger of ${open.name}`} actions={<button type="button" className="btn-ghost btn-sm" onClick={() => setOpen(null)}>Close</button>}><LedgerTable rows={open.rows} types={types} /></Panel>}
      {edit && <FormDialog title="Change a leave balance" subtitle={edit.name} submit="Add to ledger" onClose={() => setEdit(null)} onSend={async d => { await send('/api/leave-requests/ledger', { userId: edit.id, type: d.get('type'), entry: d.get('entry'), days: Number(d.get('days')), reason: d.get('reason') }); bump(); setOpen(null); showNotice('The change is in the leave ledger.'); }}>
        <Lbl label="Kind of change" hint="An opening balance can be entered once for each leave type."><select name="entry" className={INPUT}><option value="adjustment">Adjustment</option><option value="opening">Opening balance</option></select></Lbl>
        <Lbl label="Leave type"><select name="type" className={INPUT}>{paid.map(t => <option key={t.code} value={t.code}>{t.name}</option>)}</select></Lbl>
        <Lbl label="Days" hint="Use a minus sign to take days away."><input name="days" type="number" step="0.5" required className={INPUT} /></Lbl>
        <Lbl label="Reason" wide hint="The employee sees this. Entries are never edited or removed."><input name="reason" required maxLength={500} className={INPUT} /></Lbl>
      </FormDialog>}
    </div>
  );
}

/** Leave for everybody: own balances and requests; the requests a person may decide; HR's balances. */
export default function LeaveScreen({ start = 'mine' }: { start?: 'mine' | 'team' }) {
  const { user } = useAuth(), { showNotice } = useApp();
  const team = seesTeam(user), hr = managesHr(user);
  const [tab, setTab] = useState<string>(start), [stamp, setStamp] = useState(0), [ask, setAsk] = useState(false);
  const own = useApi<BalanceAnswer>('/api/leave-requests/balance'), bump = () => setStamp(n => n + 1);
  const types = own.data?.types ?? [], tabs = [{ key: 'mine', label: 'My leave' }, ...(team ? [{ key: 'team', label: 'Team requests' }] : []), ...(hr ? [{ key: 'balances', label: 'Balances' }] : [])];
  const now = tabs.some(t => t.key === tab) ? tab : 'mine';
  const sent = (s: Split) => { bump(); showNotice(s.decided ? `Request sent: ${days(s.paidDays)} paid, ${days(s.unpaidDays)} unpaid. Nothing is deducted until it is approved.` : 'Request sent. Paid or unpaid will be decided later.'); };
  return (
    <div className="ws">
      <PageHeader title="Leave" subtitle="Balances, requests and every change to them." actions={<button type="button" className="btn-primary" onClick={() => setAsk(true)} disabled={!own.data}><CalendarPlus aria-hidden className="h-4 w-4" />Request leave</button>} />
      {tabs.length > 1 && <div className="mb-[18px]"><Tabs label="Leave" tabs={tabs} value={now} onChange={setTab} /></div>}
      <div role={tabs.length > 1 ? 'tabpanel' : undefined} id={`panel-${now}`} aria-labelledby={tabs.length > 1 ? `tab-${now}` : undefined}>
        {now === 'mine' ? <MyLeave stamp={stamp} bump={bump} /> : now === 'team' ? <TeamLeave stamp={stamp} bump={bump} types={types} /> : <Balances stamp={stamp} bump={bump} types={types} />}
      </div>
      {ask && <RequestDialog types={types.length ? types : UNDECIDED_TYPES} onClose={() => setAsk(false)} onDone={sent} />}
    </div>
  );
}
