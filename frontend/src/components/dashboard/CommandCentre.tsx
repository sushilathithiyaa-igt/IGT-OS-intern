'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CircleCheck, RefreshCw, Sparkles, TriangleAlert } from 'lucide-react';
import { useApp } from '@/contexts/AppContext';
import { useAuth } from '@/contexts/AuthContext';
import ApprovalsPanel from '@/components/approvals/ApprovalsPanel';
import { DayDigest } from '@/components/daily/TeamDay';
import Panel, { PanelLink } from '@/components/ui/Panel';
import Tabs from '@/components/ui/Tabs';
import Avatar from '@/components/ui/Avatar';
import { canOpen } from '@/lib/navigation';
import { inWorkload } from '@/lib/clientEngagement';
import { addDays, dayOf, isDueToday, isOverdue } from '@/lib/taskDates';
import { clockTime, dueText, greeting, inr, longDate, openTask, plural, shortDate } from '@/lib/format';
import { useApi } from '@/lib/useApi';
import { useWorkload } from '@/lib/useWorkload';
import { useAttention, type AttentionRow, type Blocker, type Kind } from './useAttention';
import { useCollections } from './useCollections';

interface Project { id: string; client_id: string; name: string; client_name: string; status: string; target_date: string | null; lead_name: string | null; tasks_total: number; tasks_done: number }

const TONE = { bad: 'text-error', warn: 'text-warning', info: 'text-info' };
const Meter = ({ value, max, className = '' }: { value: number; max: number; className?: string }) =>
  <span className={`meter ${className}`} aria-hidden><i style={{ width: `${max ? Math.min(100, Math.max(value ? 2 : 0, (value / max) * 100)) : 0}%` }} /></span>;
const Unavailable = ({ what }: { what: string }) => <p className="py-1 text-body text-text-2" role="status">{what} could not be loaded, so no figure is shown.</p>;
const Loading = () => <p className="py-1 text-body text-text-2" role="status">Loading…</p>;

function Owner({ name }: { name: string | null }) {
  if (!name) return <span className="text-label text-text-2">No owner recorded</span>;
  return <span className="flex min-w-0 items-center gap-2 text-label text-text-2"><Avatar name={name} /><span className="min-w-0 [overflow-wrap:anywhere]">{name}</span></span>;
}

function Row({ row, onMoney }: { row: AttentionRow; onMoney: () => void }) {
  const [open, setOpen] = useState(false);
  const Icon = row.tone === 'info' ? CircleCheck : TriangleAlert;
  const label = `${row.action}: ${row.title}`;
  return (
    <li className="attn">
      <button type="button" className="attn-main" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <span className={`attn-state ${TONE[row.tone]}`}><Icon aria-hidden className="h-[15px] w-[15px] flex-none" />{row.state}</span>
        <span className="min-w-0 [overflow-wrap:anywhere]"><b className="block font-semibold leading-5">{row.title}</b>{row.sub && <small className="block text-label text-text-2">{row.sub}</small>}</span>
        <Owner name={row.owner} />
      </button>
      {row.href ? <Link href={row.href} aria-label={label} className="btn-secondary btn-sm">{row.action}</Link>
        : <button type="button" aria-label={label} className="btn-secondary btn-sm" onClick={() => (row.taskId ? openTask(row.taskId) : onMoney())}>{row.action}</button>}
      {open && <p className="attn-next"><span className="mr-1.5 text-text-2">Next step</span>{row.next ?? 'None recorded'}</p>}
    </li>
  );
}

