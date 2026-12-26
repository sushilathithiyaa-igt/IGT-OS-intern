import type { Pool } from 'pg';
import { Actor, canManageAccess, canSeeFinance, canSeeOffboarding, canSeePeople, isLeadershipRole, isStaffRole } from './access';
import { AD_PLATFORM, approvesRecharge, loadAdSettings, money } from './adFunds';
import { businessDay } from './businessDate';
import { mayDecide } from './hrPeople';
import { Db, loadPolicy } from './hrPolicy';
import { mayPublish } from './knowledge';
import { criticalOpen, openItems, says } from './offboarding';

// The approvals inbox. It keeps no approvals of its own: every adapter below reads one existing workflow and names the route of that workflow which decides.
// The decision route (routes/approvals.ts) hands the request to that route, so the rules, the history and the side effects stay in one place.
// To add a domain later (vendor payments): build its own table and decision route first, then add one adapter here and one row in approval_rules.
export type Kind = 'task' | 'creative' | 'client' | 'time' | 'leave' | 'access' | 'offboarding' | 'decision' | 'document' | 'recharge' | 'expense' | 'invoice' | 'vendor_payment';
export type Act = 'approve' | 'reject' | 'corrections' | 'give';
export type Me = Actor & { demoGroup?: string | null; name?: string };
interface Person { id: string; name: string; role: string; department: string | null; head: boolean; active: boolean; group: string | null }
export interface Raw {
  kind: Kind; id: string; title: string; detail: string | null; clientId: string | null; clientName: string | null; requesterId: string | null; since: Date; version: string; stage: string; round?: number;
  approvers: string[];            // who is asked first; others may be allowed too
  acts: Act[];
  waitsFor?: string | null;       // why nobody can decide yet
  returned?: string | null;       // sent back to the person who asked, with this note
  facts?: [string, string][];
  link: string; taskId?: string | null;
  may: (u: Me) => true | string | null; // allowed, visible but not allowed (with the reason), or not visible
}
export interface Choice { act: Act; item: Raw; note: string | null; body: any }
interface Adapter { kind: Kind; seesAll: (u: Me) => boolean; pending: (cx: Cx, id?: string) => Promise<Raw[]>; history: string; forward: (c: Choice) => { method: string; url: string; body: object } }

/** Everything the adapters share for one request: the people, so that no adapter asks for them again. */
export class Cx {
  people = new Map<string, Person>();
  constructor(public db: Db) {}
  static async open(db: Db) {
    const cx = new Cx(db);
    for (const p of (await db.query('SELECT id, name, role, department::text AS department, is_head_of_department AS head, is_active AS active, demo_group AS "group" FROM public.users')).rows) cx.people.set(p.id, p);
    return cx;
  }
  /** Active colleagues of the same group as somebody. Demo accounts and real staff never mix. */
  who(of: string | null, test: (p: Person) => boolean, except: (string | null)[] = []) {
    const group = (of && this.people.get(of)?.group) ?? null;
    return [...this.people.values()].filter(p => p.active && p.role !== 'viewer' && p.group === group && !except.includes(p.id) && test(p)).map(p => p.id);
  }
  leaders(of: string | null, except: (string | null)[] = []) { return this.who(of, p => isLeadershipRole(p.role), except); }
  ceo(of: string | null, except: (string | null)[] = []) { const c = this.who(of, p => p.role === 'super_admin', except); return c.length ? c : this.leaders(of, except); }
  sameGroup(u: Me, of: string | null) { return !!of && this.people.has(of) && this.people.get(of)!.group === (u.demoGroup ?? null); }
}
const first = (...lists: string[][]) => lists.find(l => l.length) ?? [];
const num = (s: string) => (s === '' ? null : Number(s));
const OWN = 'Somebody else has to decide this, because it is your own';

/** Changes whenever the work, its links or its files change, so nobody approves something other than what they saw. */
export const taskVersionSql = (t: string) => `md5(concat_ws('|', ${t}.status, extract(epoch FROM ${t}.updated_at), (SELECT concat(count(*), extract(epoch FROM max(x.created_at))) FROM public.task_assets x WHERE x.task_id = ${t}.id)))`;
export const contentVersionSql = (i: string) => `md5(concat_ws('|', ${i}.stage, ${i}.step, extract(epoch FROM ${i}.updated_at), (SELECT concat(count(*), max(x.version), extract(epoch FROM max(x.created_at))) FROM public.content_assets x WHERE x.content_id = ${i}.id)))`;
export const STALE = 'This changed since you opened it. Look at it again before you decide.';

