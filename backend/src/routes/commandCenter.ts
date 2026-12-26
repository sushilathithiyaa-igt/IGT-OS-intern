import { Router, Request, Response } from 'express';
import { Pool } from 'pg';
import { requireAuth, requireRole } from '../middleware/auth';
import { activeEngagementSql } from '../lib/clientEngagement';
import { ALERT_SQL, monthReport } from '../lib/contentReport';
import { businessDay, daysBetween, deadlineDay } from '../lib/businessDate';
import { ownershipAttention } from '../lib/ownershipAttention';
import { adAttention } from '../lib/adAttention';
import { financeAttention } from '../lib/financeAttention';
import { salesAttention } from '../lib/salesAttention';

const router = Router();

export type AttentionTier = 'critical' | 'action_today' | 'watch';
export interface AttentionItem {
  id: string;
  kind: 'overdue_task' | 'blocked_task' | 'due_today' | 'review_waiting' | 'unowned_task' | 'leave_pending' | 'open_blocker' | 'change_request' | 'content_missed' | 'content_unconfirmed' | 'content_late' | 'content_approval' | 'content_commitment'
    | 'owner_needed' | 'backup_needed' | 'cover_needed' | 'client_review_due' | 'access_risk' | 'access_review_due' | 'offboarding'
    | 'commitment_late' | 'commitment_unowned' | 'commitment_escalated' | 'commitment_soon'
    | 'ad_low' | 'ad_unchecked' | 'ad_waiting' | 'ad_failed' | 'ad_unconfirmed'
    | 'sale_late' | 'sale_unowned' | 'sale_won'
    | 'fin_unbilled' | 'fin_unmatched' | 'fin_vendor' | 'fin_ledger';
  tier: AttentionTier;
  what: string;          // what happened
  why: string;           // why it matters
  owners: string[];      // who owns it ([] = nobody - itself an exception)
  client: string | null;
  deadline: string | null;
  route: 'ceo' | 'operations'; // who must act: CEO only when a decision/relationship call is needed
  ceoAction: string | null;
  link: string;
}

const REVIEW_STALE_HOURS = 48;

// Pure classification so the rules are unit-testable and every tier decision is explainable.
export function classifyTask(t: any, now: Date): AttentionItem | null {
  const deadline = deadlineDay(t.deadline_date, t.deadline_time); // Indian calendar days, the same rule the task lists use
  const daysLate = deadline !== null ? daysBetween(deadline, businessDay(now)) : 0;
  const hot = t.priority === 'critical' || t.priority === 'high';
  const owners: string[] = t.owner_names || [];
  const base = {
    owners, client: t.client_name || null, deadline,
    link: '/tasks', id: `task:${t.id}`,
  };

  if (t.status === 'blocked') {
    const ceo = t.priority === 'critical';
    return { ...base, kind: 'blocked_task', tier: hot ? 'critical' : 'action_today',
      what: `Blocked: ${t.title}`, why: hot ? `${t.priority}-priority work cannot progress` : 'Work cannot progress until the blocker is cleared',
      route: ceo ? 'ceo' : 'operations', ceoAction: ceo ? 'Remove the blocker or reprioritise' : null };
  }
  if (deadline !== null && daysLate > 0) {
    const ceo = daysLate >= 3 && hot;
    return { ...base, kind: 'overdue_task', tier: hot || daysLate >= 3 ? 'critical' : 'action_today',
      what: `Overdue ${daysLate}d: ${t.title}`, why: `Deadline passed ${daysLate} day(s) ago${hot ? ` on a ${t.priority}-priority task` : ''}`,
      route: ceo ? 'ceo' : 'operations', ceoAction: ceo ? 'Decide: extend deadline, add capacity, or inform client' : null };
  }
  if (t.status === 'in_review' && t.updated_at && (now.getTime() - new Date(t.updated_at).getTime()) / 3_600_000 >= REVIEW_STALE_HOURS) {
    return { ...base, kind: 'review_waiting', tier: 'action_today', what: `Waiting for review: ${t.title}`,
      why: `In review for over ${REVIEW_STALE_HOURS}h - the next step is stalled`, route: 'operations', ceoAction: null };
  }
  if (deadline !== null && daysLate === 0) {
    return { ...base, kind: 'due_today', tier: hot ? 'action_today' : 'watch', what: `Due today: ${t.title}`,
      why: 'Deadline is today', route: 'operations', ceoAction: null };
  }
  if (owners.length === 0) {
    return { ...base, kind: 'unowned_task', tier: hot ? 'action_today' : 'watch', what: `No owner: ${t.title}`,
      why: 'Nobody is responsible for this open task', route: 'operations', ceoAction: null };
  }
  return null;
}