/** The leadership and operations home. Same component for both; what differs is what each role may see. */
export default function CommandCentre() {
  const router = useRouter();
  const { state } = useApp();
  const { user } = useAuth();
  const { today, open, overdue, otherOverdue } = useWorkload();
  const admin = user?.role === 'admin' || user?.role === 'super_admin';
  const cortex = canOpen(user, '/ai'), clientsPage = canOpen(user, '/clients');

  const clients = state.clients || [];
  const visible = useMemo(() => clients.filter(c => !c.isTestFixture || user?.demoGroup === 'fixture'), [clients, user]);
  const active = useMemo(() => clients.filter(c => inWorkload(c, user)), [clients, user]);
  const projects = useApi<Project[]>('/api/projects');
  const blockers = useApi<Blocker[]>('/api/delivery/blockers');
  const visibleIds = useMemo(() => new Set(visible.map(c => c.id)), [visible]);
  const money = useCollections(admin, visibleIds);
  const attention = useAttention(blockers.data, money.summary);
  const [filter, setFilter] = useState<'all' | Kind>('all');
  const [tab, setTab] = useState('projects');
  const [allTeam, setAllTeam] = useState(false);

  const { rows } = attention;
  const shown = rows.filter(r => filter === 'all' || r.kinds.includes(filter));
  const lead = shown.filter(r => r.kinds.includes('ceo')), team = shown.filter(r => !r.kinds.includes('ceo'));
  const decisions = rows.filter(r => r.kinds.includes('ceo')).length;
  const filters: [typeof filter, string][] = [['all', 'All'], ['ceo', admin ? 'Your decision' : 'Leadership'], ['late', 'Late'], ['blocked', 'Blocked'], ['cover', 'Ownership'], ['promise', 'Commitments'], ...(admin ? [['money', 'Money'] as [Kind, string]] : [])];

  const confirmed = active.filter(c => c.engagementStatus), testClients = active.filter(c => c.isTestFixture).length;
  const unclassified = active.length - confirmed.length - testClients;
  const activeIds = new Set(active.map(c => c.id));
  const activeProjects = (projects.data ?? []).filter(p => p.status === 'active' && activeIds.has(p.client_id)).sort((a, b) => (a.target_date ?? '9').localeCompare(b.target_date ?? '9'));
  const steady = open.filter(t => !isOverdue(t, today) && t.status !== 'blocked').length;
  const deadlines = open.filter(t => { const d = dayOf(t.deadline); return d >= today && d <= addDays(today, 7); }).sort((a, b) => dayOf(a.deadline).localeCompare(dayOf(b.deadline)));

  const health = active.map(c => {
    const ts = open.filter(t => t.clientId === c.id);
    return { c, open: ts.length, late: ts.filter(t => isOverdue(t, today)).length, blocked: ts.filter(t => t.status === 'blocked').length, unpaid: money.summary?.clients.find(x => x.id === c.id)?.amount ?? 0 };
  }).sort((a, b) => b.blocked - a.blocked || b.late - a.late || b.unpaid - a.unpaid || b.open - a.open);

  const load = useMemo(() => {
    const dept = new Map((state.teamMembers || []).map(m => [m.id, m.department || 'No department']));
    const out = new Map<string, { open: number; late: number }>();
    for (const t of open) {
      const names = new Set((t.assignedTo || []).map(id => dept.get(id)).filter(Boolean) as string[]);
      for (const n of names.size ? names : ['No owner']) { const e = out.get(n) ?? { open: 0, late: 0 }; e.open++; if (isOverdue(t, today)) e.late++; out.set(n, e); }
    }
    return [...out].sort((a, b) => b[1].open - a[1].open);
  }, [open, state.teamMembers, today]);

  const showMoney = () => { setTab('clients'); requestAnimationFrame(() => document.getElementById('tab-clients')?.focus()); };
  const nameOf = (ids: string[] = []) => ids.map(id => state.teamMembers.find(m => m.id === id)?.name).filter(Boolean).join(', ') || null;
  const ask = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const q = String(new FormData(e.currentTarget).get('q') ?? '').trim();
    if (q) sessionStorage.setItem('cortex-question', q); // handed over in this tab only, never in the address
    router.push('/ai');
  };

  return (
    <div className="ws">
      <header className="ws-intro">
        <div className="min-w-0">
          <p className="text-label text-text-2" suppressHydrationWarning>{longDate()}</p>
          <h1 suppressHydrationWarning>{greeting(user?.name)}</h1>
          <p className="ws-lede" aria-live="polite">
            {attention.data ? <><b>{plural(decisions, 'item')}</b> {decisions === 1 ? 'is' : 'are'} waiting on {admin ? 'you' : 'leadership'}. </> : attention.error ? 'The attention list is unavailable. ' : ''}
            <b>{plural(overdue.length, 'task')}</b> {overdue.length === 1 ? 'is' : 'are'} late{money.summary?.total ? <> and <b>{inr(money.summary.total)}</b> is unpaid</> : ''}.
          </p>
        </div>
        {cortex && (
          <form className="cortex" onSubmit={ask}>
            <Sparkles aria-hidden className="h-[18px] w-[18px] flex-none" strokeWidth={1.75} />
            <input name="q" autoComplete="off" aria-label="Ask Cortex" placeholder="Ask Cortex about clients, work or people" />
            <button className="btn-secondary btn-sm">Ask</button>
          </form>
        )}
      </header>

      <div className="ws-cols">
        <div className="ws-main">
          <Panel id="attention" title="Needs attention" actions={<>
            {attention.asOf && <span title="Computed live from task, blocker, change request, content, commitment, leave and invoice records">As of {clockTime(attention.asOf)}</span>}
            <button type="button" onClick={() => { attention.reload(); blockers.reload(); }} aria-label="Refresh attention list" className="icon-btn -my-2 -mr-2"><RefreshCw aria-hidden className="h-4 w-4" /></button>
          </>}>
            <div className="seg" role="group" aria-label="Filter what needs attention">
              {filters.map(([k, l]) => <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)}>{l} <span className="tabular font-normal">{k === 'all' ? rows.length : rows.filter(r => r.kinds.includes(k)).length}</span></button>)}
            </div>
            <div aria-live="polite">
              {attention.error && <p role="alert" className="mt-3 text-body text-error">The full list could not be loaded. {attention.error} This is not an all-clear: only late and blocked tasks are shown.</p>}
              {lead.length > 0 && <><h3 className="ws-group">{admin ? 'Waiting on you' : 'Waiting on leadership'}</h3><ul>{lead.map(r => <Row key={r.id} row={r} onMoney={showMoney} />)}</ul></>}
              {team.length > 0 && <><h3 className="ws-group">With the team</h3><ul>{(allTeam ? team : team.slice(0, 8)).map(r => <Row key={r.id} row={r} onMoney={showMoney} />)}</ul>
                {team.length > 8 && <button type="button" className="btn-ghost btn-sm mt-2" onClick={() => setAllTeam(v => !v)}>{allTeam ? 'Show fewer' : `Show ${team.length - 8} more`}</button>}</>}
              {!shown.length && !attention.error && <p className="pt-4 text-body text-text-2">{attention.loading ? 'Loading…' : filter === 'all' ? 'Nothing needs attention for active clients right now.' : 'Nothing here right now.'}</p>}
              {otherOverdue.length > 0 && <p className="mt-3 text-label text-text-2">Not counted above: <Link className="font-medium text-primary underline-offset-2 hover:underline" href="/tasks?view=list&status=overdue&scope=other">{plural(otherOverdue.length, 'late task')}</Link> for on-hold, past or test clients.</p>}
            </div>
          </Panel>

          <section className="kpi-card min-w-0 px-4 py-5 md:px-[22px]">
            <Tabs label="More detail" value={tab} onChange={setTab} tabs={[{ key: 'projects', label: 'Projects' }, { key: 'clients', label: 'Client health' }, { key: 'deadlines', label: 'Next deadlines' }]} />
            <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} tabIndex={0} className="mt-3 overflow-x-auto">
              {tab === 'projects' && (projects.error ? <Unavailable what="Projects" /> : projects.loading ? <Loading /> : !activeProjects.length ? <p className="py-1 text-text-2">No active projects for active clients.</p> : (
                <table className="ws-table"><thead><tr><th scope="col">Project</th><th scope="col" className="max-sm:hidden">Lead</th><th scope="col">Progress</th><th scope="col">Target</th></tr></thead><tbody>
                  {activeProjects.slice(0, 8).map(p => { const day = dayOf(p.target_date); return (
                    <tr key={p.id}><td><Link href={`/projects/${p.id}`} className="font-medium hover:text-primary">{p.name}</Link><small className="block text-label text-text-2">{p.client_name}</small></td>
                      <td className="max-sm:hidden">{p.lead_name ?? <span className="text-text-2">Not set</span>}</td>
                      <td className="min-w-[110px]"><Meter value={p.tasks_done} max={p.tasks_total} /><span className="text-label text-text-2">{p.tasks_total ? `${p.tasks_done} of ${p.tasks_total}` : 'No tasks yet'}</span></td>
                      <td className={`n ${day && day < today ? 'text-error' : ''}`}>{day ? shortDate(day) : <span className="text-text-2">Not set</span>}</td></tr>); })}
                </tbody></table>))}
              {tab === 'clients' && (!health.length ? <p className="py-1 text-text-2">No active clients.</p> : (
                <table className="ws-table"><thead><tr><th scope="col">Client</th><th scope="col">Late</th><th scope="col">Blocked</th><th scope="col">Open</th>{admin && <th scope="col">Unpaid</th>}</tr></thead><tbody>
                  {health.map(h => <tr key={h.c.id}><td className="font-medium">{clientsPage ? <Link href={`/clients/${h.c.id}`} className="hover:text-primary">{h.c.name}</Link> : h.c.name}</td>
                    <td className={`n ${h.late ? 'text-error' : 'text-text-2'}`}>{h.late}</td><td className={`n ${h.blocked ? 'text-error' : 'text-text-2'}`}>{h.blocked}</td><td className="n">{h.open}</td>
                    {admin && <td className="n">{money.summary ? inr(h.unpaid) : <span className="text-text-2">{money.failed ? 'Unavailable' : '…'}</span>}</td>}</tr>)}
                </tbody></table>))}
              {tab === 'deadlines' && (!deadlines.length ? <p className="py-1 text-text-2">Nothing is due in the next seven days.</p> : (
                <ul>{deadlines.slice(0, 10).map(t => <li key={t.id} className="border-b border-border last:border-0">
                  <button type="button" onClick={() => openTask(t.id)} className="grid w-full grid-cols-[76px_minmax(0,1fr)] items-center gap-x-3 gap-y-1 py-2.5 text-left hover:text-primary sm:grid-cols-[76px_minmax(0,1fr)_150px]">
                    <time className="text-label text-text-2">{dueText(dayOf(t.deadline), today)}</time>
                    <span className="min-w-0 [overflow-wrap:anywhere]"><b className="block font-medium">{t.title}</b><small className="block text-label text-text-2">{clients.find(c => c.id === t.clientId)?.name}</small></span>
                    <span className="max-sm:col-start-2"><Owner name={nameOf(t.assignedTo)} /></span>
                  </button></li>)}</ul>))}
            </div>
          </section>
        </div>

        <aside className="ws-aside" aria-label="Summary">
          <ApprovalsPanel always />
          <DayDigest />
          {admin && (
            <Panel id="collections" title="Collections">
              {money.failed ? <Unavailable what="Invoices" /> : !money.summary ? <Loading /> : !money.summary.recorded ? <p className="text-text-2">No invoices are recorded for these clients yet.</p> : <>
                <p className="ws-fig"><b>{inr(money.summary.total)}</b> unpaid across {plural(money.summary.count, 'invoice')}</p>
                {money.summary.notCounted > 0 && <p className="text-label text-text-2">{plural(money.summary.notCounted, 'open invoice')} not counted: not checked in Zoho lately</p>}
                <div className="overflow-x-auto"><table className="mt-3 w-full text-label tabular"><caption className="sr-only">Collected against invoiced, by month of issue</caption>
                  <thead><tr className="text-text-2 [&>th]:py-1 [&>th]:font-medium"><th scope="col" className="w-10 text-left">Month</th><th scope="col" className="w-1/4 max-[359px]:hidden"><span className="sr-only">Share</span></th><th scope="col" className="text-right">Collected</th><th scope="col" className="text-right">Invoiced</th></tr></thead>
                  <tbody>{money.summary.months.map(m => <tr key={m.label} className="[&>td]:py-1.5"><th scope="row" className="text-left font-medium text-text-2">{m.label}</th><td className="max-[359px]:hidden"><Meter value={m.collected} max={m.invoiced} /></td><td className="pl-2.5 text-right">{inr(m.collected)}</td><td className="pl-2.5 text-right">{inr(m.invoiced)}</td></tr>)}</tbody></table></div>
              </>}
            </Panel>
          )}
          <Panel id="delivery" title="Delivery" actions={<PanelLink href="/tasks?view=list&status=active&scope=active">Tasks</PanelLink>}>
            {open.length ? <p className="ws-fig"><b>{Math.round((steady / open.length) * 100)}%</b> of open work is neither late nor blocked</p> : <p className="text-text-2">No open work for active clients.</p>}
            <section aria-label="Key figures" className="ws-kv mt-2">
              {([['Open tasks', open.length], ['Late', overdue.length, 'text-error'], ['Due today', open.filter(t => isDueToday(t, today)).length], ['Active projects', projects.data ? activeProjects.length : null], ['Active clients', confirmed.length || active.length],
                ...(confirmed.length && unclassified ? [['Active, status not set', unclassified]] : []), ...(testClients ? [['Test clients', testClients]] : [])] as [string, number | null, string?][])
                .map(([l, v, c]) => <div key={l}><p className="text-text-2">{l}</p><p className={`tabular font-medium ${v ? c ?? '' : ''}`}>{v ?? (projects.error ? 'Unavailable' : '…')}</p></div>)}
            </section>
          </Panel>
          <Panel id="content" title="Content this month" actions={<PanelLink href="/social?tab=deliverables">Deliverables</PanelLink>}>
            {attention.error ? <Unavailable what="Content" /> : !attention.content ? <Loading /> : <>
              {attention.content.target ? <p className="ws-fig"><b>{attention.content.published} of {attention.content.target}</b> agreed posts published</p> : <p className="text-text-2">No monthly targets are set yet.</p>}
              <div className="ws-kv mt-2">{([['Overdue', attention.content.overdue, 'text-error'], ['Waiting for approval', attention.content.awaitingApproval], ['Videos to finish', attention.content.pendingVideos], ['Posters and posts to finish', attention.content.pendingDesigns], ['Clients at risk', attention.content.clientsAtRisk, 'text-warning']] as [string, number, string?][])
                .map(([l, v, c]) => <div key={l}><p className="text-text-2">{l}</p><p className={`tabular font-medium ${v ? c ?? '' : ''}`}>{v}</p></div>)}</div></>}
          </Panel>
          <Panel id="workload" title="Team workload" actions={<PanelLink href="/team/workload">Workload</PanelLink>}>
            {load.length ? <ul>{load.map(([d, n]) => <li key={d} className="grid grid-cols-[minmax(86px,1.6fr)_minmax(28px,1fr)_auto_60px] items-center gap-2.5 py-1.5 text-label">
              <span className="[overflow-wrap:anywhere]">{d}</span><Meter value={n.open} max={load[0][1].open} /><span className="tabular whitespace-nowrap text-right">{n.open} open</span><span className={`tabular whitespace-nowrap text-right ${n.late ? 'text-error' : 'text-text-2'}`}>{n.late ? `${n.late} late` : 'none late'}</span></li>)}</ul>
              : <p className="text-text-2">No open work is assigned.</p>}
          </Panel>
          {admin && <Panel id="missing" title="Not connected yet"><p className="text-label text-text-2">Sales pipeline, ad account balances and client escalations have no verified source, so no figure is shown.</p></Panel>}
        </aside>
      </div>
    </div>
  );
}