/** Old records may have empty fields; one of them must never close the inbox for everybody. */
const word = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const task: Adapter = {
  kind: 'task', seesAll: u => isStaffRole(u.role),
  async pending(cx, id) {
    // a finished post that waits for approval is listed as creative work, not a second time as its task
    const rows = (await cx.db.query(`SELECT t.id, t.title, t.priority, t.created_by, t.assigned_to, t.client_id, c.name AS client, ${taskVersionSql('t')} AS version, COALESCE(s.created_at, t.updated_at) AS since, s.rounds, s.actor_id
      FROM public.tasks t LEFT JOIN public.clients c ON c.id = t.client_id LEFT JOIN public.content_items i ON i.id = t.content_id
      LEFT JOIN LATERAL (SELECT a.created_at, a.actor_id, count(*) OVER ()::int AS rounds FROM public.audit_log a WHERE a.entity_id = t.id::text AND a.action = 'task_status_change' AND a.meta LIKE '%→ in_review' ORDER BY a.created_at DESC LIMIT 1) s ON true
      WHERE t.status = 'in_review' AND (i.id IS NULL OR i.stage <> 'awaiting_approval') AND ($1::text IS NULL OR t.id::text = $1)`, [id ?? null])).rows;
    return rows.map(r => {
      const team: string[] = r.assigned_to ?? [], by = team.includes(r.actor_id) ? r.actor_id : team[0] ?? r.created_by, depts = team.map(t => cx.people.get(t)?.department).filter(Boolean);
      const heads = cx.who(by, p => p.head && depts.includes(p.department ?? ''), team), creator = cx.who(by, p => p.id === r.created_by, team);
      const ops = cx.who(by, p => p.role === 'ops', team), byLead = isLeadershipRole(cx.people.get(r.created_by)?.role ?? ''); // operations reviews what leadership hands out
      return {
        kind: 'task', id: r.id, title: r.title, detail: null, clientId: r.client_id, clientName: r.client, requesterId: by, since: r.since, version: r.version, stage: 'Finished work', round: r.rounds ?? 1, taskId: r.id, link: '/tasks',
        approvers: first(byLead ? [...creator, ...ops] : creator, heads, ops), acts: ['approve', 'corrections'], facts: [['Priority', word(r.priority ?? 'medium')]],
        may: u => {
          const mine = team.includes(u.id), creates = r.created_by === u.id, head = !!u.isHead && u.role !== 'viewer' && depts.includes(u.department ?? '');
          if (mine && !creates && u.role !== 'super_admin') return OWN;
          return isStaffRole(u.role) || creates || (head && !mine) ? true : mine ? OWN : null;
        },
      } as Raw;
    });
  },
  history: `SELECT 'task' AS kind, a.entity_id AS id, a.entity_ref AS title, t.client_id, COALESCE((SELECT s.actor_id FROM public.audit_log s WHERE s.entity_id = a.entity_id AND s.action = 'task_status_change' AND s.meta LIKE '%→ in_review' AND s.created_at <= a.created_at ORDER BY s.created_at DESC LIMIT 1), t.assigned_to[1]) AS requester_id,
      a.actor_id AS decider_id, CASE WHEN a.meta LIKE '%→ done' THEN 'approved' ELSE 'corrections' END AS outcome, a.created_at AS at,
      (SELECT regexp_replace(m.content, '^(Corrections requested|Note): ', '') FROM public.task_comments m WHERE m.task_id = t.id AND m.user_id = a.actor_id AND m.created_at BETWEEN a.created_at - interval '5 seconds' AND a.created_at + interval '1 second' AND m.content ~ '^(Corrections requested|Note): ' ORDER BY m.created_at DESC LIMIT 1) AS note,
      (SELECT count(*) FROM public.audit_log s WHERE s.entity_id = a.entity_id AND s.action = 'task_status_change' AND s.meta LIKE '%→ in_review' AND s.created_at <= a.created_at)::int AS version, t.id AS task_id, '/tasks' AS link
    FROM public.audit_log a JOIN public.tasks t ON t.id::text = a.entity_id LEFT JOIN public.content_items i ON i.id = t.content_id
    WHERE a.action = 'task_status_change' AND a.meta IN ('in_review → done', 'in_review → rework') AND (i.id IS NULL OR t.content_step <> CASE WHEN i.content_type IN ('reel', 'short', 'video') THEN 'editing' ELSE 'design' END)`,
  forward: c => ({ method: 'PUT', url: `/api/tasks/${c.item.id}`, body: { status: c.act === 'approve' ? 'done' : 'rework', note: c.note ?? undefined, expectedVersion: c.item.version } }),
};

const posts = async (cx: Cx, step: 'internal_review' | 'client_approval', id?: string): Promise<Raw[]> => {
  const rows = (await cx.db.query(`SELECT i.id, i.title, i.content_type, i.creator_id, i.approver_id, i.created_by, i.client_id, c.name AS client, i.blocked_reason, i.planned_date, i.task_id, COALESCE(i.stage_since, i.updated_at) AS since, ${contentVersionSql('i')} AS version,
      (SELECT count(*) FROM public.content_events e WHERE e.content_id = i.id AND e.kind = 'stage_changed' AND e.to_stage = 'awaiting_approval')::int AS rounds
    FROM public.content_items i JOIN public.clients c ON c.id = i.client_id WHERE i.archived_at IS NULL AND i.stage = 'awaiting_approval' AND COALESCE(i.step, 'internal_review') = $2 AND ($1::text IS NULL OR i.id::text = $1)`, [id ?? null, step])).rows;
  return rows.map(r => {
    const by = r.creator_id ?? r.created_by, inside = step === 'internal_review', ops = cx.who(by, p => p.role === 'ops', [r.creator_id]);
    return {
      kind: inside ? 'creative' : 'client', id: r.id, title: r.title, detail: null, clientId: r.client_id, clientName: r.client, requesterId: by, since: r.since, version: r.version, stage: inside ? 'Creative review' : 'Client’s answer', round: Math.max(1, r.rounds), taskId: null, link: `/social?item=${r.id}`,
      approvers: first(cx.who(by, p => p.id === r.approver_id, inside ? [r.creator_id] : []), ops), acts: ['approve', 'corrections', 'reject'], waitsFor: r.blocked_reason ? `Blocked: ${r.blocked_reason}` : null, facts: [['Publishing day', r.planned_date]],
      may: u => (u.role === 'viewer' ? null : inside && r.creator_id === u.id && u.role !== 'super_admin' ? OWN : isStaffRole(u.role) || r.approver_id === u.id ? true : null),
    } as Raw;
  });
};
const TO: Partial<Record<Act, string>> = { approve: 'approved', corrections: 'changes_requested', reject: 'rejected' };
const postHistory = (kind: 'creative' | 'client') => `SELECT '${kind}' AS kind, i.id::text AS id, i.title, i.client_id, COALESCE(i.creator_id, i.created_by) AS requester_id, e.actor_id AS decider_id, CASE e.kind WHEN 'revision_requested' THEN 'corrections' WHEN 'rejected' THEN 'rejected' ELSE 'approved' END AS outcome, e.created_at AS at, e.note,
      (SELECT count(*) FROM public.content_events s WHERE s.content_id = i.id AND s.kind = 'stage_changed' AND s.to_stage = 'awaiting_approval' AND s.created_at <= e.created_at)::int AS version, NULL::uuid AS task_id, '/social?item=' || i.id AS link
    FROM public.content_events e JOIN public.content_items i ON i.id = e.content_id WHERE e.kind IN ('internally_approved', 'approved', 'revision_requested', 'rejected') AND ${kind === 'client' ? '' : 'NOT '}EXISTS (
      SELECT 1 FROM public.content_events p WHERE p.content_id = e.content_id AND p.kind = 'internally_approved' AND p.created_at < e.created_at
        AND NOT EXISTS (SELECT 1 FROM public.content_events s WHERE s.content_id = e.content_id AND s.kind = 'stage_changed' AND s.to_stage = 'awaiting_approval' AND s.created_at > p.created_at AND s.created_at < e.created_at))`;