// Social content, grouped per client so ten late posts are one line. Late production work already shows as a late task, so it is listed here only when nobody has the task.
export function contentAttention(posts: any[], clients: { id: string; name: string; target: number; remaining: number; risk: string[]; owners?: string[] }[], daysLeft: number, today: string): AttentionItem[] {
  const groups = new Map<string, any[]>();
  for (const p of posts) {
    const kind = p.alert === 'missed' ? 'content_missed' : p.alert === 'publish_unconfirmed' ? 'content_unconfirmed' : p.alert === 'production_late' && !p.task_id ? 'content_late'
      : p.stage === 'awaiting_approval' && p.waiting_hours >= REVIEW_STALE_HOURS ? 'content_approval' : null;
    if (kind) groups.set(`${kind}|${p.client_id}`, [...(groups.get(`${kind}|${p.client_id}`) ?? []), p]);
  }
  const out: AttentionItem[] = [...groups].map(([key, list]) => {
    const kind = key.split('|')[0] as AttentionItem['kind'], n = list.length, first = list[0], posts = n === 1 ? '1 post' : `${n} posts`;
    const day = list.map(p => p.planned_date as string).sort()[0], late = daysBetween(day, today);
    const words: Record<string, [string, string]> = {
      content_missed: [`${posts} missed the publishing day`, 'Publish, or agree a new day with the client'], content_unconfirmed: [`${posts} scheduled but not confirmed live`, 'Check that it is live and record the link'],
      content_late: [`${posts} late in production with nobody assigned`, 'Assign someone'], content_approval: [`${posts} waiting for approval for over ${REVIEW_STALE_HOURS} hours`, 'Approve or ask for corrections'],
    };
    const owners = [...new Set(list.map(p => (kind === 'content_approval' ? p.approver_name : kind === 'content_unconfirmed' ? p.publisher_name : p.creator_name)).filter(Boolean))] as string[];
    return {
      id: `content:${kind}:${first.client_id}`, kind, tier: kind === 'content_missed' && late >= 3 ? 'critical' : 'action_today', what: `Content: ${words[kind][0]}`,
      why: `${list.slice(0, 2).map(p => p.title).join(', ')}${n > 2 ? ` and ${n - 2} more` : ''}. ${words[kind][1]}`, owners, client: first.client_name, deadline: day, route: 'operations', ceoAction: null,
      link: n === 1 ? `/social?item=${first.id}` : `/social?client=${first.client_id}`,
    };
  });
  for (const c of clients) {
    if (!c.target || !c.remaining || !c.risk.length) continue;
    const ceo = daysLeft <= 7; // little time left: somebody has to talk to the client
    out.push({ id: `content:commitment:${c.id}`, kind: 'content_commitment', tier: ceo ? 'action_today' : 'watch', what: `Content: ${c.remaining} of ${c.target} monthly posts still to publish`, why: c.risk.join('; '),
      owners: c.owners ?? [], client: c.name, deadline: null, route: ceo ? 'ceo' : 'operations', ceoAction: ceo ? 'Agree with the client what will be delivered this month' : null, link: `/social?tab=deliverables&client=${c.id}` });
  }
  return out;
}

const TIER_ORDER: Record<AttentionTier, number> = { critical: 0, action_today: 1, watch: 2 };

