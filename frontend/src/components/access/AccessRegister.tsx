'use client';

import { useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import PersonField, { personFrom } from '@/components/access/PersonField';
import { Fact, FormDialog, INPUT, Lbl, Loading, TableBox } from '@/components/hr/shared';
import Dialog from '@/components/ui/Dialog';
import { FilterBar, SearchField, SelectField } from '@/components/ui/Field';
import StatusChip from '@/components/ui/StatusChip';
import { useApp } from '@/contexts/AppContext';
import { useAuth } from '@/contexts/AuthContext';
import { selectableClients } from '@/lib/clientEngagement';
import { plural, shortDate } from '@/lib/format';
import { send } from '@/lib/hr';
import { ACCOUNT_STATUS, LEVEL, PARTY, PLATFORM, riskTone, type Account, type Role } from '@/lib/ownership';
import { useApi } from '@/lib/useApi';

const text = (f: FormData, k: string) => String(f.get(k) ?? '').trim() || null;
const NO_SECRETS = 'Never write a password, key or code.';
const roleText = (r: Role | null) => (r ? `${r.name ?? PARTY[r.party ?? ''] ?? 'Recorded'}${r.name && r.party ? `, ${PARTY[r.party].toLowerCase()}` : ''}${r.gone ? ' (has left)' : r.leaving ? ' (leaving)' : ''}` : null);

export function AccountForm({ account: a, clientId, onClose, onSaved }: { account?: Account; clientId?: string; onClose: () => void; onSaved: () => void }) {
  const { state } = useApp(), { user } = useAuth(), [client, setClient] = useState(a?.clientId ?? clientId ?? ''), branches = useApi<{ id: string; name: string; is_active: boolean }[]>(client ? `/api/clients/${client}/branches` : null).data ?? [];
  const clients = selectableClients(state.clients, user), known = clients.some(c => c.id === a?.clientId);
  const party = (name: string, value?: string | null) => <Lbl label={name === 'owner' ? 'Owned by' : 'Paid by'}><select name={`${name}Party`} defaultValue={value ?? ''} className={INPUT}><option value="">Not recorded</option>{Object.entries(PARTY).map(([k, w]) => <option key={k} value={k}>{w}</option>)}</select></Lbl>;
  return (
    <FormDialog title={a ? 'Edit account' : 'Add account'} subtitle={a?.label ?? NO_SECRETS} size="lg" submit={a ? 'Save account' : 'Add account'} onClose={onClose} onSend={async f => {
      const body = { clientId: client || null, branchId: text(f, 'branchId'), platform: f.get('platform'), label: text(f, 'label'), identifier: text(f, 'identifier'), status: f.get('status') ?? undefined, nextReviewOn: text(f, 'nextReviewOn'), vaultReference: text(f, 'vault'), note: text(f, 'note'),
        owner: { ...personFrom(f, 'owner'), party: text(f, 'ownerParty') }, billing: { ...personFrom(f, 'billing'), party: text(f, 'billingParty') }, secondary: personFrom(f, 'secondary'), version: a?.version };
      await send(`/api/access-register${a ? `/${a.id}` : ''}`, body, a ? 'PATCH' : 'POST'); onSaved(); }}>
      <Lbl label="Platform"><select name="platform" defaultValue={a?.platform ?? 'google_ads'} className={INPUT} data-autofocus>{Object.entries(PLATFORM).map(([k, w]) => <option key={k} value={k}>{w}</option>)}</select></Lbl>
      <Lbl label="Name of the account"><input name="label" required maxLength={120} defaultValue={a?.label ?? ''} className={INPUT} /></Lbl>
      <Lbl label="Client"><select value={client} disabled={!!clientId && !a} onChange={e => setClient(e.target.value)} className={INPUT}><option value="">Our own company</option>{a?.clientId && !known && <option value={a.clientId}>{a.clientName}</option>}{clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Lbl>
      {branches.length > 0 && <Lbl label="Branch"><select key={client} name="branchId" defaultValue={a?.branchId ?? ''} className={INPUT}><option value="">All branches</option>{branches.filter(b => b.is_active || b.id === a?.branchId).map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Lbl>}
      <Lbl label="Account number or address" hint="The public ID, domain or link. Not a password."><input name="identifier" maxLength={200} defaultValue={a?.identifier ?? ''} className={INPUT} /></Lbl>
      {party('owner', a?.owner?.party)}<PersonField name="owner" label="Account owner" outside id={a?.owner?.userId} current={a?.owner?.name} />
      {party('billing', a?.billing?.party)}<PersonField name="billing" label="Billing administrator" outside id={a?.billing?.userId} current={a?.billing?.name} />
      <PersonField name="secondary" label="Second administrator" hint="Can get in if the first one cannot" outside id={a?.secondary?.userId} current={a?.secondary?.name} />
      <Lbl label="Next check on"><input name="nextReviewOn" type="date" defaultValue={a?.nextReviewOn ?? ''} className={INPUT} /></Lbl>
      {a && <Lbl label="Status"><select name="status" defaultValue={a.status} className={INPUT}>{Object.entries(ACCOUNT_STATUS).map(([k, [w]]) => <option key={k} value={k}>{w}</option>)}</select></Lbl>}
      <Lbl label="Password manager entry" hint="Only the name of the entry, never what is in it."><input name="vault" maxLength={200} defaultValue={a?.vaultReference ?? ''} className={INPUT} /></Lbl>
      <Lbl label="Note" wide hint={NO_SECRETS}><textarea name="note" rows={2} maxLength={1000} defaultValue={a?.note ?? ''} className={INPUT} /></Lbl>
    </FormDialog>
  );
}
/** Says how a removal was checked. IGT OS records it; the access itself is removed in the outside account. */
export function RemoveAccess({ accountId, grantId, person, label, onClose, onSaved }: { accountId: string; grantId: string; person: string; label: string; onClose: () => void; onSaved: () => void }) {
  return <FormDialog title="Record removed access" subtitle={`${person}, ${label}`} submit="Record removal" onClose={onClose} onSend={async f => { await send(`/api/access-register/${accountId}/grants/${grantId}/remove`, { evidence: text(f, 'evidence') }); onSaved(); }}>
    <p className="sm:col-span-2">First remove the person in the account itself. IGT OS does not change it for you.</p><Lbl label="How you checked it is gone" wide hint={NO_SECRETS}><textarea name="evidence" required rows={2} maxLength={500} className={INPUT} data-autofocus /></Lbl></FormDialog>;
}
const ROLE_LABEL: Record<string, string> = { owner: 'Account owner', billing: 'Billing administrator', secondary: 'Second administrator' };
export function TransferRole({ accountId, role, label, exclude, onClose, onSaved }: { accountId: string; role: string; label: string; exclude?: string; onClose: () => void; onSaved: () => void }) {
  return <FormDialog title={`New ${ROLE_LABEL[role].toLowerCase()}`} subtitle={label} submit="Record transfer" onClose={onClose} onSend={async f => { await send(`/api/access-register/${accountId}/transfer`, { role, to: personFrom(f, 'to'), evidence: text(f, 'evidence') }); onSaved(); }}>
    <PersonField name="to" label={ROLE_LABEL[role]} outside required exclude={[exclude]} autoFocus /><Lbl label="How you checked the transfer" wide hint={NO_SECRETS}><textarea name="evidence" required rows={2} maxLength={500} className={INPUT} /></Lbl></FormDialog>;
}

function AccountDialog({ account: a, onClose, onChanged }: { account: Account; onClose: () => void; onChanged: () => void }) {
  const [sub, setSub] = useState<'edit' | 'verify' | 'grant' | { remove: Account['grants'][number] } | null>(null), closed = a.status === 'closed', none = <span className="font-normal text-text-2">Not recorded</span>;
  if (sub === 'edit') return <AccountForm account={a} onClose={() => setSub(null)} onSaved={onChanged} />;
  if (sub === 'verify') return <FormDialog title="Record a check" subtitle={a.label} submit="Record check" onClose={() => setSub(null)} onSend={async f => { await send(`/api/access-register/${a.id}/verify`, { evidence: text(f, 'evidence'), nextReviewOn: text(f, 'next'), version: a.version }); onChanged(); }}>
    <Lbl label="What you compared" wide hint={NO_SECRETS}><textarea name="evidence" required rows={2} maxLength={500} className={INPUT} data-autofocus /></Lbl><Lbl label="Next check on"><input name="next" type="date" required className={INPUT} /></Lbl></FormDialog>;
  if (sub === 'grant') return <FormDialog title="Add or change access" subtitle={a.label} submit="Save access" onClose={() => setSub(null)} onSend={async f => { await send(`/api/access-register/${a.id}/grants`, { ...personFrom(f, 'person'), level: f.get('level') }); onChanged(); }}>
    <PersonField name="person" label="Person" outside required autoFocus /><Lbl label="Access"><select name="level" defaultValue="viewer" className={INPUT}>{Object.entries(LEVEL).map(([k, w]) => <option key={k} value={k}>{w}</option>)}</select></Lbl></FormDialog>;
  if (sub) return <RemoveAccess accountId={a.id} grantId={sub.remove.id} person={sub.remove.name} label={a.label} onClose={() => setSub(null)} onSaved={onChanged} />;
  return (
    <Dialog title={a.label} subtitle={`${PLATFORM[a.platform]}, ${a.clientName ?? 'our own company'}${a.branchName ? `, ${a.branchName}` : ''}`} onClose={onClose} footer={<><button type="button" className="btn-secondary" onClick={() => setSub('edit')}>Edit</button>{!closed && <button type="button" className="btn-primary" onClick={() => setSub('verify')}>Record a check</button>}</>}>
      {a.risks.length > 0 && <ul aria-label="Risks" className="mb-4 grid gap-1">{a.risks.map(r => <li key={r.key}><StatusChip tone={r.level === 'high' ? 'danger' : 'warning'}>{r.text}</StatusChip></li>)}</ul>}
      <dl className="ws-kv"><Fact label="Status">{ACCOUNT_STATUS[a.status][0]}</Fact><Fact label="Account number or address"><span className="[overflow-wrap:anywhere]">{a.identifier ?? none}</span></Fact><Fact label="Account owner">{roleText(a.owner) ?? none}</Fact><Fact label="Billing administrator">{roleText(a.billing) ?? none}</Fact><Fact label="Second administrator">{roleText(a.secondary) ?? none}</Fact>
        <Fact label="Last check">{a.lastVerifiedOn ? `${shortDate(a.lastVerifiedOn)}${a.verifiedBy ? `, ${a.verifiedBy}` : ''}` : <span className="font-normal text-text-2">Never</span>}</Fact><Fact label="Next check">{a.nextReviewOn ? shortDate(a.nextReviewOn) : none}</Fact><Fact label="Password manager entry"><span className="[overflow-wrap:anywhere]">{a.vaultReference ?? none}</span></Fact></dl>
      {a.evidence && <p className="mt-3 text-text-2 [overflow-wrap:anywhere]">Checked: {a.evidence}</p>}{a.note && <p className="mt-3 [overflow-wrap:anywhere]">{a.note}</p>}
      <div className="mt-5 flex items-center justify-between gap-3"><h3 className="font-semibold">Who can open it</h3>{!closed && <button type="button" className="btn-secondary btn-sm" onClick={() => setSub('grant')}>Add person</button>}</div>
      {!a.grants.length ? <p className="mt-1 text-text-2">Nobody is recorded.</p> : <ul>{a.grants.map(g => <li key={g.id} className="flex items-center justify-between gap-3 border-b border-border py-2 last:border-0"><span className="min-w-0"><b className="font-medium">{g.name}</b><small className="block text-label text-text-2">{LEVEL[g.level]}{g.userId ? '' : ', outside IGT OS'}{g.gone ? <span className="text-error"> · has left</span> : g.leaving ? <span className="text-warning"> · leaving</span> : ''}</small></span><button type="button" className="btn-ghost btn-sm" aria-label={`Record removal: ${g.name}`} onClick={() => setSub({ remove: g })}>Remove</button></li>)}</ul>}
    </Dialog>
  );
}

/** The whole register, or one client's accounts. */
export default function AccessRegister({ clientId, initialRisk = 'all' }: { clientId?: string; initialRisk?: string }) {
  const all = useApi<{ accounts: Account[] }>(clientId ? `/api/access-register/client/${clientId}` : '/api/access-register'), { data, error, reload } = all;
  const [q, setQ] = useState(''), [platform, setPlatform] = useState('all'), [risk, setRisk] = useState(initialRisk), [open, setOpen] = useState<string | null>(null), [adding, setAdding] = useState(false);
  const rows = useMemo(() => (data?.accounts ?? []).filter(a => (platform === 'all' || a.platform === platform) && (risk === 'all' ? a.status !== 'closed' : risk === 'closed' ? a.status === 'closed' : risk === 'any' ? a.risks.length > 0 : a.risks.some(r => r.level === risk || r.key === risk))
    && [a.label, a.clientName, a.identifier, ...a.grants.map(g => g.name)].some(x => x?.toLowerCase().includes(q.trim().toLowerCase()))), [data, platform, risk, q]);
  if (!data) return <Loading error={error} reload={reload} what="The access register" />;
  const current = data.accounts.find(a => a.id === open), serious = data.accounts.filter(a => a.risks.some(r => r.level === 'high')).length;
  return (
    <div className="grid grid-cols-1 gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-text-2">{plural(data.accounts.filter(a => a.status !== 'closed').length, 'account')}{serious ? <>, <b className="font-semibold text-error">{serious} with a serious risk</b></> : ', no serious risk'}. No passwords are kept here.</p><button type="button" className="btn-primary" onClick={() => setAdding(true)}><Plus aria-hidden className="h-4 w-4" />Add account</button></div>
      {!clientId && <FilterBar active={!!q || platform !== 'all' || risk !== 'all'} onReset={() => { setQ(''); setPlatform('all'); setRisk('all'); }}><SearchField label="Search" value={q} onChange={setQ} placeholder="Account, client or person" />
        <SelectField label="Platform" value={platform} onChange={setPlatform}><option value="all">All</option>{Object.entries(PLATFORM).map(([k, w]) => <option key={k} value={k}>{w}</option>)}</SelectField>
        <SelectField label="Show" value={risk} onChange={setRisk}><option value="all">All in use</option><option value="any">With any risk</option><option value="high">Serious risk</option><option value="gone">Access of people who left</option><option value="medium">Needs a check</option><option value="closed">Closed</option></SelectField></FilterBar>}
      {!rows.length ? <p role="status" className="text-text-2">{data.accounts.length ? 'No account matches.' : 'No account is recorded yet.'}</p> : <div className={clientId ? '' : 'kpi-card p-4 md:px-[22px]'}><TableBox label="Accounts"><table className="ws-table min-w-[640px]"><thead><tr><th scope="col">Account</th>{!clientId && <th scope="col">Client</th>}<th scope="col">Owner</th><th scope="col">People</th><th scope="col">Last check</th><th scope="col">Risk</th></tr></thead><tbody>
        {rows.map(a => <tr key={a.id}><td><button type="button" className="text-left font-medium hover:text-primary" onClick={() => setOpen(a.id)}>{a.label}</button><small className="block text-label text-text-2">{PLATFORM[a.platform]}{a.status !== 'active' ? `, ${ACCOUNT_STATUS[a.status][0].toLowerCase()}` : ''}</small></td>{!clientId && <td>{a.clientName ?? 'Our own company'}</td>}<td>{roleText(a.owner) ?? <span className="text-text-2">Not recorded</span>}</td><td className="n">{a.grants.length}</td><td className="n">{a.lastVerifiedOn ? shortDate(a.lastVerifiedOn) : 'Never'}</td>
          <td><StatusChip tone={riskTone(a.risks)} title={a.risks.map(r => r.text).join(', ')}>{a.risks[0]?.text ?? 'None found'}{a.risks.length > 1 ? ` +${a.risks.length - 1}` : ''}</StatusChip></td></tr>)}</tbody></table></TableBox></div>}
      {adding && <AccountForm clientId={clientId} onClose={() => setAdding(false)} onSaved={reload} />}
      {current && <AccountDialog key={current.id} account={current} onClose={() => setOpen(null)} onChanged={reload} />}
    </div>
  );
}