const toPost = (c: Choice) => ({ method: 'POST', url: `/api/content/${c.item.id}/transition`, body: { to: TO[c.act], note: c.note ?? undefined, clientApprovedBy: c.item.kind === 'client' && c.act === 'approve' ? c.body.clientApprovedBy : undefined, expectedVersion: c.item.version } });
const creative: Adapter = { kind: 'creative', seesAll: u => isStaffRole(u.role), pending: (cx, id) => posts(cx, 'internal_review', id), history: postHistory('creative'), forward: toPost };
const client: Adapter = { kind: 'client', seesAll: u => isStaffRole(u.role), pending: (cx, id) => posts(cx, 'client_approval', id), history: postHistory('client'), forward: toPost };

const time: Adapter = {
  kind: 'time', seesAll: u => isLeadershipRole(u.role),
  async pending(cx, id) {
    const rows = (await cx.db.query(`SELECT p.*, t.title, t.client_id, c.name AS client FROM public.task_approvals p JOIN public.tasks t ON t.id = p.task_id LEFT JOIN public.clients c ON c.id = t.client_id WHERE p.status = 'pending' AND ($1::text IS NULL OR p.id::text = $1)`, [id ?? null])).rows;
    return rows.map(r => ({
      kind: 'time', id: r.id, title: r.title, detail: r.approval_type === 'time_log' ? r.message : null, clientId: r.client_id, clientName: r.client, requesterId: r.requested_by, since: r.created_at, version: 'pending', stage: r.approval_type === 'time_log' ? `${r.minutes} min of manual time` : 'Work they gave themselves', taskId: r.task_id, link: '/tasks',
      approvers: first(cx.who(r.requested_by, p => p.id === r.approver_id, [r.requested_by]), cx.ceo(r.requested_by, [r.requested_by])), acts: ['approve', 'reject'],
      may: u => (r.requested_by === u.id ? OWN : isLeadershipRole(u.role) ? true : null),
    } as Raw));
  },
  history: `SELECT 'time' AS kind, p.id::text AS id, t.title, t.client_id, p.requested_by AS requester_id, p.decided_by AS decider_id, p.status AS outcome, p.decided_at AS at, p.decision_note AS note, 1 AS version, t.id AS task_id, '/tasks' AS link FROM public.task_approvals p JOIN public.tasks t ON t.id = p.task_id WHERE p.status IN ('approved', 'rejected') AND p.decided_at IS NOT NULL`,
  forward: c => ({ method: 'POST', url: `/api/tasks/approvals/${c.item.id}/decision`, body: { status: c.act === 'approve' ? 'approved' : 'rejected', note: c.note ?? undefined } }),
};

