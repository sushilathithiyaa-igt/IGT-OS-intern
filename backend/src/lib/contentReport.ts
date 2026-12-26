// Monthly deliverables, counted from content items. One item is one creative asset and counts ONCE, for one client, branch, format and month,
// however many platforms it goes to. Platform publishing is counted separately from content_publications.
import type { Pool } from 'pg';
import { involvedClientSql } from './clientAccess';
import { TODAY_SQL } from './businessDate';
import { isVideo, mainStep, ownerColumn, stepOf, VIDEO_TYPES } from './contentWorkflow';

export const TARGET_TYPES = ['any_video', 'reel', 'poster', 'carousel', 'story', 'short', 'video', 'gbp_post', 'facebook_post', 'linkedin_post', 'blog', 'ad_creative', 'other'];

// Derived on read, never stored, on the Indian calendar day:
//  publish_unconfirmed: the scheduled time has passed and not every platform is confirmed live
//  missed:              the publishing day has passed and it was never scheduled or published
//  production_late:     the creative was due before today and has not been handed in
//  at_risk:             goes live within 2 days (or today) and is still not approved
export const ALERT_SQL = `CASE
  WHEN i.stage = 'scheduled' AND i.scheduled_at < now() THEN 'publish_unconfirmed'
  WHEN i.stage NOT IN ('scheduled', 'published', 'cancelled') AND i.planned_date < ${TODAY_SQL} THEN 'missed'
  WHEN i.stage IN ('planned', 'in_production', 'changes_requested', 'rejected') AND i.due_date < ${TODAY_SQL} THEN 'production_late'
  WHEN i.stage IN ('planned', 'in_production', 'changes_requested', 'rejected', 'awaiting_approval') AND i.planned_date <= ${TODAY_SQL} + 2 THEN 'at_risk'
  ELSE NULL END`;
export const MONTH_SQL = `COALESCE(i.deliverable_month, date_trunc('month', i.planned_date)::date)`;
const LATE = ['missed', 'publish_unconfirmed', 'production_late'];

export interface Scope { userId: string; staff: boolean; fixtures: boolean; activeSql?: string }
const scopeSql = (s: Scope) => `c.archived_at IS NULL AND ($2::boolean OR ${involvedClientSql('c', 1)}) AND (NOT COALESCE(c.is_test_fixture, false) OR $3::boolean)${s.activeSql ? ` AND ${s.activeSql}` : ''}`;

/** The target in force for a month: a one-month target wins, otherwise the latest repeating one that has started. */
export async function targetsFor(pool: Pool, s: Scope, month: string) {
  return (await pool.query(
    `SELECT DISTINCT ON (d.client_id, d.branch_id, d.content_type) d.id, d.client_id, c.name AS client_name, d.branch_id, b.name AS branch_name, d.content_type, d.quantity_per_month AS target, d.repeats,
            to_char(d.starts_month, 'YYYY-MM') AS starts_month
       FROM public.client_deliverables d JOIN public.clients c ON c.id = d.client_id LEFT JOIN public.client_branches b ON b.id = d.branch_id
      WHERE d.content_type IS NOT NULL AND COALESCE(d.is_active, true) AND ((d.repeats AND d.starts_month <= $4::date) OR (NOT d.repeats AND d.starts_month = $4::date)) AND ${scopeSql(s)}
      ORDER BY d.client_id, d.branch_id, d.content_type, d.repeats, d.starts_month DESC`, [s.userId, s.staff, s.fixtures, month])).rows;
}

export const emptyCounts = () => ({ planned: 0, inProduction: 0, awaitingReview: 0, approved: 0, scheduled: 0, published: 0, overdue: 0, total: 0 });
type Counts = ReturnType<typeof emptyCounts>;
const BUCKET: Record<string, keyof Counts> = { planned: 'planned', in_production: 'inProduction', changes_requested: 'inProduction', rejected: 'inProduction', awaiting_approval: 'awaitingReview', approved: 'approved', scheduled: 'scheduled', published: 'published' };

