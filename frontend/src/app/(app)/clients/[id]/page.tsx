'use client';

import { use, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Plus } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import BranchDialog, { type Branch } from '@/components/clients/BranchDialog';
import ClientAccessPanel from '@/components/clients/ClientAccessPanel';
import ClientMarketing from '@/components/clients/ClientMarketing';
import EngagementPanel from '@/components/clients/EngagementPanel';
import ClientAccounts from '@/components/access/ClientAccounts';
import OwnershipPanel from '@/components/clients/OwnershipPanel';
import { ClientCommitments } from '@/components/register/Commitments';
import MonthlyReportButton from '@/components/clients/MonthlyReportButton';
import NewTaskModal from '@/components/tasks/NewTaskModal';
import PageHeader from '@/components/ui/PageHeader';
import Panel, { PanelLink } from '@/components/ui/Panel';
import StatusChip, { type ChipTone } from '@/components/ui/StatusChip';
import { ASSIGNMENT_FUNCTION_LABEL } from '@/lib/adminApi';
import { STATUS_LABELS } from '@/lib/data';
import { dueText, inr, openTask, plural, shortDate } from '@/lib/format';
import type { OwnedClient } from '@/lib/ownership';
import { canOpen } from '@/lib/navigation';
import { dayOf } from '@/lib/taskDates';
import { isLeadershipRole, isStaffRole } from '@/lib/taskRights';
import { useApi } from '@/lib/useApi';

interface Overview {
  client: { id: string; name: string; short_code: string | null; category: string | null; engagement_status: string | null; archived: boolean; services?: string[]; contract_start_date?: string | null; notes?: string | null };
  access: { operational: boolean; contact: boolean; billing: boolean; manage: boolean };
  contact?: { name: string | null; email: string | null; phone: string | null };
  branches?: Branch[];
  owners?: Pick<OwnedClient, 'primary' | 'backup' | 'gaps' | 'required'>;
  team?: { id: string; name: string; title: string | null; functions: string[] }[];
  projects?: { id: string; name: string; status: string; branch_id: string | null; target_date: string | null; lead_name: string | null; current_stage: string | null; tasks_total: number; tasks_done: number }[];
  tasks?: { id: string; title: string; status: keyof typeof STATUS_LABELS; branch_id: string | null; due: string | null; overdue: boolean; owners: string }[];
  deliverables?: { id: string; deliverable_name: string; quantity_per_month: number | null; unit: string | null; branch_name?: string | null }[];
  content?: { stage: string; n: number }[];
  meetings?: { id: string; title: string; created_at: string; summary: string | null; actions: { id: string; title: string; status: string }[] }[];
  approvals?: { id: string; name: string; status: string; due_date: string | null; completed_at: string | null; approved_by_client: string | null; revisions: number; project_id: string; project_name: string; branch_id: string | null }[];
  changes?: { id: string; title: string; decision: string; created_at: string; project_id: string | null }[];
  integrations?: { social: { platform: string; account_label: string | null; last_synced_at: string | null }[]; repositories: { repo_name: string }[]; ad_accounts: { platform: string; label: string }[] };
  health?: { status: 'attention' | 'watch' | 'on_track'; reasons: string[] };
  billing?: { monthly_retainer_inr: number; invoices: { id: string; invoice_number: string; amount_inr: number; status: string; issue_date: string | null; due_date: string | null; late: boolean; trust?: 'checked' | 'old' | 'none' }[] };
}
const HEALTH: Record<string, [string, ChipTone]> = { attention: ['Needs attention', 'danger'], watch: ['Waiting on decisions', 'warning'], on_track: ['On track', 'success'] };
const words = (s: string) => s.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());
const None = ({ children }: { children: React.ReactNode }) => <p className="text-text-2">{children}</p>;