const leave: Adapter = {
  kind: 'leave', seesAll: canSeePeople,
  async pending(cx, id) {
    const p = await loadPolicy(cx.db), rows = (await cx.db.query(`SELECT * FROM public.leave_requests WHERE status = 'pending' AND ($1::text IS NULL OR id::text = $1)`, [id ?? null])).rows;
    return rows.filter(r => cx.people.has(r.user_id)).map(r => {
      const dep = cx.people.get(r.user_id)!.department, not = [r.user_id];
      return {
        kind: 'leave', id: String(r.id), title: r.type ? `${word(r.type)} leave` : 'Leave', detail: r.reason, clientId: null, clientName: null, requesterId: r.user_id, since: r.created_at, version: `${r.paid_days ?? ''}:${r.unpaid_days ?? ''}`, stage: 'Leave', link: '/people/leave-requests',
        approvers: first(p.heads_decide_leave ? cx.who(r.user_id, x => x.head && x.department === dep, not) : [], cx.who(r.user_id, x => x.department === 'hr', not), cx.leaders(r.user_id, not)), acts: ['approve', 'reject'], facts: [['From', r.from_date], ['To', r.to_date], ['Paid or unpaid', r.paid_days === null ? 'Not decided yet' : `${Number(r.paid_days)} paid, ${Number(r.unpaid_days)} unpaid`], ...(r.day_part !== 'full' ? [['Part of day', r.day_part === 'first_half' ? 'First half' : 'Second half'] as [string, string]] : [])],
        may: u => (r.user_id === u.id ? OWN : cx.sameGroup(u, r.user_id) && mayDecide(u, { id: r.user_id, department: dep }, p.heads_decide_leave) ? true : null),
      } as Raw;
    });
  },
  history: `SELECT 'leave' AS kind, l.id::text AS id, initcap(l.type) || ' leave, ' || to_char(l.from_date, 'DD Mon') || CASE WHEN l.to_date <> l.from_date THEN ' to ' || to_char(l.to_date, 'DD Mon') ELSE '' END AS title, NULL::uuid AS client_id, l.user_id AS requester_id, l.decided_by AS decider_id,
      CASE WHEN l.status = 'rejected' THEN 'rejected' ELSE 'approved' END AS outcome, l.decided_at AS at, l.decision_note AS note, 1 AS version, NULL::uuid AS task_id, '/people/leave-requests' AS link FROM public.leave_requests l WHERE l.decided_at IS NOT NULL AND l.status IN ('approved', 'rejected', 'cancelled')`,
  forward: c => ({ method: 'PATCH', url: `/api/leave-requests/${c.item.id}`, body: { status: c.act === 'approve' ? 'approved' : 'rejected', note: c.note ?? undefined, expected: { paidDays: num(c.item.version.split(':')[0]), unpaidDays: num(c.item.version.split(':')[1]) } } }),
};

export const PLATFORM_WORD: Record<string, string> = { google_ads: 'Google Ads', meta_ads: 'Meta Ads', website: 'Website', domain: 'Domain', hosting: 'Hosting', crm: 'CRM', drive: 'Drive', analytics: 'Analytics', social: 'Social account', other: 'Other' };
const LEVEL_WORD: Record<string, string> = { admin: 'Administrator', editor: 'Editor', viewer: 'View only' };
const access: Adapter = {
  kind: 'access', seesAll: canManageAccess,
  async pending(cx, id) {
    const rows = (await cx.db.query(`SELECT r.*, c.name AS client FROM public.access_requests r LEFT JOIN public.clients c ON c.id = r.client_id WHERE r.status IN ('pending', 'returned', 'approved') AND ($1::text IS NULL OR r.id::text = $1)`, [id ?? null])).rows;
    return rows.map(r => {
      const give = r.status === 'approved', not = [r.requested_by];
      return {
        kind: 'access', id: r.id, title: `${r.account_label} (${PLATFORM_WORD[r.platform]})`, detail: r.reason, clientId: r.client_id, clientName: r.client, requesterId: r.requested_by, since: give ? r.decided_at : r.submitted_at, version: `${r.status}:${r.version}`, stage: give ? 'Approved, still to be given' : 'Access request', round: r.version, link: '/people/approvals?tab=sent',
        approvers: first(cx.who(r.requested_by, p => p.role === 'ops', not), cx.leaders(r.requested_by, not)), acts: give ? ['give'] : ['approve', 'corrections', 'reject'], returned: r.status === 'returned' ? r.decision_note : null, facts: [['Access', LEVEL_WORD[r.level]], ['Platform', PLATFORM_WORD[r.platform]]],
        may: u => (r.requested_by === u.id ? OWN : cx.sameGroup(u, r.requested_by) && canManageAccess(u) ? true : null),
      } as Raw;
    });
  },
  history: `SELECT 'access' AS kind, r.id::text AS id, r.account_label AS title, r.client_id, r.requested_by AS requester_id, r.decided_by AS decider_id, CASE WHEN r.status = 'rejected' THEN 'rejected' WHEN r.status = 'returned' THEN 'corrections' ELSE 'approved' END AS outcome, r.decided_at AS at, r.decision_note AS note, r.version, NULL::uuid AS task_id, '/people/approvals?tab=sent' AS link
    FROM public.access_requests r WHERE r.decided_at IS NOT NULL AND r.status IN ('approved', 'given', 'rejected', 'returned')`,
  forward: c => (c.act === 'give' ? { method: 'POST', url: `/api/access-requests/${c.item.id}/given`, body: { accountId: c.body.accountId } }
    : { method: 'POST', url: `/api/access-requests/${c.item.id}/decision`, body: { action: c.act, note: c.note, expectedVersion: Number(c.item.version.split(':')[1]) } }),
};

