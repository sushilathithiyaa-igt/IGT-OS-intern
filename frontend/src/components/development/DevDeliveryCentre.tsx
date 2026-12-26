'use client';

import { addDays, dayOf, daysBetween, isOverdue, localDay } from '@/lib/taskDates';
import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import OpenStages from '@/components/projects/OpenStages';
import { isStaffRole } from '@/lib/taskRights';
import { STATUS_LABELS } from '@/lib/data';
import { dueText, openTask } from '@/lib/format';
import { Check, Minus, X } from 'lucide-react';
import { useApp } from '@/contexts/AppContext';
import type { Task } from '@/lib/data';
import KpiCard from '@/components/ui/KpiCard';
import Panel from '@/components/ui/Panel';
import StatusChip, { ChipTone } from '@/components/ui/StatusChip';
import ProvenanceBadge from '@/components/ui/ProvenanceBadge';

const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';
const DEV_CATEGORIES = new Set(['web_development', 'whatsapp_automation']);
const OPEN = (s: string) => s !== 'done' && s !== 'cancelled';
const short = (s: string, o: Intl.DateTimeFormatOptions) => new Date(dayOf(s) + 'T00:00').toLocaleDateString('en-IN', o);

interface Project { id: string; name: string; client_id: string; client_name: string; status: string; lead_name: string | null; start_date: string | null; target_date: string | null; repo_url: string | null; tasks_total: number; tasks_done: number }
interface Blocker { id: string; task_id: string | null; title: string; reason: string; severity: string; owner_name: string | null; expected_resolution: string | null; next_action: string | null; client_name: string | null }
interface ChangeReq { id: string; project_id: string | null; title: string; priority: string }

const TAGS: Record<string, string> = { bug: 'Bug', qa: 'QA', change: 'Change', release: 'Release' };
const SEV: Record<string, ChipTone> = { critical: 'danger', high: 'danger', medium: 'warning', low: 'neutral' };
const PROJECT_STATUS: Record<string, { label: string; tone: ChipTone }> = {
  active: { label: 'Active', tone: 'primary' }, planned: { label: 'Planned', tone: 'neutral' }, on_hold: { label: 'On hold', tone: 'warning' }, completed: { label: 'Completed', tone: 'success' },
};

