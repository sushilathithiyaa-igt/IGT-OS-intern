'use client';

import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import AccountDialog, { NewAccount } from '@/components/ad-budget/AccountDialog';
import RechargeDialog from '@/components/ad-budget/RechargeDialog';
import { FormDialog, INPUT, Lbl, Loading, PolicyNote, TableBox } from '@/components/hr/shared';
import { field, when } from '@/components/register/RecordParts';
import { FilterBar, SearchField, SelectField } from '@/components/ui/Field';
import PageHeader from '@/components/ui/PageHeader';
import Panel from '@/components/ui/Panel';
import StatusChip from '@/components/ui/StatusChip';
import Tabs from '@/components/ui/Tabs';
import { isOpen, lasts, money, PLATFORM, standing, STATUS, type AdAccount, type AdFunds, type Recharge } from '@/lib/adFunds';
import { plural, shortDate } from '@/lib/format';
import { send } from '@/lib/hr';
import { useApi } from '@/lib/useApi';

const SHOW: [string, string, (a: AdAccount) => boolean][] = [['open', 'All accounts', a => !a.closedAt], ['critical', 'Almost empty', a => !a.closedAt && a.estimate.level === 'critical'], ['low', 'Low', a => !a.closedAt && a.estimate.level === 'low'], ['unknown', 'Not known', a => !a.closedAt && a.estimate.level === 'unknown'], ['closed', 'Closed', a => !!a.closedAt]];
const RANK = { critical: 0, low: 1, unknown: 2, ok: 3 };
function Funds() {
  const q = useSearchParams(), { data: d, error, reload } = useApi<AdFunds>('/api/ad-funds'), [tab, setTab] = useState(q.get('tab') === 'requests' || q.get('request') ? 'requests' : 'accounts'), [show, setShow] = useState(SHOW.some(([k]) => k === q.get('show')) ? q.get('show')! : 'open'), [text, setText] = useState(''), [platform, setPlatform] = useState('all'), [every, setEvery] = useState(false);
  const [account, setAccount] = useState<string | null>(q.get('account')), [request, setRequest] = useState<string | null>(q.get('request')), [dialog, setDialog] = useState<'new' | 'limits' | null>(null);
  const all = d?.accounts ?? [], find = text.trim().toLowerCase(), rows = all.filter(a => SHOW.find(([k]) => k === show)![2](a) && (platform === 'all' || a.platform === platform) && `${a.clientName} ${a.branchName ?? ''} ${a.label}`.toLowerCase().includes(find)).sort((a, b) => RANK[a.estimate.level] - RANK[b.estimate.level] || (a.estimate.days ?? 999) - (b.estimate.days ?? 999) || a.clientName.localeCompare(b.clientName));
  const byId = new Map(all.map(a => [a.id, a])), requests = (d?.recharges ?? []).filter(r => every || isOpen(r)), open = (d?.recharges ?? []).filter(isOpen).length;
  const next = (r: Recharge) => (r.rights.decide ? 'Your approval' : r.rights.pay ? 'Record the payment' : r.rights.confirm ? 'Confirm the balance' : r.rights.submit ? 'Send it for approval' : null);
  return <div className="ws">
    <PageHeader title="Ad funds" subtitle="What is left on the clients’ advertising accounts. Every figure was written down by somebody; no ad platform is connected." actions={<>{d?.rights.settings && <button type="button" className="btn-secondary" onClick={() => setDialog('limits')}>Limits</button>}{d?.rights.manage && <button type="button" className="btn-primary" onClick={() => setDialog('new')}>New ad account</button>}</>} />
    {d && !d.settings.confirmedAt && <PolicyNote>The warnings start at {plural(d.settings.lowDays, 'day')} and {plural(d.settings.criticalDays, 'day')}. These limits are a proposal and leadership has not confirmed them.</PolicyNote>}
    <div className="mt-[18px]"><Tabs label="Ad funds" value={tab} onChange={setTab} tabs={[{ key: 'accounts', label: 'Accounts' }, { key: 'requests', label: 'Recharges', count: open || undefined }]} /></div>
    <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} tabIndex={0} className="mt-[18px] grid grid-cols-1 gap-[18px]">
      {tab === 'accounts' ? <>
        <FilterBar active={!!text || show !== 'open' || platform !== 'all'} onReset={() => { setText(''); setShow('open'); setPlatform('all'); }}><SearchField label="Client or account" value={text} onChange={setText} /><SelectField label="Show" value={show} onChange={setShow}>{SHOW.map(([k, w, t]) => <option key={k} value={k}>{w}{d ? ` (${all.filter(t).length})` : ''}</option>)}</SelectField><SelectField label="Platform" value={platform} onChange={setPlatform}><option value="all">All</option>{Object.entries(PLATFORM).map(([k, w]) => <option key={k} value={k}>{w}</option>)}</SelectField></FilterBar>
        <Panel id="ad-accounts" title="Accounts">{!d ? <Loading error={error} reload={reload} what="The ad accounts" /> : !rows.length ? <p className="text-text-2">{all.length ? 'Nothing matches these filters.' : 'No ad account is recorded for your clients yet.'}</p>
          : <TableBox label="Ad accounts"><table className="ws-table"><thead><tr><th scope="col">Client and account</th><th scope="col">Balance</th><th scope="col">Lasts</th><th scope="col">Budget this month</th><th scope="col">Status</th></tr></thead><tbody>{rows.map(a => { const [word, tone] = standing(a); return <tr key={a.id}>
            <td><button type="button" className="text-left font-medium underline-offset-2 hover:underline" onClick={() => setAccount(a.id)}>{a.clientName}, {a.label}</button><small className="block text-label text-text-2">{[PLATFORM[a.platform], a.branchName, a.billingMode === 'postpaid' && 'paid afterwards'].filter(Boolean).join(', ')}</small></td>
            <td className="tabular whitespace-nowrap">{a.check ? <>{money(a.check.amount, a.currency)}{a.billingMode === 'postpaid' && ' owed'}<small className="block text-label text-text-2">{when(a.check.seenAt)}</small></> : 'Not recorded'}</td>
            <td className="tabular min-w-[110px]">{lasts(a.estimate)}{a.estimate.days === null && a.estimate.why && <small className="block text-label text-text-2">{a.estimate.why}</small>}</td>
            <td className="tabular">{a.budget ? <>{money(a.budget.amount, a.currency)}<small className="block text-label text-text-2">{a.spent ? `${money(a.spent.amount, a.currency)} spent until ${shortDate(a.spent.until)}` : 'Spend not recorded'}</small></> : 'Not recorded'}</td>
            <td><StatusChip tone={tone}>{word}</StatusChip>{a.open && <button type="button" className="mt-1 block text-left text-label font-medium text-primary underline-offset-2 hover:underline" onClick={() => setRequest(a.open!.id)}>Recharge {a.open.number}: {STATUS[a.open.status][0].toLowerCase()}</button>}</td></tr>; })}</tbody></table></TableBox>}</Panel>
      </> : <Panel id="recharges" title="Recharges" actions={<label className="flex items-center gap-2 text-label"><input type="checkbox" checked={every} onChange={e => setEvery(e.target.checked)} />Show finished ones</label>}>{!d ? <Loading error={error} reload={reload} what="The recharges" /> : !requests.length ? <p className="text-text-2">{every ? 'Nobody has asked for a recharge yet.' : 'No recharge is open.'}</p>
        : <TableBox label="Recharges"><table className="ws-table"><thead><tr><th scope="col">Request</th><th scope="col">Amount</th><th scope="col">Asked by</th><th scope="col">Status</th></tr></thead><tbody>{requests.map(r => { const a = byId.get(r.accountId); return <tr key={r.id}><td><button type="button" className="text-left font-medium underline-offset-2 hover:underline" onClick={() => setRequest(r.id)}>Recharge {r.number}: {a?.clientName}, {a?.label}</button>{r.neededBy && isOpen(r) && <small className="block text-label text-text-2">Needed by {shortDate(r.neededBy)}</small>}</td><td className="tabular whitespace-nowrap">{money(r.amount, r.currency)}</td><td>{r.requestedBy ?? 'Somebody who left'}<small className="block text-label text-text-2">{r.submittedAt ? when(r.submittedAt) : 'Not sent yet'}</small></td><td><StatusChip tone={STATUS[r.status][1]}>{STATUS[r.status][0]}</StatusChip>{next(r) && <small className="mt-1 block text-label font-medium">Next: {next(r)}</small>}</td></tr>; })}</tbody></table></TableBox>}</Panel>}
    </div>
    {dialog === 'new' && <NewAccount onClose={() => setDialog(null)} onDone={a => { reload(); setAccount(a.id); }} />}
    {dialog === 'limits' && d && <FormDialog title="Limits" subtitle="When IGT OS warns, and who approves a recharge" submit="Confirm" onClose={() => setDialog(null)} onSend={async f => { await send('/api/ad-funds/settings', { lowDays: field(f, 'low'), criticalDays: field(f, 'critical'), staleDays: field(f, 'stale'), approvers: field(f, 'approvers') }, 'PUT'); reload(); }}>
      <Lbl label="Low: lasts at most (days)"><input name="low" type="number" min={1} max={60} required defaultValue={d.settings.lowDays} className={INPUT} data-autofocus /></Lbl><Lbl label="Almost empty: at most (days)"><input name="critical" type="number" min={0} max={30} required defaultValue={d.settings.criticalDays} className={INPUT} /></Lbl>
      <Lbl label="A balance is too old after (days)"><input name="stale" type="number" min={1} max={30} required defaultValue={d.settings.staleDays} className={INPUT} /></Lbl><Lbl label="Who approves recharges"><select name="approvers" defaultValue={d.settings.approvers} className={INPUT}><option value="leadership">Leadership</option><option value="operations">Leadership and operations</option></select></Lbl></FormDialog>}
    {account && <AccountDialog key={account} id={account} onClose={() => setAccount(null)} onChanged={reload} onRequest={id => { setAccount(null); setRequest(id); }} />}
    {request && <RechargeDialog key={request} id={request} onClose={() => setRequest(null)} onChanged={reload} />}
  </div>;
}
export default function AdFundsPage() { return <Suspense fallback={null}><Funds /></Suspense>; }
