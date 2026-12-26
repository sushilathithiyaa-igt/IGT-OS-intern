'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ExternalLink, FileText, KeyRound, SearchX, User } from 'lucide-react';
import { useApp } from '@/contexts/AppContext';
import { useAuth } from '@/contexts/AuthContext';
import { api } from '@/lib/adminApi';
import { useApi } from '@/lib/useApi';
import type { CoverNeed, OwnedClient } from '@/lib/ownership';
import { Client, isOverdue } from '@/lib/data';
import { ENGAGEMENT_ORDER, ENGAGEMENT_TONE, engagementOf, isActiveWorkloadClient } from '@/lib/clientEngagement';
import PageHeader from '@/components/ui/PageHeader';
import KpiCard from '@/components/ui/KpiCard';
import StatusChip from '@/components/ui/StatusChip';
import ProvenanceBadge from '@/components/ui/ProvenanceBadge';
import Tabs from '@/components/ui/Tabs';
import { FilterBar, SearchField, SelectField } from '@/components/ui/Field';

const formatINR = (amount: number) => '₹' + amount.toLocaleString('en-IN');
type SortKey = 'name' | 'retainer' | 'status';
const VIEWS = ['active', 'retainer', 'project', 'hold', 'historical', 'unclassified', 'fixture', 'archived', 'all', 'owner', 'cover', 'review'] as const;
type View = (typeof VIEWS)[number];

const ownerText = (o?: OwnedClient) => (!o ? 'Not shown' : <>{o.primary?.name ?? (o.required ? <b className="font-medium text-error">Owner needed</b> : 'Not set')}{o.gaps.includes('owner') && o.primary ? <b className="block font-medium text-error">has left: owner needed</b> : null}{o.gaps.includes('backup') && !o.gaps.includes('owner') ? <span className="block text-meta text-warning">Backup needed</span> : o.backup ? <span className="block text-meta">Backup {o.backup.name}</span> : null}</>);
const inView = (c: Client, v: View) => {
  const e = engagementOf(c);
  switch (v) {
    case 'active': return e === 'Active Retainer' || e === 'Active Project';
    case 'retainer': return e === 'Active Retainer';
    case 'project': return e === 'Active Project';
    case 'hold': return e === 'On Hold';
    case 'historical': return e === 'Completed / Historical';
    case 'unclassified': return e === 'Unclassified' && !c.isTestFixture;
    case 'fixture': return !!c.isTestFixture;
    default: return !c.isTestFixture; // 'all' = every real client; fictional test fixtures have their own tab
  }
};