// Delivery evidence for development work. Every figure is derived from projects, tasks, blockers and change requests; nothing is estimated.
// Code-complete / tested / deployed are shown separately: tested is only what tasks record (review state, qa tag); deployed needs the GitHub integration.
export default function DevDeliveryCentre() {
  const { state } = useApp();
  const seesAll = isStaffRole(state.teamMembers.find(m => m.id === state.currentUserId)?.role);
  const [data, setData] = useState<{ projects: Project[]; blockers: Blocker[]; crs: ChangeReq[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [showDone, setShowDone] = useState(false);

  useEffect(() => {
    let live = true;
    const get = async (p: string) => { const r = await fetch(`${API}${p}`, { credentials: 'include' }); if (!r.ok) throw new Error(p); return r.json(); };
    Promise.all([get('/api/projects'), get('/api/delivery/blockers'), get('/api/delivery/change-requests?decision=pending')])
      .then(([projects, blockers, crs]) => { if (live) setData({ projects, blockers, crs }); }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, []);

  const today = localDay();
  const tasksByProject = useMemo(() => {
    const m = new Map<string, Task[]>();
    (state.tasks || []).forEach(t => { if (t.projectId) m.set(t.projectId, [...(m.get(t.projectId) ?? []), t]); });
    return m;
  }, [state.tasks]);

  const rows = useMemo(() => {
    if (!data) return [];
    const devProjects = data.projects.filter(p => p.repo_url || (tasksByProject.get(p.id) ?? []).some(t => DEV_CATEGORIES.has(t.category)));
    return devProjects.map(p => {
      const ts = (tasksByProject.get(p.id) ?? []).filter(t => t.status !== 'cancelled');
      const ids = new Set(ts.map(t => t.id));
      const done = ts.filter(t => t.status === 'done').length;
      const review = ts.filter(t => t.status === 'in_review').length;
      const overdue = ts.filter(t => isOverdue(t, today)).length;
      const qaTagged = ts.filter(t => (t.tags || []).includes('qa'));
      const blockers = data.blockers.filter(b => b.task_id && ids.has(b.task_id));
      const crs = data.crs.filter(c => c.project_id === p.id);
      const daysToTarget = p.target_date ? daysBetween(today, dayOf(p.target_date)) : null;
      return { p, ts, done, review, overdue, qaTagged, blockers, crs, daysToTarget, inProgress: ts.filter(t => t.status === 'in_progress').length, todo: ts.filter(t => t.status === 'todo' || t.status === 'paused' || t.status === 'rework').length, blocked: ts.filter(t => t.status === 'blocked').length };
    }).sort((a, b) => (a.p.status === 'active' ? 0 : 1) - (b.p.status === 'active' ? 0 : 1) || b.blockers.length - a.blockers.length);
  }, [data, tasksByProject, today]);

  const visible = rows.filter(r => showDone || r.p.status !== 'completed');
  const active = rows.filter(r => r.p.status === 'active');
  // Bugs, checks and change work are ordinary tasks carrying the tag the team already uses.
  const queue = visible.flatMap(r => r.ts.filter(t => OPEN(t.status)).map(t => ({ t, p: r.p, tag: (t.tags || []).find(x => TAGS[x]) }))).filter(x => x.tag).sort((a, b) => (dayOf(a.t.deadline) || '9').localeCompare(dayOf(b.t.deadline) || '9'));
  const allBlockers = visible.flatMap(r => r.blockers.map(b => ({ b, project: r.p })));

  // Next 6 weeks buckets for the timeline
  const weeks = Array.from({ length: 6 }, (_, i) => { const start = addDays(today, i * 7); return { start, end: addDays(start, 6) }; });

  if (failed) return <Panel title="Delivery centre"><p className="text-body text-[var(--c-error)]">Project and delivery data is unavailable right now. This is not an all-clear.</p></Panel>;
  if (!data) return <Panel title="Delivery centre"><p className="text-body text-[var(--c-text-2)]">Loading…</p></Panel>;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2 text-meta text-[var(--c-text-3)]">
        <ProvenanceBadge kind="DATABASE" note="Projects, tasks, blockers and change requests" />
        <span>Development projects = projects with a repository link or web/WhatsApp-automation tasks.{!seesAll && ' Task counts cover only the tasks you can see, so a project may hold more.'}</span>
        <ProvenanceBadge kind="ACCESS REQUIRED" note="Deployments need the GitHub integration" />
        <span>Deployment and test-run results are not connected; “tested” below is only what task review states record.</span>
      </div>

      <section aria-label="Delivery summary" className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        <KpiCard label="Active projects" value={active.length} hint={`of ${rows.length} dev projects`} tone="primary" href="/projects" />
        <KpiCard label="Open blockers" value={allBlockers.length} hint={allBlockers.some(x => x.b.severity === 'critical') ? 'includes critical' : 'none critical'} tone={allBlockers.length ? 'danger' : 'success'} href="/delivery" />
        <KpiCard label="Overdue tasks" value={visible.reduce((n, r) => n + r.overdue, 0)} hint="open, past deadline" tone={visible.some(r => r.overdue) ? 'danger' : 'success'} />
        <KpiCard label="In review" value={visible.reduce((n, r) => n + r.review, 0)} hint="awaiting review / QA" tone="warning" />
        <KpiCard label="Change requests" value={visible.reduce((n, r) => n + r.crs.length, 0)} hint="awaiting decision" tone={visible.some(r => r.crs.length) ? 'warning' : 'neutral'} href="/delivery" />
        <KpiCard label="Deployments" value={null} hint="GitHub not connected" source="Needs the GitHub integration (access required)" />
      </section>

      <Panel id="health" title="Project health" subtitle="Each card lists the facts behind its state" bodyClassName="p-4 md:p-5"
        actions={<label className="inline-flex items-center gap-2 text-meta"><input type="checkbox" checked={showDone} onChange={e => setShowDone(e.target.checked)} /> Show completed</label>}>
        {visible.length === 0 ? <p className="text-body text-[var(--c-text-2)]">No development projects yet.</p> : (
          <ul className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {visible.map(({ p, ts, done, review, overdue, blockers, crs, daysToTarget, inProgress, todo, blocked }) => {
              const tone: ChipTone = blockers.length || (daysToTarget !== null && daysToTarget < 0 && p.status === 'active') ? 'danger' : overdue || crs.length ? 'warning' : 'success';
              const total = ts.length || 1;
              const seg = [['Done', done, 'var(--c-success)'], ['In review', review, 'var(--c-amber)'], ['In progress', inProgress, 'var(--c-info)'], ['Blocked', blocked, 'var(--c-error)'], ['To do', todo, 'var(--c-border-strong)']] as const;
              return (
                <li key={p.id} className="rounded-[var(--radius-card)] border border-[var(--c-border)] bg-[var(--c-surface)] p-4 flex flex-col gap-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <Link href={`/projects/${p.id}`} className="block font-heading text-panel font-semibold text-[var(--c-text)] hover:text-[var(--c-primary)] truncate">{p.name}</Link>
                      <p className="text-meta text-[var(--c-text-3)] truncate">{p.client_name} · Lead {p.lead_name ?? 'unassigned'}</p>
                    </div>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <StatusChip tone={PROJECT_STATUS[p.status]?.tone ?? 'neutral'}>{PROJECT_STATUS[p.status]?.label ?? p.status}</StatusChip>
                      {p.status === 'active' && <StatusChip tone={tone}>{tone === 'success' ? 'On track' : tone === 'warning' ? 'Needs attention' : 'At risk'}</StatusChip>}
                    </div>
                  </div>

                  {ts.length === 0 ? <p className="text-label text-[var(--c-text-2)]">No tasks linked yet, so progress cannot be shown.</p> : (
                    <div>
                      <div role="img" aria-label={seg.map(([l, n]) => `${l} ${n}`).join(', ')} className="flex h-2.5 w-full overflow-hidden rounded-full bg-[var(--c-surface-2)]">
                        {seg.map(([l, n, c]) => n ? <span key={l} style={{ width: `${(n / total) * 100}%`, background: c }} title={`${l}: ${n}`} /> : null)}
                      </div>
                      <p className="mt-1.5 text-meta text-[var(--c-text-2)] tabular">{seg.filter(s => s[1]).map(([l, n]) => `${n} ${l.toLowerCase()}`).join(' · ')} <span className="text-[var(--c-text-3)]">of {ts.length} tasks</span></p>
                    </div>
                  )}

                  <dl className="grid grid-cols-3 gap-2 text-label">
                    <div><dt className="text-meta text-[var(--c-text-3)]">Code complete</dt><dd className="font-medium tabular text-[var(--c-text)]">{done} / {ts.length}</dd></div>
                    <div><dt className="text-meta text-[var(--c-text-3)]">Tested</dt><dd className="font-medium text-[var(--c-text)]">{p.status === 'completed' ? 'n/a' : review ? `${review} in review` : 'No gate recorded'}</dd></div>
                    <div><dt className="text-meta text-[var(--c-text-3)]">Deployed</dt><dd className="font-medium text-[var(--c-text-3)]">Not tracked</dd></div>
                  </dl>

                  <p className="text-meta text-[var(--c-text-2)] tabular border-t border-[var(--c-border)] pt-2">
                    {daysToTarget === null ? 'No target date' : daysToTarget < 0 ? <span className="text-[var(--c-error)] font-medium">{-daysToTarget} days past target ({short(p.target_date!, { day: 'numeric', month: 'short' })})</span> : `Target ${short(p.target_date!, { day: 'numeric', month: 'short' })} · ${daysToTarget} days left`}
                    {overdue ? <> · <span className="text-[var(--c-error)] font-medium">{overdue} overdue</span></> : null}
                    {blockers.length ? <> · <span className="text-[var(--c-error)] font-medium">{blockers.length} blocker{blockers.length > 1 ? 's' : ''}</span></> : null}
                    {crs.length ? <> · {crs.length} change request{crs.length > 1 ? 's' : ''} pending</> : null}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <OpenStages workflow="website" title="Milestones, approvals and releases" />
        <Panel id="queue" title="Bugs, QA and change work" subtitle="Open tasks tagged bug, qa, change or release">
          {!queue.length ? <p className="text-text-2">Nothing open.</p> : <ul>{queue.map(({ t, p, tag }) => <li key={t.id} className="border-b border-border last:border-0"><button type="button" onClick={() => openTask(t.id)} className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 py-2.5 text-left hover:text-primary">
            <span className="min-w-0 [overflow-wrap:anywhere]"><b className="font-medium">{t.title}</b><small className="block text-label text-text-2">{TAGS[tag!]} · {STATUS_LABELS[t.status]} · {p.name}</small></span><span className={`text-label ${isOverdue(t, today) ? 'text-error' : 'text-text-2'}`}>{dueText(dayOf(t.deadline), today)}</span></button></li>)}</ul>}
        </Panel>
      </div>

      <Panel id="timeline" title="Delivery timeline" subtitle="Tasks due per week for the next 6 weeks · ◆ marks a project target date" bodyClassName="p-0">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left">
            <thead><tr className="text-meta text-[var(--c-text-3)] border-b border-[var(--c-border)]">
              <th scope="col" className="px-5 py-2.5 font-medium">Project</th>
              {weeks.map((w, i) => <th key={w.start} scope="col" className="px-3 py-2.5 font-medium text-center whitespace-nowrap">{i === 0 ? 'This week' : short(w.start, { day: 'numeric', month: 'short' })}</th>)}
            </tr></thead>
            <tbody>
              {visible.filter(r => r.p.status !== 'completed').map(({ p, ts }) => (
                <tr key={p.id} className="border-b border-[var(--c-border)] last:border-0">
                  <td className="px-5 py-3 text-body font-medium text-[var(--c-text)] max-w-[240px] truncate">{p.name}</td>
                  {weeks.map(w => {
                    const due = ts.filter(t => OPEN(t.status) && t.deadline && dayOf(t.deadline) >= w.start && dayOf(t.deadline) <= w.end).length;
                    const target = p.target_date && dayOf(p.target_date) >= w.start && dayOf(p.target_date) <= w.end;
                    return <td key={w.start} className="px-3 py-3 text-center tabular text-body">
                      {due ? <span className="inline-flex min-w-7 justify-center rounded-[var(--radius-chip)] bg-[var(--c-surface-2)] px-1.5 py-0.5 font-medium text-[var(--c-text)]">{due}</span> : <span className="text-[var(--c-text-3)]">·</span>}
                      {target && <span title={`Target date ${short(p.target_date!, { day: 'numeric', month: 'short' })}`} className="ml-1 text-[var(--c-primary)]" aria-label="target date">◆</span>}
                    </td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <Panel id="blockers" title="Blockers" subtitle="Named owner, severity and expected resolution" bodyClassName="p-0" actions={<Link href="/delivery" className="font-medium text-[var(--c-primary)] hover:underline">Open Delivery</Link>}>
          {allBlockers.length === 0 ? <p className="px-5 py-6 text-body text-[var(--c-text-2)]">No open blockers on development projects.</p> : (
            <ul className="divide-y divide-[var(--c-border)]">
              {allBlockers.map(({ b, project }) => {
                const late = b.expected_resolution && dayOf(b.expected_resolution) < today;
                return (
                  <li key={b.id} className="px-4 md:px-5 py-3">
                    <div className="flex items-start justify-between gap-3">
                      <p className="text-body font-medium text-[var(--c-text)]">{b.title}</p>
                      <StatusChip tone={SEV[b.severity] ?? 'neutral'}>{b.severity}</StatusChip>
                    </div>
                    <p className="text-label text-[var(--c-text-2)] mt-0.5">{b.reason}</p>
                    <p className="text-meta text-[var(--c-text-3)] mt-1">{project.name} · Owner {b.owner_name ?? <span className="text-[var(--c-error)]">nobody assigned</span>} · Resolve by {b.expected_resolution ? <span className={late ? 'text-[var(--c-error)] font-medium' : ''}>{short(b.expected_resolution, { day: 'numeric', month: 'short' })}{late ? ' (late)' : ''}</span> : 'not set'}</p>
                    {b.next_action && <p className="text-meta text-[var(--c-text-2)] mt-1">Next: {b.next_action}</p>}
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>

        <Panel id="gates" title="QA gates and release readiness" subtitle="Only gates that can be derived from records" bodyClassName="p-0">
          {visible.filter(r => r.p.status === 'active').length === 0 ? <p className="px-5 py-6 text-body text-[var(--c-text-2)]">No active development projects.</p> : (
            <ul className="divide-y divide-[var(--c-border)]">
              {visible.filter(r => r.p.status === 'active').map(({ p, ts, done, review, blockers, crs }) => {
                const gates: [string, boolean | null, string][] = [
                  ['All tasks complete', ts.length ? done === ts.length : null, ts.length ? `${done} of ${ts.length}` : 'no tasks'],
                  ['No open blockers', blockers.length === 0, `${blockers.length} open`],
                  ['No tasks awaiting review', review === 0, `${review} in review`],
                  ['No pending change requests', crs.length === 0, `${crs.length} pending`],
                  ['Deployment verified', null, 'not tracked'],
                ];
                const derivedOk = gates.slice(0, 4).every(g => g[1] === true);
                return (
                  <li key={p.id} className="px-4 md:px-5 py-3">
                    <div className="flex items-center justify-between gap-3 mb-1.5">
                      <p className="text-body font-medium text-[var(--c-text)] truncate">{p.name}</p>
                      <StatusChip tone={derivedOk ? 'success' : 'warning'}>{derivedOk ? 'Gates met · deploy unverified' : 'Not ready'}</StatusChip>
                    </div>
                    <ul className="grid grid-cols-1 gap-y-1">
                      {gates.map(([label, ok, note]) => (
                        <li key={label} className="flex items-center gap-2 text-label">
                          {ok === true ? <Check className="w-4 h-4 text-[var(--c-success)]" aria-label="met" /> : ok === false ? <X className="w-4 h-4 text-[var(--c-error)]" aria-label="not met" /> : <Minus className="w-4 h-4 text-[var(--c-text-3)]" aria-label="not tracked" />}
                          <span className="text-[var(--c-text)]">{label}</span><span className="text-meta text-[var(--c-text-3)]">· {note}</span>
                        </li>
                      ))}
                    </ul>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}
