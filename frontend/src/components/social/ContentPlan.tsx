'use client';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '@/contexts/AppContext';
import { useAuth } from '@/contexts/AuthContext';
import { isActiveWorkloadClient, selectableClients, canReceiveNewTasks } from '@/lib/clientEngagement';
import {
  fetchWindow, kpis, PLATFORM, PLATFORMS, STAGE, STAGE_ORDER, CONTENT_TYPES, CONTENT_TYPE_LABEL, CONTENT_CHANGED, addDays, addMonths, dayLabel, daysBetween, daysIn, mondayOf, monthLabel, monthOf, openContent,
  type ContentItem, type ContentWindow, type Platform, type Stage,
} from '@/lib/content';
import KpiCard from '@/components/ui/KpiCard';
import Panel from '@/components/ui/Panel';
import Tabs from '@/components/ui/Tabs';
import ProvenanceBadge from '@/components/ui/ProvenanceBadge';
import { FilterBar, SearchField, SelectField } from '@/components/ui/Field';
import ContentHeatmap from './ContentHeatmap';
import { AgendaList, CalendarGrid, Pipeline } from './ContentCalendar';
import { CreateDialog, PostPicker } from './ContentDialogs';
import { usePlanPeople } from './usePlanPeople';
import { AlertChip, Glyph, PlatformTags, WhereChips } from './ContentBits';

type Range = 'next30' | 'month' | 'week';

const daysCount = (from: string, to: string) => daysBetween(from, to) + 1;

