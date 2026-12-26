'use client';

import Link from 'next/link';
import { useState } from 'react';
import { FormDialog, INPUT, Lbl, Loading, TableBox } from '@/components/hr/shared';
import { field, when } from '@/components/register/RecordParts';
import Dialog from '@/components/ui/Dialog';
import PageHeader from '@/components/ui/PageHeader';
import Panel from '@/components/ui/Panel';
import StatusChip from '@/components/ui/StatusChip';
import { useConfirm } from '@/contexts/ConfirmContext';
import { CONNECTION, type Connection } from '@/lib/finance';
import { plural, shortDate } from '@/lib/format';
import { problem, send } from '@/lib/hr';
import { useApi } from '@/lib/useApi';

interface Run { startedAt: string; finishedAt: string | null; ok: boolean | null; seen: number; changed: number; problems: { ref: string; why: string }[]; error: string | null; by: string | null }
interface Service { key: string; label: string; does: string; may: string[]; byHand: { text: string; href: string }; steps: string[]; target?: 'ad_account' | 'client'; idHint?: string; built: boolean; status: Connection['status']; missing: string[]; lastRun: Run | null; lastOk: string | null; detail: string | null; canRead: boolean }
interface LinkRow { id: string; provider: string; externalId: string; linkedAt: string; linkedBy: string | null; client: string; account: string | null; closed: boolean }
interface Data { services: Service[]; links: LinkRow[]; accounts: { id: string; platform: string; label: string; client: string }[]; clients: { id: string; client: string }[]; totals: { clientId: string; client: string; week: string; leads: string; appointments: string; attended: string; readAt: string }[]; discordPeople: number }
const last = (s: Service) => (s.lastOk ? when(s.lastOk) : 'Never');
const outcome = (r: Run) => (r.ok === null ? 'Not finished' : !r.ok ? r.error : `${plural(r.seen, 'account or record', 'accounts or records')} read, ${plural(r.changed, 'figure or note', 'figures or notes')} new or changed`);

