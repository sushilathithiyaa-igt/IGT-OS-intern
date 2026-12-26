'use client';
import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '@/contexts/AppContext';
import { useAuth } from '@/contexts/AuthContext';
import { useApi } from '@/lib/useApi';
import { plural } from '@/lib/format';
import { isActiveWorkloadClient, selectableClients } from '@/lib/clientEngagement';
import { addMonths, CONTENT_CHANGED, fillTarget, monthLabel, openContent, PLATFORM, setTarget, TARGET_LABEL, type DeliverableRow, type MonthReport } from '@/lib/content';
import Dialog from '@/components/ui/Dialog';
import Panel from '@/components/ui/Panel';
import { SelectField } from '@/components/ui/Field';
import { Glyph } from './ContentBits';

const label = 'block text-label font-medium text-text-2';
const waited = (h: number) => (h < 1 ? 'less than an hour' : h < 48 ? plural(h, 'hour') : plural(Math.floor(h / 24), 'day'));

/** The agreed quantity for one client, branch, format and month. */
function TargetDialog({ row, month, clients, onSaved, onClose }: { row?: DeliverableRow; month: string; clients: { id: string; name: string }[]; onSaved: () => void; onClose: () => void }) {
  const [f, setF] = useState({ clientId: row?.clientId ?? '', branchId: row?.branchId ?? '', contentType: row?.contentType ?? 'reel', quantity: row?.target != null ? String(row.target) : '', repeats: row?.repeats ?? true, ownerReason: '' });
  const [ownerNeeded, setOwnerNeeded] = useState(false);
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const branches = useApi<{ id: string; name: string; is_active: boolean }[]>(f.clientId ? `/api/clients/${f.clientId}/branches` : null).data?.filter(b => b.is_active || b.id === f.branchId) ?? [];
  const known = !!row;
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('');
    try { await setTarget({ ...f, branchId: f.branchId || null, month, quantity: Number(f.quantity), ownerReason: f.ownerReason || undefined }); onSaved(); onClose(); }
    catch (x) { setError((x as Error).message); if ((x as { ownerNeeded?: boolean }).ownerNeeded) setOwnerNeeded(true); setBusy(false); }
  };
  return (
    <Dialog title={row?.target != null ? 'Change target' : 'Set target'} subtitle={known ? `${row!.clientName}${row!.branchName ? `, ${row!.branchName}` : ''}` : 'What was agreed with the client'} onClose={onClose}
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>Cancel</button><button form="target-form" className="btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save target'}</button></>}>
      <form id="target-form" onSubmit={save} className="grid gap-3 sm:grid-cols-2">
        {!known && <label className={`${label} sm:col-span-2`}>Client<select data-autofocus required className="input-base mt-1 w-full" value={f.clientId} onChange={e => setF({ ...f, clientId: e.target.value, branchId: '' })}><option value="">Select client…</option>{clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
        {!known && branches.length > 0 && <label className={`${label} sm:col-span-2`}>Branch<select className="input-base mt-1 w-full" value={f.branchId} onChange={e => setF({ ...f, branchId: e.target.value })}><option value="">Whole client</option>{branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>}
        <label className={label}>Format<select className="input-base mt-1 w-full" disabled={known} value={f.contentType} onChange={e => setF({ ...f, contentType: e.target.value })}>{Object.entries(TARGET_LABEL).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
        <label className={label}>Number for {monthLabel(month)}<input data-autofocus={known ? '' : undefined} required type="number" min={0} max={500} step={1} inputMode="numeric" className="input-base mt-1 w-full" value={f.quantity} onChange={e => setF({ ...f, quantity: e.target.value })} /></label>
        <label className="flex min-h-11 items-center gap-2 text-label sm:col-span-2"><input type="checkbox" checked={f.repeats} onChange={e => setF({ ...f, repeats: e.target.checked })} />Use the same number in the following months</label>
        <p className="text-label text-text-2 sm:col-span-2">{f.repeats ? 'Earlier months keep the number they had.' : `Only ${monthLabel(month)} changes.`} 0 means nothing was agreed.</p>
        {ownerNeeded && <label className={`${label} sm:col-span-2`}>Why this cannot wait for an owner<input maxLength={500} className="input-base mt-1 w-full" value={f.ownerReason} onChange={e => setF({ ...f, ownerReason: e.target.value })} /></label>}
        {error && <p role="alert" className="text-error sm:col-span-2">{error}</p>}
      </form>
    </Dialog>
  );
}

const COLS: [keyof DeliverableRow, string][] = [['planned', 'Planned'], ['inProduction', 'In production'], ['awaitingReview', 'Awaiting review'], ['approved', 'Approved'], ['scheduled', 'Scheduled'], ['published', 'Published'], ['overdue', 'Overdue'], ['remaining', 'Remaining']];

/** What was agreed for the month against what was made and published. Every figure is counted by the server from the posts themselves. */
export default function Deliverables({ initialClient = 'all' }: { initialClient?: string }) {
  const { state } = useApp();
  const { user } = useAuth();
  const [month, setMonth] = useState('');
  const [client, setClient] = useState(initialClient);
  const { data, error, reload } = useApi<MonthReport>(`/api/content/report${month ? `?month=${month}` : ''}`);
  const [editing, setEditing] = useState<DeliverableRow | 'new' | null>(null);
  const [message, setMessage] = useState<{ bad?: boolean; text: string } | null>(null); const [busy, setBusy] = useState('');
  useEffect(() => { window.addEventListener(CONTENT_CHANGED, reload); return () => window.removeEventListener(CONTENT_CHANGED, reload); }, [reload]);
  const clients = useMemo(() => selectableClients(state.clients, user).filter(c => !c.archivedAt && isActiveWorkloadClient(c)).map(c => ({ id: c.id, name: c.name })), [state.clients, user]);

  const shown = month || data?.month || '';
  const fill = async (r: DeliverableRow) => {
    setBusy(r.targetId!); setMessage(null);
    try { const { created } = await fillTarget(r.targetId!, shown); setMessage({ text: created ? `${plural(created, 'idea')} added to the calendar for ${r.clientName}. Give each one a topic and a person.` : 'Everything is already on the calendar.' }); reload(); }
    catch (e) { setMessage({ bad: true, text: (e as Error).message }); } finally { setBusy(''); }
  };
  if (error) return <div role="alert" className="kpi-card p-5"><p className="font-semibold">The monthly deliverables could not be loaded.</p><p className="mt-1 text-text-2">{error} No figure is shown instead.</p><button type="button" className="btn-secondary mt-3" onClick={reload}>Try again</button></div>;

  const groups = (data?.clients ?? []).filter(c => client === 'all' || c.id === client).map(c => ({ ...c, rows: data!.rows.filter(r => r.clientId === c.id && (r.target !== 0 || COLS.some(([k]) => r[k]))) })).filter(c => c.rows.length).sort((a, b) => Number(!!b.target && b.risk.length > 0) - Number(!!a.target && a.risk.length > 0) || a.name.localeCompare(b.name));
  const sum = (k: 'target' | 'published' | 'overdue') => groups.reduce((n, c) => n + c[k], 0), risky = groups.filter(c => c.target && c.remaining && c.risk.length).length;
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex items-center gap-1"><button type="button" className="icon-btn" aria-label="Previous month" disabled={!shown} onClick={() => setMonth(addMonths(shown, -1))}><Glyph name="chevron_left" size={20} /></button>
            <h2 aria-live="polite" className="min-w-[9.5rem] text-center text-panel font-semibold">{shown ? monthLabel(shown) : '…'}</h2><button type="button" className="icon-btn" aria-label="Next month" disabled={!shown} onClick={() => setMonth(addMonths(shown, 1))}><Glyph name="chevron_right" size={20} /></button></div>
          <SelectField label="Client" value={client} onChange={setClient}><option value="all">All clients</option>{clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</SelectField>
        </div>
        {data?.canSetTargets && <button type="button" className="btn-primary" onClick={() => setEditing('new')}><Glyph name="add" size={18} />Set target</button>}
      </div>
      {message && <p role={message.bad ? 'alert' : 'status'} className={message.bad ? 'text-error' : 'text-text-2'}>{message.text}</p>}

          <Panel id="deliverables" title="Agreed and delivered" subtitle="One creative counts once, however many platforms it goes to. Scheduled is not published." actions={data && <span title={data.provenance.note}>Counted live</span>}>
            {!data ? <p role="status" className="text-text-2">Loading…</p> : !groups.length ? <p className="text-text-2">No targets and no posts for this month yet.{data.canSetTargets ? ' Set the first target to start tracking it.' : ' Operations sets the targets.'}</p> : <>
              <p className="ws-fig"><b>{sum('published')} of {sum('target')}</b> agreed posts published{sum('overdue') ? <>, <span className="font-medium text-error">{sum('overdue')} overdue</span></> : ''}{risky ? <>, <span className="font-medium text-warning">{plural(risky, 'client')} at risk</span></> : ''}</p>
              <div className="relative mt-3 overflow-x-auto" tabIndex={0} role="region" aria-label="Monthly deliverables, scrolls sideways on small screens">
                <table className="ws-table min-w-[860px]"><caption className="sr-only">Deliverables for {monthLabel(shown)} by client, branch and format</caption>
                  <thead><tr><th scope="col">Format</th><th scope="col" className="!text-right">Target</th>{COLS.map(([k, t]) => <th key={k} scope="col" className="!whitespace-normal !text-right align-bottom">{t}</th>)}<th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
                  {groups.map(c => (
                    <tbody key={c.id}>
                      <tr><th scope="rowgroup" colSpan={11} className="!whitespace-normal !border-b-0 !pb-0 !pt-4"><div className="sticky left-0 w-fit max-w-[min(100%,calc(100vw-64px))]"><span className="text-body font-semibold text-text">{c.name}</span>
                        {c.target > 0 && c.risk.length > 0 && <span className="ml-2 text-label font-medium text-warning">{c.remaining ? 'At risk: ' : ''}{c.risk.join('; ')}</span>}</div></th></tr>
                      {c.rows.map(r => (
                        <tr className="[&>td]:!border-b [&>td]:!border-border" key={`${r.branchId}|${r.contentType}`}>
                          <th scope="row" className="min-w-[8.5rem] !whitespace-normal !border-b !border-border !font-normal"><span className="text-body text-text">{TARGET_LABEL[r.contentType] ?? r.contentType}</span>{r.branchName && <small className="block text-label text-text-2">{r.branchName}</small>}</th>
                          <td className="n tabular text-right font-semibold">{r.target ?? <span className="font-normal text-text-2">Not set</span>}</td>
                          {COLS.map(([k]) => { const v = r[k] as number | null; return <td key={k} className={`n tabular text-right ${!v ? 'text-text-2' : k === 'overdue' ? 'font-medium text-error' : k === 'published' ? 'font-medium text-success' : ''}`}>{v ?? '–'}</td>; })}
                          <td className="n"><div className="flex justify-end gap-3">
                            {r.targetId && !!r.notPlanned && data.day <= data.days && <button type="button" className="link-btn" disabled={busy === r.targetId} onClick={() => fill(r)}>Plan {r.notPlanned} missing</button>}
                            {data.canSetTargets && <button type="button" className="link-btn" aria-label={`${r.target === null ? 'Set' : 'Change'} target: ${c.name}, ${TARGET_LABEL[r.contentType]}${r.branchName ? `, ${r.branchName}` : ''}`} onClick={() => setEditing(r)}>{r.target === null ? 'Set target' : 'Change'}</button>}</div></td>
                        </tr>))}
                    </tbody>))}
                </table>
              </div></>}
          </Panel>

      <div className="ws-cols">
        <div className="ws-main">
          <Panel id="creative-load" title="Designer and editor workload" subtitle="All open content, not only this month">
            {!data ? <p role="status" className="text-text-2">Loading…</p> : !data.workload.length ? <p className="text-text-2">No content is assigned to anybody.</p> : (
              <div className="relative overflow-x-auto" tabIndex={0} role="region" aria-label="Workload table"><table className="ws-table min-w-[520px]"><thead><tr><th scope="col">Person</th>{['Working on', 'Videos', 'Designs', 'Corrections', 'Late', 'In review', 'Coming up'].map(t => <th key={t} scope="col" className="!text-right">{t}</th>)}</tr></thead><tbody>
                {data.workload.map(w => <tr className="[&>td]:!border-b [&>td]:!border-border" key={w.userId}><th scope="row" className="!border-b !border-border !text-body !font-medium !text-text">{w.name ?? 'Unknown'}</th>{[w.working, w.videos, w.designs, w.corrections, w.late, w.inReview, w.upcoming].map((n, i) => <td key={i} className={`n tabular text-right ${!n ? 'text-text-2' : i === 4 ? 'font-medium text-error' : ''}`}>{n}</td>)}</tr>)}
              </tbody></table></div>)}
          </Panel>
        </div>

        <aside className="ws-aside" aria-label="Production and publishing">
          <Panel id="approvals" title="Waiting for approval">
            {!data ? <p className="text-text-2">Loading…</p> : !data.approvals.length ? <p className="text-text-2">Nothing is waiting.</p> : <ul>{data.approvals.map(a => <li key={`${a.kind}${a.who}`} className="border-b border-border py-2 last:border-0">
              <p className="flex justify-between gap-2"><span className="font-medium [overflow-wrap:anywhere]">{a.who ?? 'No approver named'}{a.kind === 'client' ? ' (client)' : ''}</span><span className="tabular whitespace-nowrap">{plural(a.count, 'post')}</span></p>
              <p className={`text-label ${a.oldestHours >= 48 ? 'text-warning' : 'text-text-2'}`}>Longest wait: {waited(a.oldestHours)}, {a.oldestId ? <button type="button" className="text-left font-medium text-primary hover:underline" onClick={() => openContent(a.oldestId!)}>{a.oldestTitle}</button> : a.oldestTitle}</p></li>)}</ul>}
          </Panel>
          <Panel id="pending" title="Still to finish">{!data ? <p className="text-text-2">Loading…</p> : <div className="ws-kv"><div><span className="text-text-2">Videos</span><span className="tabular font-medium">{data.pending.videos}</span></div><div><span className="text-text-2">Posters and other posts</span><span className="tabular font-medium">{data.pending.designs}</span></div></div>}</Panel>
          <Panel id="platforms" title="Published by platform" subtitle="Placements, not deliverables">
            {!data ? <p className="text-text-2">Loading…</p> : !data.platforms.length ? <p className="text-text-2">Nothing planned this month.</p> : <div className="ws-kv">{data.platforms.map(p => <div key={p.platform}><span className="text-text-2">{PLATFORM[p.platform]?.label ?? p.platform}</span><span className="tabular font-medium">{p.live} of {p.planned} live</span></div>)}</div>}
            <p className="mt-2 text-label text-text-2">Confirmed by a person with a link or a note. No platform is connected, so nothing is posted or checked automatically.</p>
          </Panel>
        </aside>
      </div>
      {editing && <TargetDialog row={editing === 'new' ? undefined : editing} month={shown} clients={clients} onClose={() => setEditing(null)} onSaved={() => { setMessage({ text: 'Target saved.' }); reload(); }} />}
    </div>
  );
}