export default function ClientsPage() { return <Suspense fallback={null}><Clients /></Suspense>; }
function Clients() {
  const { state } = useApp();
  const { clients, tasks } = state;
  const wanted = useSearchParams().get('view'), [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('name');
  const [view, setView] = useState<View>(() => (VIEWS.find(v => v === wanted) ?? 'active')); // default = confirmed active engagements only
  const { user } = useAuth();
  const isStaff = !!user && ['admin', 'ops', 'super_admin'].includes(user.role);
  const owned = useApi<{ today: string; clients: OwnedClient[]; cover: CoverNeed[] }>(isStaff ? '/api/ownership' : null).data; // owners are for leadership and operations
  const owners = useMemo(() => new Map((owned?.clients ?? []).map(c => [c.id, c])), [owned]);
  const needs = useMemo(() => ({
    owner: new Set((owned?.clients ?? []).filter(c => c.gaps.length).map(c => c.id)), cover: new Set((owned?.cover ?? []).filter(c => !c.settled).map(c => c.clientId)),
    review: new Set((owned?.clients ?? []).filter(c => c.required && c.nextReviewOn && c.nextReviewOn < owned!.today).map(c => c.id)),
  } as Record<string, Set<string>>), [owned]);
  const [archived, setArchived] = useState<Client[] | null>(null); // loaded on demand: archived clients are not part of the default data set
  useEffect(() => {
    if (view !== 'archived' || !isStaff) return;
    api<any[]>('/api/clients?includeArchived=true').then(rows => setArchived(rows.filter(r => r.archived_at).map(r => ({
      id: r.id, code: (r.short_code || '').toUpperCase(), name: r.name, category: r.category || 'other', monthlyRetainerINR: Number(r.monthly_retainer_inr || 0), agencyFeeINR: 0,
      contractStatus: r.contract_status || 'active', primaryContact: r.primary_contact_name || '', notes: '', color: r.color_hex || undefined,
      engagementStatus: r.engagement_status ?? null, services: r.services || undefined, serviceScopeReview: !!r.service_scope_review_required, assignmentReview: !!r.assignment_review_required,
      sourceReference: r.source_reference || undefined, engagementConfirmedOn: r.engagement_confirmed_on ? String(r.engagement_confirmed_on).slice(0, 10) : undefined, archivedAt: r.archived_at,
    } as unknown as Client)))).catch(() => setArchived([]));
  }, [view, isStaff]);

  const counts = useMemo(() => {
    const by = (v: View) => clients.filter(c => inView(c, v)).length;
    return { active: by('active'), retainer: by('retainer'), project: by('project'), hold: by('hold'), historical: by('historical'), unclassified: by('unclassified'), fixture: by('fixture'), all: by('all') };
  }, [clients]);
  const confirmed = counts.retainer + counts.project + counts.hold + counts.historical; // clients with a user-confirmed status

  const activeRetainerSum = useMemo(() => clients.filter(c => isActiveWorkloadClient(c) && c.engagementStatus).reduce((a, c) => a + c.monthlyRetainerINR, 0), [clients]);
  const withAmount = clients.filter(c => isActiveWorkloadClient(c) && c.engagementStatus && c.monthlyRetainerINR > 0).length;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = (view === 'archived' ? archived ?? [] : clients).filter(c => (view === 'archived' || (needs[view] ? !c.isTestFixture && needs[view].has(c.id) : inView(c, view))) && (!q || c.name.toLowerCase().includes(q) || (c.services || []).some(s => s.toLowerCase().includes(q))));
    list.sort((a, b) => {
      if (sortKey === 'retainer') return b.monthlyRetainerINR - a.monthlyRetainerINR || a.name.localeCompare(b.name);
      if (sortKey === 'status') return ENGAGEMENT_ORDER.indexOf(a.engagementStatus as never) - ENGAGEMENT_ORDER.indexOf(b.engagementStatus as never) || a.name.localeCompare(b.name);
      return a.name.localeCompare(b.name);
    });
    return list;
  }, [clients, archived, search, sortKey, view, needs]);

  const taskMap = useMemo(() => {
    const map: Record<string, { active: number; overdue: number }> = {};
    for (const c of clients) {
      const ct = tasks.filter(t => t.clientId === c.id);
      map[c.id] = { active: ct.filter(t => t.status !== 'done' && t.status !== 'cancelled').length, overdue: ct.filter(t => isOverdue(t)).length };
    }
    return map;
  }, [clients, tasks]);

  return (
    <div className="w-full max-w-[1600px] mx-auto pb-10 flex flex-col gap-4">
      <PageHeader
        title="Clients"
        subtitle="Engagement status confirmed by leadership on 20 October 2026. On-hold and historical clients stay on record but are left out of default workload metrics and new task allocation."
        meta={<><ProvenanceBadge kind="VALIDATED MANUAL IMPORT" note="Statuses: explicit user confirmation, 2026-10-20. Services: preserved from reviewed historical material, scope pending verification. Owners: confirmed by leadership on each client page." /><span>Client master 2026-10-20 · {confirmed} confirmed of {clients.length} clients</span></>}
      />

      {isStaff && <Link href="/clients/access" className="btn-secondary w-fit"><KeyRound aria-hidden className="h-4 w-4" />Access register</Link>}

      <section aria-label="Engagement summary" className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        <KpiCard label="Active retainers" value={counts.retainer} hint="monthly engagements" tone="primary" source="Client master: Active Retainer" />
        <KpiCard label="Active projects" value={counts.project} hint="milestone-based" tone="info" source="Client master: Active Project" />
        <KpiCard label="On hold" value={counts.hold} hint="no automatic allocation" tone="warning" source="Client master: On Hold" />
        <KpiCard label="Completed / historical" value={counts.historical} hint="archive kept" tone="neutral" source="Client master: Completed / Historical" />
        <KpiCard label="Confirmed total" value={confirmed} hint="8 + 4 + 3 + 7 in the master" source="All clients with a user-confirmed status" />
        <KpiCard label="Active retainer amounts" value={withAmount ? formatINR(activeRetainerSum) : null} hint={`${withAmount} of ${counts.active} active clients have an amount`} source="Recorded monthly retainer where entered; never inferred" />
      </section>

      <div className="flex flex-wrap items-end justify-between gap-3">
        <Tabs label="Client engagement" value={view} onChange={v => setView(v as View)} tabs={[
          { key: 'active', label: 'Active', count: counts.active }, { key: 'retainer', label: 'Retainers', count: counts.retainer }, { key: 'project', label: 'Projects', count: counts.project },
          { key: 'hold', label: 'On hold', count: counts.hold }, { key: 'historical', label: 'Historical', count: counts.historical },
          { key: 'unclassified', label: 'Unclassified', count: counts.unclassified }, { key: 'all', label: 'All', count: counts.all },
          ...(counts.fixture > 0 ? [{ key: 'fixture', label: 'Test fixtures', count: counts.fixture }] : []),
          ...(owned ? [{ key: 'owner', label: 'Owner or backup needed', count: needs.owner.size }, ...(needs.cover.size || view === 'cover' ? [{ key: 'cover', label: 'Cover needed', count: needs.cover.size }] : []), ...(needs.review.size || view === 'review' ? [{ key: 'review', label: 'Review due', count: needs.review.size }] : [])] : []),
          ...(isStaff ? [{ key: 'archived', label: 'Archived', count: archived?.length }] : []),
        ]} />
      </div>
      {view === 'unclassified' && <p className="text-meta text-[var(--c-text-3)] -mt-2">Not in the client master (records that predate it). No status has been inferred for them.</p>}
      {view === 'fixture' && <p className="text-meta text-[var(--c-text-3)] -mt-2">Fictional automated-test clients. They are excluded from CEO statistics, workload and the attention queue.</p>}
      {view === 'archived' && <p className="text-meta text-[var(--c-text-3)] -mt-2">Archived by leadership. Hidden from default lists and new work; tasks, history and audit records are kept. Open a client to restore it.</p>}

      <FilterBar>
        <SearchField label="Search" value={search} onChange={setSearch} placeholder="Client or service" />
        <SelectField label="Sort by" value={sortKey} onChange={v => setSortKey(v as SortKey)}>
          <option value="name">Name</option><option value="status">Status</option><option value="retainer">Retainer</option>
        </SelectField>
      </FilterBar>

      {filtered.length === 0 && (
        <div role="status" className="text-center py-16 px-8 text-[var(--c-text-2)]">
          <SearchX className="w-10 h-10 mx-auto mb-3" aria-hidden />
          <p className="text-panel font-semibold">No clients here</p>
          <p className="text-body mt-1">Try another status tab or a different search.</p>
        </div>
      )}

      <ul className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-4">
        {filtered.map(client => {
          const e = engagementOf(client);
          const { active, overdue } = taskMap[client.id] ?? { active: 0, overdue: 0 };
          const services = client.services || [];
          const dimmed = e === 'On Hold' || e === 'Completed / Historical';
          return (
            <li key={client.id} id={`client-card-${client.id}`} className="kpi-card flex flex-col gap-3 p-4 md:p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <Link href={`/clients/${client.id}`} className="block font-heading text-panel font-semibold text-[var(--c-text)] hover:text-[var(--c-primary)] truncate" title={client.name}>{client.name}</Link>
                  <p className="text-meta text-[var(--c-text-3)]">{client.code} · {client.category}</p>
                </div>
                <span className="shrink-0" data-testid="engagement-status"><StatusChip tone={ENGAGEMENT_TONE[e]} title={e === 'Unclassified' ? 'Not in the client master' : `Confirmed ${client.engagementConfirmedOn ?? ''}`}>{e}</StatusChip></span>
              </div>

              {services.length > 0 && (
                <div>
                  <ul aria-label="Services" className="flex flex-wrap gap-1.5">
                    {services.slice(0, 4).map(s => <li key={s} className="rounded-[var(--radius-chip)] bg-[var(--c-surface-2)] px-2 py-0.5 text-meta text-[var(--c-text-2)]">{s}</li>)}
                    {services.length > 4 && <li className="px-1 py-0.5 text-meta text-[var(--c-text-3)]" title={services.slice(4).join(', ')}>+{services.length - 4} more</li>}
                  </ul>
                  {client.serviceScopeReview && <p className="mt-1.5 text-meta text-[var(--c-warning)]">Scope pending verification: quantities and current deliverables are not confirmed.</p>}
                </div>
              )}

              <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-label">
                <div><dt className="text-meta text-[var(--c-text-3)]">Owner</dt><dd className="text-[var(--c-text-2)]">{ownerText(owners.get(client.id))}</dd></div>
                <div><dt className="text-meta text-[var(--c-text-3)]">Retainer</dt><dd className="tabular text-[var(--c-text)]">{client.monthlyRetainerINR > 0 ? formatINR(client.monthlyRetainerINR) : '—'}</dd></div>
                <div><dt className="text-meta text-[var(--c-text-3)]">Open tasks</dt><dd className="tabular text-[var(--c-text)]">{active}</dd></div>
                <div><dt className="text-meta text-[var(--c-text-3)]">Overdue</dt><dd className="tabular" style={{ color: overdue > 0 ? 'var(--c-error)' : 'var(--c-text)' }}>{overdue}</dd></div>
              </dl>

              {client.primaryContact && <p className="flex items-center gap-2 text-label text-[var(--c-text-2)]"><User className="w-4 h-4 text-[var(--c-text-3)]" aria-hidden />{client.primaryContact}</p>}
              {dimmed && <p className="text-meta text-[var(--c-text-3)]">{e === 'On Hold' ? 'No new recurring work without reactivation.' : 'Archive preserved; no new current tasks.'}</p>}

              <div className="mt-auto flex items-center justify-between gap-2 pt-1">
                <Link href={`/clients/${client.id}`} className="btn-outlined h-9"><ExternalLink className="w-4 h-4" aria-hidden />Open</Link>
                {client.sourceReference && <a href={client.sourceReference} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-label font-medium text-[var(--c-primary)] hover:underline"><FileText className="w-4 h-4" aria-hidden />Source document</a>}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