const offboarding: Adapter = {
  kind: 'offboarding', seesAll: canSeeOffboarding,
  async pending(cx, id) {
    const rows = (await cx.db.query(`SELECT o.*, u.name, u.role, u.demo_group FROM public.offboardings o JOIN public.users u ON u.id = o.user_id WHERE o.status = 'open' AND ($1::text IS NULL OR o.user_id = $1)`, [id ?? null])).rows, out: Raw[] = [];
    for (const r of rows) {
      const open = criticalOpen(await openItems(cx.db as Pool, r.user_id, r.demo_group)), signOff = !!r.verified_at, early = r.last_day > businessDay(), lead = isLeadershipRole(r.role);
      out.push({
        kind: 'offboarding', id: r.user_id, title: `${r.name} leaves`, detail: signOff ? r.verify_note : null, clientId: null, clientName: null, requesterId: signOff ? r.verified_by : r.started_by, since: signOff ? r.verified_at : r.started_at, version: signOff ? 'signoff' : 'verify', stage: signOff ? 'Final sign-off' : 'Check of the handover', link: `/people/leaving/${r.user_id}`,
        approvers: signOff ? cx.leaders(r.user_id, [r.user_id, r.verified_by]) : first(lead ? [] : cx.who(r.user_id, p => p.department === 'hr', [r.user_id]), cx.leaders(r.user_id, [r.user_id])), acts: signOff ? ['approve', 'corrections'] : ['approve'],
        waitsFor: open.length ? `Still open: ${says(open)}` : signOff && early ? `The last working day is ${r.last_day}` : null, facts: [['Last working day', r.last_day]],
        may: u => (u.id === r.user_id || !cx.sameGroup(u, r.user_id) || !canSeeOffboarding(u) ? null : !signOff ? (lead && !isLeadershipRole(u.role) ? 'Only an administrator can do this for an administrator' : true)
          : !isLeadershipRole(u.role) ? 'Leadership signs this off' : r.verified_by === u.id ? 'You checked this yourself, so another administrator signs it off' : true),
      });
    }
    return out;
  },
  history: `SELECT 'offboarding' AS kind, o.user_id AS id, u.name || ' leaves' AS title, NULL::uuid AS client_id, o.started_by AS requester_id, x.who AS decider_id, x.outcome, x.at, x.note, 1 AS version, NULL::uuid AS task_id, '/people/leaving/' || o.user_id AS link FROM public.offboardings o JOIN public.users u ON u.id = o.user_id
    CROSS JOIN LATERAL (VALUES (o.verified_by, 'verified', o.verified_at, o.verify_note), (o.closed_by, 'approved', o.closed_at, o.close_note)) x(who, outcome, at, note) WHERE x.at IS NOT NULL AND o.status <> 'cancelled'`,
  forward: c => ({ method: 'POST', url: `/api/offboarding/${c.item.id}/${c.act === 'corrections' ? 'return' : c.item.version === 'signoff' ? 'close' : 'verify'}`, body: { note: c.note } }),
};

const decision: Adapter = {
  kind: 'decision', seesAll: u => isLeadershipRole(u.role),
  async pending(cx, id) {
    const rows = (await cx.db.query(`SELECT d.*, c.name AS client, s.title AS replaces, (SELECT e.note FROM public.record_events e WHERE e.decision_id = d.id AND e.kind IN ('returned', 'submitted') ORDER BY e.created_at DESC LIMIT 1) AS last_note FROM public.decisions d LEFT JOIN public.clients c ON c.id = d.client_id LEFT JOIN public.decisions s ON s.id = d.supersedes_id
      WHERE d.status = 'draft' AND (d.submitted_at IS NOT NULL OR (SELECT e.kind FROM public.record_events e WHERE e.decision_id = d.id AND e.kind IN ('returned', 'submitted') ORDER BY e.created_at DESC LIMIT 1) = 'returned') AND ($1::text IS NULL OR d.id::text = $1)`, [id ?? null])).rows;
    return rows.map(r => {
      const back = !r.submitted_at, ceoOwn = cx.people.get(r.created_by)?.role === 'super_admin';
      return {
        kind: 'decision', id: r.id, title: r.title, detail: r.decision, clientId: r.client_id, clientName: r.client, requesterId: r.created_by, since: r.submitted_at ?? r.updated_at, version: String(r.version), stage: 'Decision', round: r.version, link: `/register?decision=${r.id}`,
        approvers: ceoOwn ? [r.created_by] : cx.ceo(r.created_by, [r.created_by]), acts: ['approve', 'corrections', 'reject'], returned: back ? r.last_note : null, facts: [['In force from', r.effective_on], ...(r.replaces ? [['Replaces', r.replaces] as [string, string]] : [])],
        may: u => (!cx.sameGroup(u, r.created_by) ? null : r.created_by === u.id ? (u.role === 'super_admin' ? true : OWN) : isLeadershipRole(u.role) ? true : null),
      } as Raw;
    });
  },
  history: `SELECT 'decision' AS kind, d.id::text AS id, d.title, d.client_id, d.created_by AS requester_id, e.actor_id AS decider_id, CASE e.kind WHEN 'returned' THEN 'corrections' ELSE e.kind END AS outcome, e.created_at AS at, e.note, e.version, NULL::uuid AS task_id, '/register?decision=' || d.id AS link
    FROM public.record_events e JOIN public.decisions d ON d.id = e.decision_id WHERE e.kind IN ('approved', 'returned', 'rejected')`,
  forward: c => ({ method: 'POST', url: `/api/decisions/${c.item.id}/decision`, body: { action: c.act, note: c.note, expectedVersion: Number(c.item.version) } }),
};