/** Every outside service with its true state. Nothing is called connected before a reading succeeded, and each one says how to work without it. */
export default function ConnectionsPage() {
  const { data: d, error, reload } = useApi<Data>('/api/connections'), confirm = useConfirm(), [open, setOpen] = useState<string | null>(null), [adding, setAdding] = useState<string | null>(null), [busy, setBusy] = useState(false), [bad, setBad] = useState<string | null>(null);
  const s = d?.services.find(x => x.key === open) ?? null, label = (k: string) => d?.services.find(x => x.key === k)?.label ?? k, show = (k: string | null) => { setBad(null); setOpen(k); };
  const read = async (k: string) => { setBusy(true); setBad(null); try { await send(`/api/connections/${k}/read`); reload(); } catch (e) { setBad(problem(e)); } finally { setBusy(false); } };
  const end = async (l: LinkRow) => { if (!(await confirm(`End the link of ${l.client}${l.account ? `, ${l.account}` : ''}? Figures that were read stay.`, { confirmLabel: 'End link', danger: true }))) return; setBad(null); try { await send(`/api/connections/links/${l.id}/end`); reload(); } catch (e) { setBad(problem(e)); } };
  return <div className="ws"><PageHeader title="Connections" subtitle="How the outside services stand, and how to work without them. Keys are kept on the server and never shown." />
    {!d ? <Panel title="Connections"><Loading error={error} reload={reload} what="Connections" /></Panel> : <div className="grid grid-cols-1 gap-[18px]">
      <Panel id="services" title="Services"><TableBox label="Services"><table className="ws-table"><thead><tr><th scope="col">Service</th><th scope="col">State</th><th scope="col">Last success</th><th scope="col">Without it</th></tr></thead><tbody>
        {d.services.map(x => <tr key={x.key}><td className="min-w-[9rem]"><button type="button" className="py-1 text-left font-medium text-primary hover:underline" onClick={() => show(x.key)}>{x.label}</button></td><td><StatusChip tone={CONNECTION[x.status][1]}>{x.built ? CONNECTION[x.status][0] : 'Not built'}</StatusChip></td><td className="tabular whitespace-nowrap">{last(x)}</td><td className="min-w-[14rem]">{x.byHand.text}</td></tr>)}</tbody></table></TableBox></Panel>
      <Panel id="links" title="Which account belongs to whom" subtitle="Figures are taken only for accounts that are linked here" actions={<button type="button" className="btn-secondary btn-sm" onClick={() => setAdding('google_ads')}>Link an account</button>}>
        {!d.links.length ? <p className="text-text-2">Nothing is linked yet.</p> : <TableBox label="Linked accounts"><table className="ws-table"><thead><tr><th scope="col">Client</th><th scope="col">Service</th><th scope="col">Account there</th><th scope="col">Linked</th><th scope="col"><span className="sr-only">Action</span></th></tr></thead><tbody>
          {d.links.map(l => <tr key={l.id}><td className="min-w-[10rem]"><b className="font-medium">{l.client}</b>{l.account && <small className="block text-label text-text-2">{l.account}{l.closed ? ', closed' : ''}</small>}</td><td>{label(l.provider)}</td><td className="tabular">{l.externalId}</td><td className="whitespace-nowrap">{shortDate(l.linkedAt.slice(0, 10))}{l.linkedBy && <small className="block text-label text-text-2">{l.linkedBy}</small>}</td><td><button type="button" className="btn-ghost btn-sm" aria-label={`End link of ${l.client}, ${label(l.provider)}, ${l.externalId}`} onClick={() => end(l)}>End</button></td></tr>)}</tbody></table></TableBox>}
        {bad && !open && <p role="alert" className="mt-2 text-error">{bad}</p>}</Panel>
      {d.totals.length > 0 && <Panel id="totals" title="Weekly totals from PulseOS" subtitle="Totals only. Small numbers are not shown exactly, because they could point to single people." actions={d.services.find(x => x.key === 'pulseos')?.status === 'demo' ? <StatusChip tone="warning">Demo data</StatusChip> : undefined}><TableBox label="Weekly totals"><table className="ws-table"><thead><tr><th scope="col">Client</th><th scope="col">Week from</th><th scope="col">Leads</th><th scope="col">Appointments</th><th scope="col">Attended</th></tr></thead><tbody>
        {d.totals.map(t => <tr key={`${t.clientId}${t.week}`}><td className="font-medium">{t.client}</td><td className="whitespace-nowrap">{shortDate(t.week)}</td><td className="tabular">{t.leads}</td><td className="tabular">{t.appointments}</td><td className="tabular">{t.attended}</td></tr>)}</tbody></table></TableBox></Panel>}
    </div>}
    {s && <Dialog title={s.label} subtitle={s.does} onClose={() => show(null)} footer={<><button type="button" className="btn-secondary" onClick={() => show(null)}>Close</button>{s.canRead && <button type="button" className="btn-primary" disabled={busy} onClick={() => read(s.key)}>{busy ? 'Reading…' : 'Read now'}</button>}</>}>
      <div className="grid gap-4"><p className="flex flex-wrap items-center gap-2"><StatusChip tone={CONNECTION[s.status][1]}>{s.built ? CONNECTION[s.status][0] : 'Not built'}</StatusChip><span className="text-text-2">Last success: {last(s)}</span></p>
        {s.status === 'demo' && <p>These figures are made up. Reading shows how it works; no account is used.</p>}{s.detail && <p>{s.detail}</p>}{s.key === 'discord' && <p>{plural(d!.discordPeople, 'person has', 'people have')} linked the own account.</p>}
        {bad && <p role="alert" className="text-error">{bad}</p>}
        {s.lastRun && <section aria-label="Last reading"><h3 className="font-semibold">Last reading</h3><p className={s.lastRun.ok === false ? 'text-error' : ''}>{when(s.lastRun.startedAt)}{s.lastRun.by ? `, ${s.lastRun.by}` : ''}: {outcome(s.lastRun)}</p>{s.lastRun.problems.length > 0 && <ul className="mt-1">{s.lastRun.problems.map((p, i) => <li key={i} className="border-b border-border py-2 last:border-0"><b className="font-medium">{p.ref}</b>: {p.why}</li>)}</ul>}</section>}
        <section aria-label="Without it"><h3 className="font-semibold">Without it</h3><p><Link className="text-primary hover:underline" href={s.byHand.href}>{s.byHand.text}</Link></p></section>
        <section aria-label="To connect"><h3 className="font-semibold">To connect</h3><ol className="list-decimal pl-5">{s.steps.map(x => <li key={x} className="py-0.5">{x}</li>)}</ol><p className="mt-2 text-text-2">Rights it needs: {s.may.join(', ')}.</p>{s.missing.length > 0 && <p className="mt-1 text-text-2 [overflow-wrap:anywhere]">Missing on the server: {s.missing.join(', ')}.</p>}</section></div>
    </Dialog>}
    {adding && d && <LinkForm d={d} provider={adding} onProvider={setAdding} onClose={() => setAdding(null)} onDone={reload} />}</div>;
}
function LinkForm({ d, provider, onProvider, onClose, onDone }: { d: Data; provider: string; onProvider: (p: string) => void; onClose: () => void; onDone: () => void }) {
  const s = d.services.find(x => x.key === provider)!, list = s.target === 'client' ? d.clients.map(c => ({ id: c.id, name: c.client })) : d.accounts.filter(a => a.platform === provider).map(a => ({ id: a.id, name: `${a.client}, ${a.label}` }));
  return <FormDialog title="Link an account" subtitle="Check the number twice: a wrong number puts figures under the wrong client." submit="Link" disabled={!list.length} onClose={onClose} onSend={async f => { await send('/api/connections/links', { provider, externalId: field(f, 'externalId'), targetId: field(f, 'targetId') }); onDone(); }}>
    <Lbl label="Service"><select className={INPUT} value={provider} onChange={e => onProvider(e.target.value)} data-autofocus>{d.services.filter(x => x.target).map(x => <option key={x.key} value={x.key}>{x.label}</option>)}</select></Lbl><Lbl label="Account there" hint={s.idHint}><input name="externalId" required maxLength={60} autoComplete="off" className={INPUT} /></Lbl>
    <Lbl label={s.target === 'client' ? 'Client' : 'Ad account here'} wide hint={list.length ? undefined : 'Every account is linked already, or none was added under Ad funds'}><select key={provider} name="targetId" required defaultValue="" className={INPUT}><option value="" disabled>Choose</option>{list.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Lbl></FormDialog>;
}