/** Which target row an item belongs to: its own branch first, then the whole client; its own format first, then "any video". */
export function targetFor<T extends { client_id: string; branch_id: string | null; content_type: string }>(targets: T[], item: { client_id: string; branch_id: string | null; content_type: string }): T | undefined {
  const mine = targets.filter(t => t.client_id === item.client_id);
  for (const branch of item.branch_id ? [item.branch_id, null] : [null]) {
    const hit = mine.find(t => t.branch_id === branch && t.content_type === item.content_type) ?? (isVideo(item.content_type) ? mine.find(t => t.branch_id === branch && t.content_type === 'any_video') : undefined);
    if (hit) return hit;
  }
  return undefined;
}

/** Why a client may miss this month's commitment, in words. Expected = the target spread evenly over the days of the month. */
export function riskReasons(n: { target: number; published: number; overdue: number; notPlanned: number; remaining: number }, day: number, days: number): string[] {
  const out: string[] = [], expected = Math.floor((n.target * Math.max(0, Math.min(day, days))) / days);
  if (n.remaining === 0) return n.overdue ? [`${n.overdue} overdue`] : [];
  if (day > days) return n.target ? [`Month ended ${n.remaining} short of ${n.target}`] : [];
  if (n.overdue) out.push(`${n.overdue} overdue`);
  if (n.target && n.published < expected) out.push(`${n.published} published, ${expected} expected by now`);
  if (n.notPlanned && days - day <= 10) out.push(`${n.notPlanned} not planned yet, ${days - day} days left`);
  return out;
}