const DOC_WORD: Record<string, string> = { sop: 'Working method', template: 'Template', policy: 'Company policy', training: 'Training', client: 'Client instructions', guide: 'Guide' };
const document: Adapter = {
  kind: 'document', seesAll: u => isLeadershipRole(u.role),
  async pending(cx, id) {
    const last = `(SELECT e.kind FROM public.record_events e WHERE e.document_id = d.id AND e.kind IN ('returned', 'submitted', 'taken_back') ORDER BY e.created_at DESC LIMIT 1)`;
    const rows = (await cx.db.query(`SELECT d.id, d.title, d.category, d.department, d.audience, d.client_id, c.name AS client, v.version, v.rev, v.status, v.change_note, v.created_by, v.submitted_at, v.effective_on, o.name AS owner,
        (SELECT e.created_at FROM public.record_events e WHERE e.document_id = d.id AND e.kind = 'returned' ORDER BY e.created_at DESC LIMIT 1) AS back_at, (SELECT e.note FROM public.record_events e WHERE e.document_id = d.id AND e.kind = 'returned' ORDER BY e.created_at DESC LIMIT 1) AS back_note
      FROM public.knowledge_versions v JOIN public.knowledge_documents d ON d.id = v.document_id LEFT JOIN public.clients c ON c.id = d.client_id LEFT JOIN public.users o ON o.id = d.owner_id
      WHERE d.archived_at IS NULL AND (v.status = 'review' OR (v.status = 'draft' AND ${last} = 'returned')) AND ($1::text IS NULL OR d.id::text = $1)`, [id ?? null])).rows;
    return rows.map(r => {
      const back = r.status === 'draft';
      return {
        kind: 'document', id: r.id, title: r.title, detail: r.change_note, clientId: r.client_id, clientName: r.client, requesterId: r.created_by, since: back ? r.back_at : r.submitted_at, version: String(r.rev), stage: `${DOC_WORD[r.category]}, version ${r.version}`, link: `/knowledge?doc=${r.id}`,
        approvers: approversOf(cx, r, r.created_by), acts: ['approve', 'corrections', 'reject'], returned: back ? r.back_note : null, facts: [['Owner', r.owner ?? 'Nobody'], ...(r.effective_on ? [['Applies from', r.effective_on] as [string, string]] : [])],
        may: u => (!cx.sameGroup(u, r.created_by) ? null : r.created_by === u.id ? (u.role === 'super_admin' ? true : OWN) : mayPublish(u, r) && (r.audience !== 'leadership' || isLeadershipRole(u.role)) ? true : null),
      } as Raw;
    });
  },
  history: `SELECT 'document' AS kind, d.id::text AS id, d.title, d.client_id, (SELECT v.created_by FROM public.knowledge_versions v WHERE v.document_id = d.id AND v.version = e.version) AS requester_id, e.actor_id AS decider_id, CASE e.kind WHEN 'returned' THEN 'corrections' WHEN 'published' THEN 'approved' ELSE e.kind END AS outcome, e.created_at AS at, e.note, e.version, NULL::uuid AS task_id, '/knowledge?doc=' || d.id AS link
    FROM public.record_events e JOIN public.knowledge_documents d ON d.id = e.document_id WHERE e.kind IN ('published', 'returned', 'rejected')`,
  forward: c => ({ method: 'POST', url: `/api/knowledge/${c.item.id}/decision`, body: { action: c.act, note: c.note, expectedVersion: Number(c.item.version) } }),
};
/** Who is asked about a document: the head of the department it belongs to, else operations; leadership for policies. */
export function approversOf(cx: Cx, d: { category: string; department: string | null }, writer: string): string[] {
  const not = [writer], policy = d.category === 'policy', heads = policy || !d.department ? [] : cx.who(writer, p => p.head && p.department === d.department, not), ops = policy ? [] : cx.who(writer, p => p.role === 'ops', not);
  return first(cx.who(writer, p => p.id === writer && p.role === 'super_admin'), heads, ops, cx.ceo(writer, not));
}

const recharge: Adapter = {
  kind: 'recharge', seesAll: canSeeFinance,
  async pending(cx, id) {
    const s = await loadAdSettings(cx.db), rows = (await cx.db.query(`SELECT r.*, r.amount::float AS sum, a.label, a.platform, a.client_id, a.billing_mode, c.name AS client, b.name AS branch FROM public.ad_recharges r JOIN public.ad_accounts a ON a.id = r.account_id JOIN public.clients c ON c.id = a.client_id LEFT JOIN public.client_branches b ON b.id = a.branch_id
      WHERE r.status IN ('submitted', 'returned') AND ($1::text IS NULL OR r.id::text = $1)`, [id ?? null])).rows;
    return rows.map(r => {
      const back = r.status === 'returned', k = r.context ?? {}, bal = k.balance;
      return {
        kind: 'recharge', id: r.id, title: `${money(r.sum, r.currency)} for ${r.label}`, detail: r.reason, clientId: r.client_id, clientName: r.client, requesterId: r.requested_by, since: back ? r.decided_at : r.submitted_at, version: String(r.version), stage: 'Ad recharge', link: `/ad-budget?request=${r.id}`,
        approvers: first(cx.who(r.requested_by, p => approvesRecharge(p as unknown as Me, s), [r.requested_by])), acts: ['approve', 'corrections', 'reject'], returned: back ? r.decision_note : null,
        facts: [['Platform', AD_PLATFORM[r.platform]], ...(r.branch ? [['Branch', r.branch] as [string, string]] : []), [k.billingMode === 'postpaid' ? 'Owed when asked' : 'Balance when asked', bal ? `${money(bal.amount, r.currency)}${bal.source === 'imported' ? ' (not checked)' : ''}` : 'Not recorded'], ['Would last', k.days !== null && k.days !== undefined ? `About ${k.days} ${k.days === 1 ? 'day' : 'days'}` : k.why ?? 'Not known'], ...(r.needed_by ? [['Needed by', r.needed_by] as [string, string]] : [])],
        may: u => (r.requested_by === u.id ? OWN : cx.sameGroup(u, r.requested_by) && approvesRecharge(u, s) ? true : null),
      } as Raw;
    });
  },
  history: `SELECT 'recharge' AS kind, r.id::text AS id, 'Recharge ' || r.number || ', ' || a.label AS title, a.client_id, r.requested_by AS requester_id, e.actor_id AS decider_id, CASE e.kind WHEN 'returned' THEN 'corrections' ELSE e.kind END AS outcome, e.created_at AS at, e.note, e.version, NULL::uuid AS task_id, '/ad-budget?request=' || r.id AS link
    FROM public.record_events e JOIN public.ad_recharges r ON r.id = e.recharge_id JOIN public.ad_accounts a ON a.id = r.account_id WHERE e.kind IN ('approved', 'returned', 'rejected')`,
  forward: c => ({ method: 'POST', url: `/api/ad-funds/recharges/${c.item.id}/decision`, body: { action: c.act, note: c.note, version: Number(c.item.version) } }),
};