// GET /api/command-center/attention - admin/ops only. Derived exclusively from DB state; no manual status
// fields, no mock data. Items routed to 'ceo' need a decision; the rest belong to operations.
router.get('/attention', requireAuth, requireRole('admin', 'ops'), async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  if (!pool) return res.status(500).json({ error: 'Database not configured' });
  try {
    const now = new Date();
    const tasks = await pool.query(
      `SELECT t.id, t.title, t.status, t.priority, t.deadline_date, t.deadline_time, t.updated_at, c.name AS client_name,
              COALESCE((SELECT array_agg(u.name ORDER BY u.name) FROM public.users u WHERE u.id = ANY(t.assigned_to)), '{}') AS owner_names
       , t.content_id
       FROM public.tasks t LEFT JOIN public.clients c ON c.id = t.client_id
       WHERE t.status NOT IN ('done', 'cancelled') AND t.parent_task_id IS NULL
         AND (c.id IS NULL OR ${activeEngagementSql('c')})
       LIMIT 2000`
    );
    const items: AttentionItem[] = [];
    for (const row of tasks.rows) { const it = classifyTask(row, now); if (it && !(row.content_id && it.kind === 'review_waiting')) items.push(it); } // a post waiting for approval is reported with its client below

    const fixtures = (await pool.query('SELECT demo_group FROM public.users WHERE id = $1', [req.user.id])).rows[0]?.demo_group === 'fixture';
    const posts = await pool.query(
      `SELECT i.id, i.title, i.client_id, c.name AS client_name, i.stage, i.task_id, i.planned_date, ${ALERT_SQL} AS alert, cu.name AS creator_name, au.name AS approver_name, pu.name AS publisher_name,
              floor(extract(epoch FROM now() - COALESCE(i.stage_since, i.updated_at)) / 3600)::int AS waiting_hours
         FROM public.content_items i JOIN public.clients c ON c.id = i.client_id LEFT JOIN public.users cu ON cu.id = i.creator_id LEFT JOIN public.users au ON au.id = i.approver_id LEFT JOIN public.users pu ON pu.id = i.publisher_id
        WHERE i.archived_at IS NULL AND i.stage NOT IN ('published', 'cancelled') AND c.archived_at IS NULL AND ${activeEngagementSql('c')} AND (NOT COALESCE(c.is_test_fixture, false) OR $1::boolean) ORDER BY i.planned_date LIMIT 2000`, [fixtures]);
    const content = await monthReport(pool, { userId: req.user.id, staff: true, fixtures, activeSql: activeEngagementSql('c') }, `${businessDay(now).slice(0, 7)}-01`);
    const managers = (await pool.query(`SELECT a.client_id, array_agg(u.name ORDER BY u.name) AS names FROM public.client_assignments a JOIN public.users u ON u.id = a.user_id WHERE a.function = 'account_owner' AND a.ended_at IS NULL AND u.is_active IS NOT FALSE GROUP BY 1`)).rows;
    items.push(...contentAttention(posts.rows, content.clients.map(c => ({ ...c, owners: managers.find((m: any) => m.client_id === c.id)?.names })), content.days - content.day, businessDay(now)));

    const leave = await pool.query(
      `SELECT id, user_name, type, from_date, to_date FROM public.leave_requests WHERE status = 'pending' ORDER BY from_date LIMIT 100`
    );
    for (const l of leave.rows) {
      items.push({
        id: `leave:${l.id}`, kind: 'leave_pending', tier: 'watch', what: `Leave request pending: ${l.user_name}`,
        why: `${l.type} leave from ${String(l.from_date).slice(0, 10)} awaits a decision`, owners: [], client: null,
        deadline: String(l.from_date).slice(0, 10), route: 'operations', ceoAction: null, link: '/people/leave-requests',
      });
    }

    // Structured blockers: severity + blocking party + expected resolution decide the tier; a critical blocker
    // (or a high one that is 3+ days past its expected resolution) needs the CEO.
    const blockers = await pool.query(
      `SELECT b.id, b.title, b.reason, b.severity, b.blocking_party, b.expected_resolution, b.next_action, c.name AS client_name,
              ou.name AS owner_name, eu.name AS escalation_name
       FROM public.blockers b LEFT JOIN public.clients c ON c.id = b.client_id
       LEFT JOIN public.users ou ON ou.id = b.owner_id LEFT JOIN public.users eu ON eu.id = b.escalation_owner_id
       WHERE b.status = 'open' AND (c.id IS NULL OR ${activeEngagementSql('c')}) LIMIT 200`
    );
    const today = businessDay(now);
    for (const b of blockers.rows) {
      const due = b.expected_resolution ? String(b.expected_resolution).slice(0, 10) : null;
      const late = due ? daysBetween(due, today) : 0;
      const hot = b.severity === 'critical' || b.severity === 'high';
      const ceo = b.severity === 'critical' || (b.severity === 'high' && late >= 3);
      items.push({
        id: `blocker:${b.id}`, kind: 'open_blocker', tier: hot || late > 0 ? 'critical' : 'action_today',
        what: `Blocker (${b.severity}): ${b.title}`,
        why: `${b.reason.slice(0, 160)} - waiting on ${b.blocking_party}${late > 0 ? `; expected resolution ${late}d ago` : ''}`,
        owners: b.owner_name ? [b.owner_name] : [], client: b.client_name || null, deadline: due, route: ceo ? 'ceo' : 'operations',
        ceoAction: ceo ? `Unblock or escalate${b.escalation_name ? ` (escalation owner: ${b.escalation_name})` : ''}${b.next_action ? `; planned next action: ${b.next_action.slice(0, 100)}` : ''}` : null,
        link: '/delivery',
      });
    }

    // Client change requests awaiting a decision: material ones are leadership decisions (the roadmap changes only on explicit acceptance).
    const crs = await pool.query(
      `SELECT cr.id, cr.title, cr.classification, cr.priority, cr.timeline_impact_days, cr.commercial_impact_inr, cr.received_at, c.name AS client_name
       FROM public.change_requests cr JOIN public.clients c ON c.id = cr.client_id WHERE cr.decision = 'pending' AND ${activeEngagementSql('c')} LIMIT 200`
    );
    for (const cr of crs.rows) {
      const material = ['scope_change', 'new_feature', 'integration_change'].includes(cr.classification) || (cr.timeline_impact_days ?? 0) > 0 || (cr.commercial_impact_inr ?? 0) > 0;
      const ageDays = daysBetween(String(cr.received_at).slice(0, 10), today);
      const urgent = cr.priority === 'critical' || cr.classification === 'production_issue';
      items.push({
        id: `cr:${cr.id}`, kind: 'change_request', tier: urgent ? 'critical' : ageDays >= 2 ? 'action_today' : 'watch',
        what: `Client change request awaiting decision: ${cr.title}`,
        why: `${cr.classification.replace('_', ' ')} from ${cr.client_name}, ${ageDays}d old${material ? ' - material change: roadmap/timeline/commercials affected' : ''}`,
        owners: [], client: cr.client_name, deadline: null, route: material || urgent ? 'ceo' : 'operations',
        ceoAction: material || urgent ? 'Accept, defer or reject (impact analysis on the request)' : null, link: '/delivery',
      });
    }

    items.push(...await ownershipAttention(pool, req.user), ...await adAttention(pool, req.user), ...await salesAttention(pool, req.user), ...await financeAttention(pool, req.user));

    items.sort((a, b) => TIER_ORDER[a.tier] - TIER_ORDER[b.tier] || (a.deadline || '9999').localeCompare(b.deadline || '9999'));
    res.json({
      provenance: { classification: 'DATABASE', derivedFrom: ['tasks', 'leave_requests', 'blockers', 'change_requests', 'content_items', 'client_deliverables', 'client_assignments', 'client_cover', 'client_contact_plans', 'client_commitments', 'access_accounts', 'offboardings', 'ad_accounts', 'ad_balance_checks', 'ad_recharges', 'prospects'], generatedAt: now.toISOString(),
        note: 'Computed on request from current rows; nothing here is manually entered or seeded.' },
      counts: { critical: items.filter(i => i.tier === 'critical').length, actionToday: items.filter(i => i.tier === 'action_today').length,
        watch: items.filter(i => i.tier === 'watch').length, needsCeo: items.filter(i => i.route === 'ceo').length },
      content: { month: content.month, target: content.clients.reduce((n, c) => n + c.target, 0), published: content.clients.reduce((n, c) => n + c.published, 0), overdue: content.clients.reduce((n, c) => n + c.overdue, 0),
        awaitingApproval: content.approvals.reduce((n, a) => n + a.count, 0), pendingVideos: content.pending.videos, pendingDesigns: content.pending.designs, clientsAtRisk: content.clients.filter(c => c.target && c.remaining && c.risk.length).length },
      ceoQueue: items.filter(i => i.route === 'ceo'),
      operationsQueue: items.filter(i => i.route === 'operations'),
    });
  } catch (err) {
    console.error('command-center attention error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