// Social Media command centre: one persisted 30-day content plan for every client. Everything shown is a record somebody entered in IGT OS;
// nothing is read from or posted to a social platform, and "Published" always means a person confirmed it.
export default function ContentPlan({ initialClient = 'all' }: { initialClient?: string }) {
  const { state } = useApp();
  const { user } = useAuth();
  const [win, setWin] = useState<ContentWindow | null>(null);
  const [error, setError] = useState<{ msg: string; status?: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [client, setClient] = useState(initialClient); const [platform, setPlatform] = useState('all'); const [stage, setStage] = useState('all');
  const [branch, setBranch] = useState('all'); const [format, setFormat] = useState('all'); const [person, setPerson] = useState('all');
  const [range, setRange] = useState<Range>('next30'); const [anchor, setAnchor] = useState(''); // any day inside the month or week shown
  const [q, setQ] = useState(''); const [inactive, setInactive] = useState(false);
  const [view, setView] = useState<'calendar' | 'list' | 'pipeline'>('calendar');
  const [picker, setPicker] = useState<{ title: string; items: ContentItem[] } | null>(null);
  const [creating, setCreating] = useState(false);
  const [toast, setToast] = useState('');

  const today = win?.today ?? '';
  const from = range === 'next30' || !anchor ? undefined : range === 'month' ? `${monthOf(anchor)}-01` : mondayOf(anchor), days = range === 'next30' || !anchor ? 30 : range === 'month' ? daysIn(monthOf(anchor)) : 7;
  const turn = useRef(0);
  const load = useCallback(async () => {
    const mine = ++turn.current; // only the newest answer counts, so quick clicks through the months cannot show an older one
    try { const w = await fetchWindow(from, from && addDays(from, days - 1)); if (mine === turn.current) { setWin(w); setError(null); } }
    catch (e: any) { if (mine === turn.current) setError({ msg: e.message, status: e.status }); }
    finally { if (mine === turn.current) setLoading(false); }
  }, [from, days]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { window.addEventListener(CONTENT_CHANGED, load); return () => window.removeEventListener(CONTENT_CHANGED, load); }, [load]);
  useEffect(() => { if (typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches) setView('list'); }, []);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(''), 4000); return () => clearTimeout(t); }, [toast]);

  const { people, makers } = usePlanPeople();
  const pickRange = (r: Range) => { setRange(r); setAnchor(r === 'next30' ? '' : today); };
  const move = (n: number) => setAnchor(a => (range === 'month' ? `${addMonths(monthOf(a), n)}-01` : addDays(mondayOf(a), 7 * n)));

  const items = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (win?.items ?? []).filter(i => {
      if (win && win.from > win.today && i.plannedDate < win.from) return false; // looking ahead: this month's open posts are not "earlier, still open" yet
      if (client !== 'all' && i.clientId !== client) return false;
      if (branch !== 'all' && i.branchId !== branch) return false;
      if (format !== 'all' && i.contentType !== format) return false;
      if (person !== 'all' && ![i.writerId, i.shooterId, i.creatorId, i.approverId, i.publisherId].includes(person)) return false;
      if (platform !== 'all' && !i.publications.some(p => p.platform === platform)) return false;
      if (stage === 'all' ? i.stage === 'cancelled' : i.stage !== stage) return false;
      if (!inactive && (i.engagementStatus === 'On Hold' || i.engagementStatus === 'Completed / Historical')) return false;
      if (needle && !`${i.title} ${i.clientName}`.toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [win, client, branch, platform, format, person, stage, q, inactive]);

  // Heatmap rows: every client the user can plan for (so a client with NOTHING planned is visible as a gap), plus any client that has a visible post.
  const heatClients = useMemo(() => {
    const rows = new Map<string, { id: string; name: string; code: string | null }>();
    for (const c of selectableClients(state.clients, user)) {
      if (client !== 'all' && c.id !== client) continue;
      if (!inactive && !isActiveWorkloadClient(c)) continue;
      if (c.archivedAt) continue;
      rows.set(c.id, { id: c.id, name: c.name, code: c.code || null });
    }
    for (const i of items) if (!rows.has(i.clientId)) rows.set(i.clientId, { id: i.clientId, name: i.clientName, code: i.clientCode });
    return [...rows.values()];
  }, [state.clients, user, client, inactive, items]);

  const branches = useMemo(() => [...new Map((win?.items ?? []).filter(i => i.branchId && (client === 'all' || i.clientId === client)).map(i => [i.branchId!, client === 'all' ? `${i.clientName}, ${i.branchName}` : i.branchName!])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [win, client]);
  const k = useMemo(() => kpis(items), [items]);
  const attention = useMemo(() => items.filter(i => i.alert).sort((a, b) => (a.alert === 'at_risk' ? 1 : 0) - (b.alert === 'at_risk' ? 1 : 0) || a.plannedDate.localeCompare(b.plannedDate)), [items]);
  const filtersActive = client !== 'all' || branch !== 'all' || platform !== 'all' || format !== 'all' || person !== 'all' || stage !== 'all' || !!q || inactive;
  const createClients = useMemo(() => selectableClients(state.clients, user).filter(c => !c.archivedAt && canReceiveNewTasks(c) && (isActiveWorkloadClient(c) || c.engagementStatus === 'On Hold')).map(c => ({ id: c.id, name: c.name })), [state.clients, user]);

  const open = (i: ContentItem) => openContent(i.id);
  const openCell = (list: ContentItem[], title: string) => (list.length === 1 ? open(list[0]) : setPicker({ title, items: list }));

  if (loading) return <div aria-busy="true" role="status" className="py-16 text-center text-body text-[var(--c-text-2)]">Loading the content plan…</div>;
  if (error) {
    return (
      <div role="alert" className="kpi-card flex flex-col items-start gap-3 p-5">
        <p className="font-heading text-panel font-semibold text-[var(--c-text)]">{error.status === 403 ? 'You do not have access to the content plan' : 'The content plan could not be loaded'}</p>
        <p className="text-body text-[var(--c-text-2)]">{error.status === 403 ? 'Ask an administrator to grant you the Social page.' : error.msg}</p>
        {error.status !== 403 && <button className="btn-outlined h-9" onClick={() => { setLoading(true); load(); }}>Try again</button>}
      </div>
    );
  }
  const w = win!, span = daysCount(w.from, w.to), label = range === 'month' ? monthLabel(monthOf(w.from)) : range === 'week' ? `${dayLabel(w.from)} to ${dayLabel(w.to)}` : `Next ${span} days`;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-meta text-[var(--c-text-2)]">
          <ProvenanceBadge kind="DATABASE" note={w.provenance.note} />
          <span>{range === 'next30' ? `${label} from ${dayLabel(w.today)}` : label} (IST). “Published” is confirmed by a person; no social platform is connected.</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="seg" role="group" aria-label="Dates shown">{([['next30', 'Next 30 days'], ['month', 'Month'], ['week', 'Week']] as [Range, string][]).map(([r, t]) => <button key={r} type="button" aria-pressed={range === r} onClick={() => pickRange(r)}>{t}</button>)}</div>
          {range !== 'next30' && <div className="flex items-center gap-1"><button type="button" className="icon-btn" aria-label={`Previous ${range}`} onClick={() => move(-1)}><Glyph name="chevron_left" size={20} /></button>
            <span aria-live="polite" className="min-w-[8.5rem] text-center text-label font-medium">{label}</span><button type="button" className="icon-btn" aria-label={`Next ${range}`} onClick={() => move(1)}><Glyph name="chevron_right" size={20} /></button></div>}
          <button className="btn-primary h-9" onClick={() => setCreating(true)}><Glyph name="add" size={18} />Add content</button>
        </div>
      </div>

      <section aria-label="Content status summary" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <KpiCard label="Planned" value={k.planned} hint="not started" tone="neutral" source="Posts at stage Planned" />
        <KpiCard label="In production" value={k.inProduction} hint={k.changesRequested ? `${k.changesRequested} sent back` : 'being made'} tone="info" source="In production + Changes requested" />
        <KpiCard label="Awaiting approval" value={k.awaitingApproval} hint="waiting for sign-off" tone="warning" source="Posts at stage Awaiting approval" />
        <KpiCard label="Ready to go" value={k.approved + k.scheduled} hint={`${k.approved} approved · ${k.scheduled} scheduled`} tone="primary" source="Approved + Scheduled (a time set is not proof of publication)" />
        <KpiCard label="Published" value={k.published} hint="confirmed live by a person" tone="success" source="Posts manually confirmed as published" />
        <KpiCard label="Needs attention" value={k.attention} hint={k.attention ? [[k.missed, 'missed'], [k.late, 'late'], [k.unconfirmed, 'not confirmed live'], [k.atRisk, 'at risk']].filter(([n]) => n).map(([n, t]) => `${n} ${t}`).join(' · ') : 'nothing missed or late'} tone={k.attention ? 'danger' : 'success'} source="Missed, late in production, scheduled-but-unconfirmed, or due within 2 days and not approved" />
      </section>

      {attention.length > 0 && (
        <Panel id="attention" title="Needs attention" subtitle="Missed, late, not confirmed live, or due soon and not approved - oldest first" bodyClassName="p-2 md:p-3">
          <ul className="flex flex-col">
            {attention.slice(0, 6).map(i => (
              <li key={i.id}>
                <button type="button" onClick={() => open(i)} className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-[var(--radius-control)] px-3 py-2 text-left hover:bg-[var(--c-hover)]">
                  <AlertChip alert={i.alert} /><PlatformTags item={i} />
                  <span className="min-w-0 flex-1 basis-48 truncate text-body font-medium text-[var(--c-text)]">{i.title}<span className="font-normal text-[var(--c-text-3)]"> · {i.clientName}</span></span>
                  <span className="text-meta tabular text-[var(--c-text-2)]">{dayLabel(i.plannedDate)}</span><WhereChips item={i} />
                </button>
              </li>))}
          </ul>
          {attention.length > 6 && <p className="px-3 pb-1 pt-2 text-meta text-[var(--c-text-3)]">+{attention.length - 6} more in the calendar and list below.</p>}
        </Panel>)}

      <FilterBar active={filtersActive} onReset={() => { setClient('all'); setBranch('all'); setFormat('all'); setPerson('all'); setPlatform('all'); setStage('all'); setQ(''); setInactive(false); }}>
        <SelectField label="Client" value={client} onChange={v => { setClient(v); setBranch('all'); }}><option value="all">All clients</option>
          {selectableClients(state.clients, user).filter(c => !c.archivedAt && (inactive || isActiveWorkloadClient(c))).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</SelectField>
        {branches.length > 0 && <SelectField label="Branch" value={branch} onChange={setBranch}><option value="all">All branches</option>{branches.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</SelectField>}
        <SelectField label="Platform" value={platform} onChange={setPlatform}><option value="all">All platforms</option>{PLATFORMS.map(p => <option key={p} value={p}>{PLATFORM[p as Platform].label}</option>)}</SelectField>
        <SelectField label="Format" value={format} onChange={setFormat}><option value="all">All formats</option>{CONTENT_TYPES.map(t => <option key={t} value={t}>{CONTENT_TYPE_LABEL[t]}</option>)}</SelectField>
        <SelectField label="Person" value={person} onChange={setPerson}><option value="all">Everyone</option>{people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</SelectField>
        <SelectField label="Stage" value={stage} onChange={setStage}><option value="all">All stages</option>{STAGE_ORDER.map(s => <option key={s} value={s}>{STAGE[s as Stage].label}</option>)}</SelectField>
        <SearchField label="Search" value={q} onChange={setQ} placeholder="Title or client" />
        <label className="flex h-9 items-center gap-2 text-label text-[var(--c-text-2)]"><input type="checkbox" checked={inactive} onChange={e => setInactive(e.target.checked)} />Include on-hold and historical clients</label>
      </FilterBar>

      {!w.items.length && (
        <div className="kpi-card flex flex-col items-start gap-2 p-5">
          <p className="font-heading text-panel font-semibold text-[var(--c-text)]">Nothing is planned yet</p>
          <p className="text-body text-[var(--c-text-2)]">No posts are on the plan for {range === 'next30' ? `the next ${span} days` : label}. Add the first one, then move it through production and approval so the team can see what is ready.</p>
          <button className="btn-primary mt-1 h-9" onClick={() => setCreating(true)}><Glyph name="add" size={18} />Add the first post</button>
        </div>)}

      <Panel id="readiness" title={range === 'next30' ? '30-day readiness' : `Readiness, ${label}`} subtitle="Each square is the worst state of that client’s posts on that day - select one to open it">
        <ContentHeatmap clients={heatClients} items={items} from={w.from} days={span} today={w.today} onPick={openCell} />
      </Panel>

      <Panel id="calendar" title="Content calendar" subtitle="Select a post to see who is responsible, its approvals and revisions, links and full history"
        actions={<Tabs label="Calendar view" value={view} onChange={v => setView(v as typeof view)} tabs={[{ key: 'calendar', label: 'Calendar' }, { key: 'list', label: 'List' }, { key: 'pipeline', label: 'Pipeline' }]} />}
        bodyClassName="p-3 md:p-4">
        <div role="tabpanel" id={`panel-${view}`} aria-labelledby={`tab-${view}`}>
          {view === 'calendar' ? <CalendarGrid items={items} from={w.from} days={span} today={w.today} onOpen={open} /> : view === 'list' ? <AgendaList items={items} from={w.from} today={w.today} onOpen={open} /> : <Pipeline items={items} onOpen={open} />}
        </div>
      </Panel>

      {toast && <div role="status" className="fixed bottom-4 right-4 z-[var(--z-toast)] kpi-card animate-toast-slide px-4 py-3 text-label text-[var(--c-text)]">{toast}</div>}
      {creating && user && (
        <CreateDialog clients={createClients} people={people} makers={makers} defaultDate={w.from > w.today ? w.from : w.today} defaultClient={client} onClose={() => setCreating(false)}
          onCreated={i => { setCreating(false); setToast(`Added “${i.title}” for ${i.clientName}`); load(); }} />)}
      {picker && <PostPicker title={picker.title} items={picker.items} onClose={() => setPicker(null)} onOpen={i => { setPicker(null); open(i); }} />}
    </div>
  );
}