/** Expense claims already had their own workflow; this shows how a money approval joins the inbox without a second one. Only people who see company money are asked. */
const expense: Adapter = {
  kind: 'expense', seesAll: canSeeFinance,
  async pending(cx, id) {
    const rows = (await cx.db.query(`SELECT e.*, c.name AS client FROM public.expense_claims e LEFT JOIN public.clients c ON c.id = e.client_id WHERE e.status = 'pending' AND ($1::text IS NULL OR e.id::text = $1)`, [id ?? null])).rows;
    return rows.map(r => ({
      kind: 'expense', id: r.id, title: r.purpose, detail: null, clientId: r.client_id, clientName: r.client, requesterId: r.user_id, since: r.created_at, version: 'pending', stage: 'Expense claim', link: '/people/expenses',
      approvers: first(cx.who(r.user_id, p => p.department === 'finance', [r.user_id]), cx.leaders(r.user_id, [r.user_id])), acts: ['approve', 'reject'], facts: [['Amount', `₹${Number(r.amount_inr).toLocaleString('en-IN')}`], ['Spent on', r.spent_on]],
      may: u => (r.user_id === u.id ? OWN : cx.sameGroup(u, r.user_id) && canSeeFinance(u) ? true : null),
    } as Raw));
  },
  history: `SELECT 'expense' AS kind, e.id::text AS id, e.purpose AS title, e.client_id, e.user_id AS requester_id, e.decided_by AS decider_id, CASE WHEN e.status = 'rejected' THEN 'rejected' ELSE 'approved' END AS outcome, e.decided_at AS at, e.decision_note AS note, 1 AS version, NULL::uuid AS task_id, '/people/expenses' AS link FROM public.expense_claims e WHERE e.decided_at IS NOT NULL`,
  forward: c => ({ method: 'POST', url: `/api/expenses/${c.item.id}/decision`, body: { status: c.act === 'approve' ? 'approved' : 'rejected', note: c.note ?? undefined } }),
};

/** An invoice before a person creates it in Zoho, and a supplier's bill before Finance pays it. Leadership decides both, never on their own request. */
const invoice: Adapter = {
  kind: 'invoice', seesAll: canSeeFinance,
  async pending(cx, id) {
    const rows = (await cx.db.query(`SELECT r.*, to_char(r.month, 'YYYY-MM') AS m, r.fee::float AS f, r.ad_costs::float AS a, r.advance::float AS v, c.name AS client FROM public.invoice_preparations r JOIN public.clients c ON c.id = r.client_id WHERE r.status IN ('submitted', 'returned') AND ($1::text IS NULL OR r.id::text = $1)`, [id ?? null])).rows;
    return rows.map(r => ({
      kind: 'invoice', id: r.id, title: `Invoice for ${r.client}: ${r.title}`, detail: r.note, clientId: r.client_id, clientName: r.client, requesterId: r.prepared_by, since: r.status === 'returned' ? r.decided_at : r.submitted_at, version: String(r.version), stage: 'Invoice', link: `/finance?preparation=${r.id}`,
      approvers: cx.leaders(r.prepared_by, [r.prepared_by]), acts: ['approve', 'corrections', 'reject'], returned: r.status === 'returned' ? r.decision_note : null,
      facts: [['Month', r.m], ['Billed to', r.legal_name], ['Our fee, before tax', money(r.f, 'INR')], ...(r.a ? [['Advertising costs', money(r.a, 'INR')]] : []), ...(r.v ? [['Advance to take off', money(r.v, 'INR')]] : [])],
      may: (u: Me) => (r.prepared_by === u.id ? OWN : cx.sameGroup(u, r.prepared_by) && isLeadershipRole(u.role) ? true : null),
    }) as Raw);
  },
  history: `SELECT 'invoice' AS kind, r.id::text AS id, 'Invoice preparation ' || r.number || ', ' || r.title AS title, r.client_id, r.prepared_by AS requester_id, e.actor_id AS decider_id, CASE e.kind WHEN 'returned' THEN 'corrections' ELSE e.kind END AS outcome, e.created_at AS at, e.note, e.version, NULL::uuid AS task_id, '/finance?preparation=' || r.id AS link
    FROM public.record_events e JOIN public.invoice_preparations r ON r.id = e.preparation_id WHERE e.kind IN ('approved', 'returned', 'rejected')`,
  forward: c => ({ method: 'POST', url: `/api/finance/preparations/${c.item.id}/decision`, body: { action: c.act, note: c.note, version: Number(c.item.version) } }),
};
const vendor_payment: Adapter = {
  kind: 'vendor_payment', seesAll: canSeeFinance,
  async pending(cx, id) {
    const rows = (await cx.db.query(`SELECT v.*, v.amount::float AS sum, v.due_on::text AS due FROM public.vendor_payments v WHERE v.status IN ('submitted', 'returned') AND ($1::text IS NULL OR v.id::text = $1)`, [id ?? null])).rows;
    return rows.map(r => ({
      kind: 'vendor_payment', id: r.id, title: `${money(r.sum, 'INR')} to ${r.vendor}`, detail: r.purpose, clientId: null, clientName: null, requesterId: r.requested_by, since: r.status === 'returned' ? r.decided_at : r.submitted_at, version: String(r.version), stage: 'Supplier bill', link: `/people/expenses?bill=${r.id}`,
      approvers: cx.leaders(r.requested_by, [r.requested_by]), acts: ['approve', 'corrections', 'reject'], returned: r.status === 'returned' ? r.decision_note : null, facts: [...(r.bill_number ? [['Bill', r.bill_number]] : []), ...(r.due ? [['Due', r.due]] : [])],
      may: (u: Me) => (r.requested_by === u.id ? OWN : cx.sameGroup(u, r.requested_by) && isLeadershipRole(u.role) ? true : null),
    }) as Raw);
  },
  history: `SELECT 'vendor_payment' AS kind, v.id::text AS id, 'Bill ' || v.number || ', ' || v.vendor AS title, NULL::uuid AS client_id, v.requested_by AS requester_id, e.actor_id AS decider_id, CASE e.kind WHEN 'returned' THEN 'corrections' ELSE e.kind END AS outcome, e.created_at AS at, e.note, e.version, NULL::uuid AS task_id, '/people/expenses?bill=' || v.id AS link
    FROM public.record_events e JOIN public.vendor_payments v ON v.id = e.vendor_payment_id WHERE e.kind IN ('approved', 'returned', 'rejected')`,
  forward: c => ({ method: 'POST', url: `/api/vendor-payments/${c.item.id}/decision`, body: { action: c.act, note: c.note, version: Number(c.item.version) } }),
};