/** Client 360: every section comes from its own records, and a section the server withholds is simply not drawn. */
export default function ClientDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { user } = useAuth();
  const { data, error, loading, reload } = useApi<Overview>(`/api/clients/${id}/overview`);
  const raw = useApi<Record<string, unknown>>(isStaffRole(user?.role) ? `/api/clients/${id}` : null); // the status and access panels work on the client row itself
  const [branch, setBranch] = useState('');
  const [allTasks, setAllTasks] = useState(false);
  const [editing, setEditing] = useState<Branch | 'new' | null>(null);
  const [adding, setAdding] = useState(false);

  if (loading) return <p role="status" className="text-text-2">Loading client…</p>;
  if (!data) return <div><p role="alert" className="text-error">{error?.includes('404') ? 'This client does not exist, or you do not work with it.' : error}</p><button type="button" className="btn-secondary mt-3" onClick={reload}>Try again</button></div>;

  const { client, access, contact, health, billing, integrations } = data;
  const branches = data.branches ?? [], branchName = (b: string | null) => branches.find(x => x.id === b)?.name;
  const here = <T extends { branch_id: string | null }>(rows: T[] = []) => rows.filter(r => !branch || r.branch_id === branch);
  const tasks = here(data.tasks), projects = here(data.projects), approvals = here(data.approvals), late = tasks.filter(t => t.overdue).length;
  const owner = data.owners?.primary;
  const leadership = isLeadershipRole(user?.role), marketer = isStaffRole(user?.role) || user?.department === 'performance_marketing';
  const where = (b: string | null) => (!branch && branchName(b) ? ` · ${branchName(b)}` : '');
  const refresh = () => { reload(); raw.reload(); };

  return (
    <div className="ws">
      {canOpen(user, '/clients') && <Link href="/clients" className="mb-3 inline-flex min-h-11 items-center gap-1.5 text-label font-medium text-text-2 hover:text-text"><ArrowLeft aria-hidden className="h-4 w-4" />All clients</Link>}
      <PageHeader title={client.name} subtitle={access.operational ? <>{owner ? <>Owner <b>{owner.name}</b>. </> : data.owners?.required ? 'This client needs an owner. ' : ''}<b>{plural(tasks.length, 'open task')}</b>{late > 0 && <>, <b>{late}</b> late</>}.</> : 'Billing records for this client.'}
        meta={<>{health && <span title={health.reasons.join(', ')}><StatusChip tone={HEALTH[health.status][1]}>{HEALTH[health.status][0]}</StatusChip></span>}{health && <span>{health.reasons.length ? health.reasons.join(' · ') : 'Nothing late, blocked or waiting for the client'}</span>}{client.archived && <StatusChip tone="warning">Archived</StatusChip>}</>}
        actions={<>{access.operational && !client.archived && <button type="button" className="btn-primary" onClick={() => setAdding(true)}><Plus aria-hidden className="h-4 w-4" />New task</button>}{access.manage && <MonthlyReportButton clientId={id} />}</>} />

      {branches.length > 1 && (
        <div className="seg mb-4" role="group" aria-label="Branch">
          <button type="button" aria-pressed={!branch} onClick={() => setBranch('')}>All branches</button>
          {branches.map(b => <button key={b.id} type="button" aria-pressed={branch === b.id} onClick={() => setBranch(b.id)}>{b.name}</button>)}
        </div>
      )}

      <div className={access.operational ? 'ws-cols' : ''}>
        {access.operational && <div className="ws-main">
          <OwnershipPanel clientId={id} onChanged={reload} />
          <ClientCommitments clientId={id} />
          <Panel id="projects" title="Projects" actions={<PanelLink href="/projects">All projects</PanelLink>}>
            {!projects.length ? <None>No projects {branch ? 'for this branch' : 'yet'}.</None> : <div className="overflow-x-auto"><table className="ws-table"><thead><tr><th scope="col">Project</th><th scope="col">Now</th><th scope="col">Tasks</th><th scope="col">Target</th></tr></thead><tbody>
              {projects.map(p => <tr key={p.id}><td><Link href={`/projects/${p.id}`} className="font-medium hover:text-primary">{p.name}</Link><small className="block text-label text-text-2">{p.lead_name ? `Led by ${p.lead_name}` : 'No lead set'}{where(p.branch_id)}</small></td>
                <td>{p.status === 'active' ? p.current_stage ?? 'Active' : words(p.status)}</td><td className="n">{p.tasks_total ? `${p.tasks_done} of ${p.tasks_total}` : 'None'}</td><td className="n">{p.target_date ? shortDate(dayOf(p.target_date)) : 'Not set'}</td></tr>)}
            </tbody></table></div>}
          </Panel>

          <Panel id="tasks" title="Open tasks" subtitle={tasks.length ? `${plural(tasks.length, 'task')}, ${late} late` : undefined}>
            {!tasks.length ? <None>No open tasks {branch ? 'for this branch' : 'for this client'}.</None> : <><ul>{(allTasks ? tasks : tasks.slice(0, 10)).map(t => <li key={t.id} className="border-b border-border last:border-0">
              <button type="button" onClick={() => openTask(t.id)} className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 py-2.5 text-left hover:text-primary">
                <span className="min-w-0 [overflow-wrap:anywhere]"><b className="block font-medium">{t.title}</b><small className="block text-label text-text-2">{STATUS_LABELS[t.status]} · {t.owners || 'No owner'}{where(t.branch_id)}</small></span>
                <span className={`text-label tabular ${t.overdue ? 'text-error' : 'text-text-2'}`}>{dueText(t.due ?? '')}</span></button></li>)}</ul>
              {tasks.length > 10 && <button type="button" className="btn-ghost btn-sm mt-2" onClick={() => setAllTasks(v => !v)}>{allTasks ? 'Show fewer' : `Show all ${tasks.length}`}</button>}</>}
          </Panel>

          <Panel id="approvals" title="Client approvals">
            {!approvals.length ? <None>Nothing has been sent to this client for approval{branch ? ' for this branch' : ''}.</None> : <ul>{approvals.map(a => <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-border py-2.5 last:border-0">
              <span className="min-w-0"><Link href={`/projects/${a.project_id}`} className="font-medium hover:text-primary">{a.name}</Link><small className="block text-label text-text-2">{a.project_name}{where(a.branch_id)}{a.revisions ? ` · ${plural(a.revisions, 'revision')}` : ''}</small></span>
              {a.status === 'done' ? <StatusChip tone="success">Approved{a.approved_by_client ? ` by ${a.approved_by_client}` : ''}</StatusChip> : <StatusChip tone="warning">Waiting{a.due_date ? `, due ${shortDate(dayOf(a.due_date))}` : ''}</StatusChip>}</li>)}</ul>}
          </Panel>

          <Panel id="changes" title="Change requests" actions={access.manage ? <PanelLink href="/delivery">Delivery</PanelLink> : undefined}>
            {!data.changes?.length ? <None>No change requests.</None> : <ul>{data.changes.map(c => <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-border py-2.5 last:border-0"><span className="min-w-0">{c.project_id ? <Link href={`/projects/${c.project_id}`} className="font-medium hover:text-primary">{c.title}</Link> : <b className="font-medium">{c.title}</b>}<small className="block text-label text-text-2">Asked {shortDate(dayOf(c.created_at))}</small></span><StatusChip tone={c.decision === 'accepted' ? 'success' : c.decision === 'pending' ? 'warning' : 'neutral'}>{words(c.decision)}</StatusChip></li>)}</ul>}
          </Panel>

          <Panel id="meetings" title="Meetings and action items">
            {!data.meetings?.length ? <None>No meeting notes for this client.</None> : <ul>{data.meetings.map(m => <li key={m.id} className="border-b border-border py-3 last:border-0">
              <Link href={`/meetings/${m.id}`} className="font-medium hover:text-primary">{m.title}</Link><small className="ml-2 text-label text-text-2">{shortDate(dayOf(m.created_at))}</small>
              {m.summary && <p className="mt-1 text-text-2">{m.summary}</p>}
              {m.actions.length > 0 && <ul className="mt-1.5">{m.actions.map(a => <li key={a.id}><button type="button" className="min-h-8 text-left hover:text-primary" onClick={() => openTask(a.id)}>{a.title} <span className="text-label text-text-2">({STATUS_LABELS[a.status as keyof typeof STATUS_LABELS]})</span></button></li>)}</ul>}
            </li>)}</ul>}
          </Panel>
          <ClientAccounts clientId={id} manage={access.manage} />
          {marketer && <ClientMarketing clientId={id} />}
        </div>}

        <aside className={access.operational ? 'ws-aside' : 'grid max-w-3xl gap-[18px]'} aria-label="Client details">
          {billing && <Panel id="billing" title="Billing" actions={<PanelLink href="/finance">Finance</PanelLink>}>
            <p className="ws-fig"><b>{inr(billing.monthly_retainer_inr)}</b> monthly retainer</p>
            {!billing.invoices.length ? <p className="mt-2 text-text-2">No invoices recorded.</p> : <div className="ws-kv mt-2">{billing.invoices.map(i => <div key={i.id}><span>{i.invoice_number}<small className="block text-text-2">{i.due_date ? `Due ${shortDate(dayOf(i.due_date))}` : 'No due date'}</small></span><span className="tabular text-right">{inr(i.amount_inr)}<small className={`block ${i.late ? 'text-error' : i.status === 'paid' ? 'text-success' : 'text-text-2'}`}>{i.late ? 'Overdue' : i.trust && i.trust !== 'checked' && i.status !== 'paid' ? 'Not checked lately' : words(i.status)}</small></span></div>)}</div>}
          </Panel>}
          {contact && <Panel id="contact" title="Contact"><div className="ws-kv">{([['Name', contact.name], ['Email', contact.email], ['Phone', contact.phone], ['Client since', client.contract_start_date ? shortDate(dayOf(client.contract_start_date)) : null]] as const).map(([l, v]) => <div key={l}><span className="text-text-2">{l}</span><span className="min-w-0 text-right [overflow-wrap:anywhere]">{v || <span className="text-text-2">Not recorded</span>}</span></div>)}</div></Panel>}
          {access.operational && <>
            <Panel id="branches" title="Branches" actions={access.manage ? <button type="button" className="link-btn" onClick={() => setEditing('new')}>Add</button> : undefined}>
              {!branches.length ? <None>One location. Add branches only if this client has several.</None> : <ul>{branches.map(b => <li key={b.id} className="flex items-start justify-between gap-2 border-b border-border py-2.5 last:border-0"><span className="min-w-0 [overflow-wrap:anywhere]"><b className="font-medium">{b.name}</b>{!b.is_active && ' (closed)'}<small className="block text-label text-text-2">{[b.city, b.contact_name, b.contact_phone].filter(Boolean).join(' · ')}</small></span>{access.manage && <button type="button" className="link-btn" onClick={() => setEditing(b)} aria-label={`Edit ${b.name}`}>Edit</button>}</li>)}</ul>}
            </Panel>
            <Panel id="team" title="Team">{!data.team?.length ? <None>Nobody is assigned yet.</None> : <div className="ws-kv">{data.team.map(t => <div key={t.id}><span>{t.name}</span><span className="text-right text-text-2">{t.functions.map(f => (f === 'account_owner' && data.owners && data.owners.primary?.id !== t.id ? 'Account owner, not confirmed' : ASSIGNMENT_FUNCTION_LABEL[f] ?? words(f))).join(', ')}</span></div>)}</div>}</Panel>
            <Panel id="deliverables" title="Monthly deliverables">
              {!data.deliverables?.length ? <None>No agreed monthly quantities are recorded.</None> : <div className="ws-kv">{data.deliverables.map(d => <div key={d.id}><span>{d.deliverable_name}{d.branch_name && <small className="block text-label text-text-2">{d.branch_name}</small>}</span><span className="tabular text-right text-text-2">{d.quantity_per_month != null ? `${d.quantity_per_month} ${d.unit ?? ''}` : 'Quantity not set'}</span></div>)}</div>}
              {!!data.content?.length && <p className="mt-3 text-label text-text-2">Content planned this month: {data.content.map(c => `${c.n} ${words(c.stage).toLowerCase()}`).join(', ')}.</p>}
            </Panel>
            {integrations && <Panel id="integrations" title="Connected accounts"><div className="ws-kv">
              {([['Social', integrations.social.map(s => s.account_label || s.platform)], ['Code', integrations.repositories.map(r => r.repo_name)], ['Ads', integrations.ad_accounts.map(a => a.label)]] as [string, string[]][]).map(([l, v]) => <div key={l}><span className="text-text-2">{l}</span><span className="min-w-0 text-right [overflow-wrap:anywhere]">{v.length ? v.join(', ') : <span className="text-text-2">Not connected</span>}</span></div>)}
            </div></Panel>}
          </>}
        </aside>
      </div>

      {access.manage && raw.data && <div className="mt-[18px] grid gap-[18px]">
        <EngagementPanel client={raw.data} canEdit={leadership} onChanged={refresh} />
        <ClientAccessPanel client={raw.data} canEdit={leadership} onChanged={refresh} />
      </div>}
      {editing && <BranchDialog clientId={id} branch={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} onSaved={reload} />}
      {adding && <NewTaskModal isOpen onClose={() => { setAdding(false); reload(); }} defaultClientId={id} />}
    </div>
  );
}