export async function monthReport(pool: Pool, s: Scope, month: string) { // month = 'YYYY-MM-01'
  const today: string = (await pool.query(`SELECT to_char(${TODAY_SQL}, 'YYYY-MM-DD') AS d`)).rows[0].d;
  const base = [s.userId, s.staff, s.fixtures];
  const [targets, items, pubs, open] = await Promise.all([
    targetsFor(pool, s, month),
    pool.query(`SELECT i.id, i.client_id, c.name AS client_name, i.branch_id, b.name AS branch_name, i.content_type, i.stage, ${ALERT_SQL} AS alert
      FROM public.content_items i JOIN public.clients c ON c.id = i.client_id LEFT JOIN public.client_branches b ON b.id = i.branch_id
      WHERE i.archived_at IS NULL AND i.stage <> 'cancelled' AND ${MONTH_SQL} = $4::date AND ${scopeSql(s)}`, [...base, month]).then(r => r.rows),
    pool.query(`SELECT p.platform, count(*)::int AS planned, count(p.published_at)::int AS live
      FROM public.content_publications p JOIN public.content_items i ON i.id = p.content_id JOIN public.clients c ON c.id = i.client_id
      WHERE i.archived_at IS NULL AND i.stage <> 'cancelled' AND ${MONTH_SQL} = $4::date AND ${scopeSql(s)} GROUP BY p.platform ORDER BY count(*) DESC, p.platform`, [...base, month]).then(r => r.rows),
    pool.query(`SELECT i.*, c.name AS client_name, ${ALERT_SQL} AS alert, au.name AS approver_name, GREATEST(0, floor(extract(epoch FROM now() - COALESCE(i.stage_since, i.updated_at)) / 3600))::int AS waiting_hours
      FROM public.content_items i JOIN public.clients c ON c.id = i.client_id LEFT JOIN public.users au ON au.id = i.approver_id
      WHERE i.archived_at IS NULL AND i.stage NOT IN ('approved', 'scheduled', 'published', 'cancelled') AND ${scopeSql(s)}`, base).then(r => r.rows),
  ]);

  const rows = new Map<string, any>();
  const keyOf = (r: any) => `${r.client_id}|${r.branch_id ?? ''}|${r.content_type}`;
  const row = (r: any, target: number | null) => {
    const k = keyOf(r);
    if (!rows.has(k)) rows.set(k, { clientId: r.client_id, clientName: r.client_name, branchId: r.branch_id, branchName: r.branch_name ?? null, contentType: r.content_type, targetId: target === null ? null : r.id, target, repeats: r.repeats ?? null, ...emptyCounts() });
    return rows.get(k);
  };
  for (const t of targets) row(t, t.target);
  for (const i of items) {
    const t = targetFor(targets, i), r = t ? rows.get(keyOf(t)) : row(i, null);
    r.total++; r[BUCKET[i.stage]]++;
    if (LATE.includes(i.alert)) r.overdue++;
  }
  const list = [...rows.values()].map(r => ({ ...r, remaining: r.target === null ? null : Math.max(0, r.target - r.published), notPlanned: r.target === null ? null : Math.max(0, r.target - r.total) }))
    .sort((a, b) => a.clientName.localeCompare(b.clientName) || (a.branchName ?? '').localeCompare(b.branchName ?? '') || TARGET_TYPES.indexOf(a.contentType) - TARGET_TYPES.indexOf(b.contentType));

  const [y, m] = month.split('-').map(Number), days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const day = today.slice(0, 7) === month.slice(0, 7) ? Number(today.slice(8)) : today < month ? 0 : days + 1;
  const clients = [...new Set(list.map(r => r.clientId))].map(id => {
    const mine = list.filter(r => r.clientId === id), agreed = mine.filter(r => r.target !== null), sum = (rs: any[], k: string) => rs.reduce((n, r) => n + (r[k] ?? 0), 0);
    // Extra posts of one format never hide a shortfall in another: each target is capped at its own size.
    const n = { target: sum(agreed, 'target'), published: agreed.reduce((x, r) => x + Math.min(r.published, r.target), 0), overdue: sum(mine, 'overdue'), notPlanned: sum(agreed, 'notPlanned'), remaining: sum(agreed, 'remaining') };
    return { id, name: mine[0].clientName, ...n, risk: riskReasons(n, day, days) };
  });

  const load = new Map<string, any>();
  for (const i of open) {
    const working = ['in_production', 'changes_requested', 'rejected'].includes(i.stage), owner = working ? i[ownerColumn(i.content_type, stepOf(i))] : i.creator_id;
    if (!owner) continue;
    const w = load.get(owner) ?? { userId: owner, working: 0, corrections: 0, late: 0, inReview: 0, upcoming: 0, videos: 0, designs: 0 };
    if (i.stage === 'planned') w.upcoming++; else if (i.stage === 'awaiting_approval') w.inReview++;
    else { w.working++; if (i.stage !== 'in_production') w.corrections++; if (['missed', 'production_late'].includes(i.alert)) w.late++; if (isVideo(i.content_type)) w.videos++; else w.designs++; }
    load.set(owner, w);
  }
  const names = new Map((await pool.query('SELECT id, name, department FROM public.users WHERE id = ANY($1)', [[...load.keys()]])).rows.map(u => [u.id, u]));
  const waits = new Map<string, any>();
  for (const i of open.filter(x => x.stage === 'awaiting_approval')) {
    const client = stepOf(i) === 'client_approval', k = client ? `c:${i.client_id}` : `u:${i.approver_id}`;
    const w = waits.get(k) ?? { who: client ? i.client_name : i.approver_name ?? null, kind: client ? 'client' : 'internal', count: 0, oldestHours: 0, oldestTitle: null, oldestId: null };
    w.count++; if (i.waiting_hours >= w.oldestHours) { w.oldestHours = i.waiting_hours; w.oldestTitle = i.title; w.oldestId = i.id; }
    waits.set(k, w);
  }
  return {
    month: month.slice(0, 7), today, day, days, rows: list, clients, platforms: pubs,
    pending: { videos: open.filter(i => isVideo(i.content_type)).length, designs: open.filter(i => !isVideo(i.content_type)).length },
    workload: [...load.values()].map(w => ({ ...w, name: names.get(w.userId)?.name ?? null, department: names.get(w.userId)?.department ?? null })).sort((a, b) => b.working - a.working || b.upcoming - a.upcoming),
    approvals: [...waits.values()].sort((a, b) => b.oldestHours - a.oldestHours),
    provenance: { classification: 'DATABASE', note: 'Counted from content items on request. One item is one deliverable, whatever the number of platforms. Published means a person confirmed it.' },
  };
}
export { VIDEO_TYPES, mainStep };