export const ADAPTERS: Record<Kind, Adapter> = { task, creative, client, time, leave, access, offboarding, decision, document, recharge, expense, invoice, vendor_payment };
export const KINDS = Object.keys(ADAPTERS) as Kind[];
/** Named in the plan, not built: there is no payment workflow yet, so the inbox must not pretend there is. */
export const PLANNED: string[] = [];
export const isKind = (k: unknown): k is Kind => typeof k === 'string' && (KINDS as string[]).includes(k);

// ---- waiting time ----
export interface Rule { kind: string; remindAfter: number | null; escalateAfter: number | null; escalateTo: string[]; soonDays: number | null; updatedBy: string | null; updatedAt: string }
export const loadRules = async (db: Db): Promise<Map<string, Rule>> => new Map((await db.query(`SELECT r.kind, r.remind_after_hours AS "remindAfter", r.escalate_after_hours AS "escalateAfter", r.escalate_to AS "escalateTo", r.soon_days AS "soonDays", u.name AS "updatedBy", r.updated_at AS "updatedAt" FROM public.approval_rules r LEFT JOIN public.users u ON u.id = r.updated_by`)).rows.map(r => [r.kind, r]));
export const hoursSince = (d: Date, now = Date.now()) => Math.max(0, Math.floor((now - new Date(d).getTime()) / 3_600_000));
/** 'late' = the reminder time has passed, 'escalated' = leadership was or will be told. Work that nobody can decide yet is never late. */
export const lateness = (i: Raw, rule?: Rule): 'escalated' | 'late' | null => {
  if (i.waitsFor || i.returned != null) return null;
  const h = hoursSince(i.since);
  return rule?.escalateAfter && h >= rule.escalateAfter ? 'escalated' : rule?.remindAfter && h >= rule.remindAfter ? 'late' : null;
};
export async function pendingItems(cx: Cx, kinds: Kind[] = KINDS): Promise<Raw[]> {
  return (await Promise.all(kinds.map(k => ADAPTERS[k].pending(cx)))).flat();
}
/** What one person sees of an item. Null when it is none of their business. */
export function forPerson(cx: Cx, i: Raw, me: Me, rules: Map<string, Rule>) {
  const answer = i.may(me), mine = i.requesterId === me.id;
  if (answer === null && !mine) return null;
  const can = answer === true && !i.waitsFor && i.returned == null, name = (id: string | null) => (id ? cx.people.get(id)?.name ?? null : null), late = lateness(i, rules.get(i.kind));
  return {
    key: `${i.kind}:${i.id}`, kind: i.kind, id: i.id, title: i.title, detail: i.detail, clientId: i.clientId, clientName: i.clientName, requester: i.requesterId ? { id: i.requesterId, name: name(i.requesterId), department: cx.people.get(i.requesterId)?.department ?? null } : null,
    since: i.since, hours: hoursSince(i.since), late, version: i.version, round: i.round ?? 1, stage: i.stage, facts: i.facts ?? [], link: i.link, taskId: i.taskId ?? null, returned: i.returned ?? null, waitsFor: i.waitsFor ?? null,
    waitingOn: i.returned != null ? [name(i.requesterId)] : i.approvers.map(name), asked: answer === true && i.approvers.includes(me.id), decidable: answer === true, mine, actions: can ? i.acts : [], why: typeof answer === 'string' ? answer : null,
  };
}
export type Item = NonNullable<ReturnType<typeof forPerson>>;
/** Asked of me, or passed up to me because it waited too long. */
export const needsMe = (i: Item, me: Me) => i.decidable && i.returned === null && (i.asked || (i.late === 'escalated' && isLeadershipRole(me.role)));
