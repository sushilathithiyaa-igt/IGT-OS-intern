import { contentVersionSql, STALE } from '../lib/approvals';
import { Router, Request, Response, NextFunction } from 'express';
import { Pool, PoolClient } from 'pg';
import { requireAuth, requireRole } from '../middleware/auth';
import { ownerProblem } from '../lib/ownership';
import { safeText } from '../lib/secretText';
import { logAudit } from '../lib/auditLog';
import { UUID_RE } from '../lib/projectAccess';
import { isStaffRole, involvedClientSql, assertAssignable } from '../lib/clientAccess';
import { TODAY_SQL } from '../lib/businessDate';
import { notify } from '../lib/notify';
import { requestSelfAssignApproval } from './tasks';
import {
  After, blockContent, canPlan, canReview, CONTENT_TYPES, ensureStepTask, FlowError, linkKey, lockContent, mainStep, moveContent, ownerColumn, PLATFORMS, productionSteps, STAGES, STEPS, stepOf, stepTask, versionOf, VIDEO_TYPES,
} from '../lib/contentWorkflow';
import { ALERT_SQL, MONTH_SQL, monthReport, targetFor, targetsFor, TARGET_TYPES } from '../lib/contentReport';

// Social content plan and creative production: one row per creative asset, a strict workflow (lib/contentWorkflow.ts), an append-only history,
// monthly deliverables (lib/contentReport.ts) and links. NOTHING here posts to or reads from a social platform:
// "published" is a manual confirmation (who, when, link or note). See migrations 0009 and 0013.
//
// Who gets in: the plan needs the /social page (leadership by default, others by grant) and works per client. A person who makes, approves or
// posts an item can also open that one item without the page, because it is their work.
const router = Router();
router.use(requireAuth);
export { PLATFORMS, CONTENT_TYPES, STAGES };
async function hasPlanPage(pool: Pool, user: { id: string; role: string }): Promise<boolean> {
  if (isStaffRole(user.role)) return true;
  return (await pool.query(`SELECT 1 FROM public.page_access WHERE user_id = $1 AND page_path = '/social'`, [user.id])).rows.length > 0;
}
const planPage = async (req: Request, res: Response, next: NextFunction) => {
  try { if (await hasPlanPage(req.app.locals.pool, req.user)) next(); else res.status(403).json({ error: 'You do not have access to this page' }); }
  catch (e) { console.error('content access error:', e); res.status(500).json({ error: 'Internal server error' }); }
};
router.use((req, res, next) => (req.method !== 'GET' && req.user.role === 'viewer' ? res.status(403).json({ error: 'View-only accounts cannot change content' }) : next()));

const ASSET_KINDS = ['document', 'creative', 'reference'];
const MAX_ASSETS = 20;
const MAX_SPAN_DAYS = 92;

const text = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const dateOnly = (v: unknown): string | null => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(v + 'T00:00:00Z');
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v || d.getUTCFullYear() < 2020 || d.getUTCFullYear() > 2100 ? null : v;
};
const instant = (v: unknown): Date | null => {
  if (typeof v !== 'string') return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};
const httpUrl = (v: unknown): string | null | false => {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'string' || v.length > 500 || !/^https?:\/\/\S+$/i.test(v.trim())) return false;
  return v.trim();
};

const ITEM_SELECT = `SELECT i.id, i.client_id AS "clientId", c.name AS "clientName", c.short_code AS "clientCode", c.color_hex AS "clientColor",
    c.engagement_status AS "engagementStatus", COALESCE(c.is_test_fixture, false) AS "isFixture",
    i.branch_id AS "branchId", br.name AS "branchName",
    i.title, i.platform, i.content_type AS "contentType", i.stage, i.step, i.stage_since AS "stageSince", to_char(i.planned_date, 'YYYY-MM-DD') AS "plannedDate",
    to_char(i.due_date, 'YYYY-MM-DD') AS "dueDate", to_char(${MONTH_SQL}, 'YYYY-MM') AS "deliverableMonth", i.script, i.caption, i.hashtags,
    i.needs_client_approval AS "needsClientApproval", i.client_approved_by AS "clientApprovedBy", i.blocked_reason AS "blockedReason",
    i.writer_id AS "writerId", wu.name AS "writerName", i.shooter_id AS "shooterId", su.name AS "shooterName", i.created_by AS "createdBy",
    i.scheduled_at AS "scheduledAt", i.published_at AS "publishedAt", i.published_url AS "publishedUrl",
    i.published_confirmation AS "publishedConfirmation", pcu.name AS "publishedConfirmedByName", i.brief,
    i.creator_id AS "creatorId", cu.name AS "creatorName", i.approver_id AS "approverId", au.name AS "approverName",
    i.publisher_id AS "publisherId", pu.name AS "publisherName", i.task_id AS "taskId", tk.status AS "taskStatus", i.source,
    (SELECT COALESCE(json_agg(json_build_object('platform', p.platform, 'publishedAt', p.published_at, 'url', p.url, 'confirmation', p.confirmation, 'confirmedByName', cb.name) ORDER BY (p.platform <> i.platform), p.platform), '[]'::json)
       FROM public.content_publications p LEFT JOIN public.users cb ON cb.id = p.confirmed_by WHERE p.content_id = i.id) AS publications,
    (SELECT count(*) FROM public.content_assets a WHERE a.content_id = i.id)::int AS "assetCount",
    (SELECT count(*) FROM public.content_events e WHERE e.content_id = i.id AND e.kind IN ('revision_requested', 'rejected'))::int AS "revisionCount",
    ${ALERT_SQL} AS alert, i.created_at AS "createdAt", i.updated_at AS "updatedAt"
  FROM public.content_items i
  JOIN public.clients c ON c.id = i.client_id
  LEFT JOIN public.users cu ON cu.id = i.creator_id LEFT JOIN public.users au ON au.id = i.approver_id
  LEFT JOIN public.users wu ON wu.id = i.writer_id LEFT JOIN public.users su ON su.id = i.shooter_id
  LEFT JOIN public.client_branches br ON br.id = i.branch_id LEFT JOIN public.tasks tk ON tk.id = i.task_id
  LEFT JOIN public.users pu ON pu.id = i.publisher_id LEFT JOIN public.users pcu ON pcu.id = i.published_confirmed_by`;

// Fictional test-fixture clients are visible only to an explicitly selected local fixture session (demo_group = 'fixture').
async function fixtureSession(pool: Pool, userId: string): Promise<boolean> {
  const r = await pool.query('SELECT demo_group FROM public.users WHERE id = $1', [userId]);
  return r.rows[0]?.demo_group === 'fixture';
}

async function audit(pool: Pool, req: Request, action: string, title: string, id: string, clientName: string, meta?: string) {
  await logAudit(pool, { actorId: req.user.id, actorName: req.user.name || req.user.email, action, entity: 'Content', entityRef: title, entityId: id, clientName, meta });
}

const MINE_SQL = (idx: number) => `$${idx} IN (i.writer_id, i.shooter_id, i.creator_id, i.approver_id, i.publisher_id)`;

// A visible item (object-level). With the plan page: leadership sees all clients, everyone else the clients they work with. Without it: only an item
// that names them. `planOnly` is for planning actions, which always need the page. Fictional fixtures only in fixture sessions.
async function loadVisible(pool: Pool, req: Request, id: string, planOnly = false): Promise<any | null> {
  const page = await hasPlanPage(pool, req.user);
  if (!page && planOnly) throw new FlowError(403, 'You do not have access to this page');
  if (!UUID_RE.test(id)) { if (!page) throw new FlowError(403, 'You do not have access to this page'); return null; }
  const fx = await fixtureSession(pool, req.user.id);
  const r = await pool.query(
    `${ITEM_SELECT} WHERE i.id = $2 AND i.archived_at IS NULL AND c.archived_at IS NULL
       AND ($3::boolean OR ($5::boolean AND ${involvedClientSql('c', 1)}) OR ${MINE_SQL(1)}) AND (NOT COALESCE(c.is_test_fixture, false) OR $4::boolean)`,
    [req.user.id, id, isStaffRole(req.user.role), fx, page]);
  if (!r.rows[0] && !page) throw new FlowError(403, 'You do not have access to this page');
  return r.rows[0] || null;
}

const fail = (res: Response, what: string, e: unknown) => {
  if (e instanceof FlowError) return res.status(e.status).json({ error: e.message, ...e.extra });
  if ((e as { code?: string }).code === '23505') return res.status(409).json({ error: 'Someone else just saved the same thing. Refresh and try again' });
  console.error(`content ${what} error:`, e); return res.status(500).json({ error: 'Internal server error' });
};
/** Runs one change in a transaction with the item locked, then the audit lines and notifications. */
async function change(req: Request, id: string, work: (db: PoolClient, after: After, c: any) => Promise<void>) {
  const pool: Pool = req.app.locals.pool, db = await pool.connect(), after = new After();
  try {
    await db.query('BEGIN');
    const c = await lockContent(db, id);
    if (!c || c.archived_at) throw new FlowError(404, 'Content item not found');
    await work(db, after, c);
    await db.query('COMMIT');
  } catch (e) { await db.query('ROLLBACK').catch(() => {}); throw e; } finally { db.release(); }
  await after.run(pool);
}
// Work a planner gives to themself follows the same self-assignment rule as any other task.
const selfApproval = (after: After, req: Request, c: any, task: any) => {
  if (task && c.created_by === req.user.id && (task.assigned_to || []).includes(req.user.id) && task.created_by === req.user.id) after.add(async pool => {
    const asked = await pool.query(`SELECT 1 FROM public.task_approvals WHERE task_id = $1 AND approval_type = 'self_assignment'`, [task.id]);
    if (!asked.rows.length) await requestSelfAssignApproval(pool, req.user, task, task.assigned_to);
  });
};

// People: anyone active may approve or post. The people who produce the work (script, shoot, design, edit) get a task from it, so someone who is not
// leadership or operations may only choose themself or a colleague from the creative departments, never leadership.
async function checkPeople(pool: Pool, req: Request, all: string[], makers: string[]): Promise<void> {
  const bad = await assertAssignable(pool, all);
  if (bad) throw new FlowError(400, bad);
  const others = makers.filter(i => i !== req.user.id);
  if (isStaffRole(req.user.role) || !others.length) return;
  const ok = await pool.query(`SELECT count(*)::int AS n FROM public.users WHERE id = ANY($1) AND department::text IN ('social_media', 'design', 'video') AND role NOT IN ('admin', 'super_admin')`, [others]);
  if (ok.rows[0].n !== new Set(others).size) throw new FlowError(403, 'Creative work can be assigned to the social media, design and video teams');
}
async function checkBranch(pool: Pool, clientId: string, branchId: string | null) {
  if (!branchId) return;
  const b = UUID_RE.test(branchId) ? await pool.query('SELECT 1 FROM public.client_branches WHERE id = $1 AND client_id = $2', [branchId, clientId]) : null;
  if (!b?.rows.length) throw new FlowError(400, 'This branch belongs to a different client');
}
const monthStart = (v: unknown): string | null => (typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v) ? dateOnly(`${v}-01`) : null);
async function openClient(pool: Pool, req: Request, id: unknown) {
  if (typeof id !== 'string' || !UUID_RE.test(id)) throw new FlowError(400, 'Unknown client');
  const c = (await pool.query(
    `SELECT c.id, c.name, c.engagement_status, COALESCE(c.is_test_fixture, false) AS fixture FROM public.clients c
      WHERE c.id = $2 AND c.archived_at IS NULL AND ($3::boolean OR ${involvedClientSql('c', 1)}) AND (NOT COALESCE(c.is_test_fixture, false) OR $4::boolean)`,
    [req.user.id, id, isStaffRole(req.user.role), await fixtureSession(pool, req.user.id)])).rows[0];
  if (!c) throw new FlowError(404, 'Client not found');
  if (c.engagement_status === 'Completed / Historical') throw new FlowError(409, 'Completed / Historical clients take no new content');
  return c;
}
/** An unknown or repeated platform is refused; the main platform always comes first. */
function platformList(main: string, extra: unknown): string[] {
  if (extra === undefined || extra === null) return [main];
  if (!Array.isArray(extra) || extra.some(p => !PLATFORMS.includes(p))) throw new FlowError(400, `platforms must be a list of: ${PLATFORMS.join(', ')}`);
  return [...new Set([main, ...extra])];
}

async function detail(pool: Pool, item: any) {
  const [events, assets] = await Promise.all([
    pool.query(`SELECT e.id, e.kind, e.from_stage AS "fromStage", e.to_stage AS "toStage", e.note, e.changes, e.actor_id AS "actorId", u.name AS "actorName", e.created_at AS "at"
                  FROM public.content_events e LEFT JOIN public.users u ON u.id = e.actor_id WHERE e.content_id = $1 ORDER BY e.created_at, e.id`, [item.id]),
    pool.query(`SELECT a.id, a.kind, a.label, a.url, a.version, a.added_by AS "addedBy", u.name AS "addedByName", a.created_at AS "at"
                  FROM public.content_assets a LEFT JOIN public.users u ON u.id = a.added_by WHERE a.content_id = $1 ORDER BY a.created_at`, [item.id]),
  ]);
  return { ...item, productionSteps: productionSteps(item.contentType), events: events.rows, assets: assets.rows };
}

// ───────────── LIST (calendar window + any still-open item from before it, so a missed post never drops off) ─────────────
router.get('/', planPage, async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  try {
    const today = (await pool.query(`SELECT to_char(${TODAY_SQL}, 'YYYY-MM-DD') AS d`)).rows[0].d as string;
    const from = req.query.from === undefined ? today : dateOnly(req.query.from);
    const addDays = (d: string, n: number) => new Date(new Date(d + 'T00:00:00Z').getTime() + n * 86_400_000).toISOString().slice(0, 10);
    const to = req.query.to === undefined ? (from ? addDays(from, 29) : null) : dateOnly(req.query.to);
    if (!from || !to || to < from) return res.status(400).json({ error: 'from and to must be valid dates (YYYY-MM-DD), to on or after from' });
    if ((new Date(to).getTime() - new Date(from).getTime()) / 86_400_000 >= MAX_SPAN_DAYS) return res.status(400).json({ error: `The window may span at most ${MAX_SPAN_DAYS} days` });

    const params: any[] = [req.user.id, isStaffRole(req.user.role), await fixtureSession(pool, req.user.id), from, to];
    let extra = '';
    if (req.query.clientId !== undefined) {
      if (typeof req.query.clientId !== 'string' || !UUID_RE.test(req.query.clientId)) return res.status(400).json({ error: 'Unknown client' });
      params.push(req.query.clientId); extra += ` AND i.client_id = $${params.length}`;
    }
    if (req.query.platform !== undefined) {
      if (!PLATFORMS.includes(String(req.query.platform))) return res.status(400).json({ error: 'Unknown platform' });
      params.push(req.query.platform); extra += ` AND i.platform = $${params.length}`;
    }
    if (req.query.stage !== undefined) {
      if (!STAGES.includes(String(req.query.stage))) return res.status(400).json({ error: 'Unknown stage' });
      params.push(req.query.stage); extra += ` AND i.stage = $${params.length}`;
    }
    if (req.query.branchId !== undefined) {
      if (typeof req.query.branchId !== 'string' || !UUID_RE.test(req.query.branchId)) return res.status(400).json({ error: 'Unknown branch' });
      params.push(req.query.branchId); extra += ` AND i.branch_id = $${params.length}`;
    }
    if (req.query.contentType !== undefined) {
      if (!CONTENT_TYPES.includes(String(req.query.contentType))) return res.status(400).json({ error: 'Unknown contentType' });
      params.push(req.query.contentType); extra += ` AND i.content_type = $${params.length}`;
    }
    if (req.query.personId !== undefined) { params.push(String(req.query.personId)); extra += ` AND ${MINE_SQL(params.length)}`; }
    const r = await pool.query(
      `${ITEM_SELECT}
       WHERE i.archived_at IS NULL AND c.archived_at IS NULL
         AND (i.planned_date BETWEEN $4 AND $5 OR (i.planned_date < $4 AND i.stage NOT IN ('published', 'cancelled')))
         AND ($2::boolean OR ${involvedClientSql('c', 1)}) AND (NOT COALESCE(c.is_test_fixture, false) OR $3::boolean)${extra}
       ORDER BY i.planned_date, c.name, i.title LIMIT 1000`, params);
    res.json({ from, to, today, timezone: 'Asia/Kolkata', items: r.rows, provenance: { classification: 'DATABASE', note: 'Entered by the team in IGT OS. Published = manually confirmed; no platform is connected.' } });
  } catch (e) { fail(res, 'list', e); }
});

// ───────────── MY CREATIVE WORK (everyone; only items that name the person) ─────────────
router.get('/mine', async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  try {
    let who = req.user.id;
    if (typeof req.query.userId === 'string' && req.query.userId !== who) {
      if (!isStaffRole(req.user.role)) return res.status(403).json({ error: 'You can open only your own work' });
      who = req.query.userId;
    }
    const items = (await pool.query(
      `${ITEM_SELECT} WHERE i.archived_at IS NULL AND c.archived_at IS NULL AND (NOT COALESCE(c.is_test_fixture, false) OR $2::boolean) AND ${MINE_SQL(1)}
         AND (i.stage NOT IN ('published', 'cancelled') OR i.updated_at > now() - interval '30 days')
       ORDER BY COALESCE(i.due_date, i.planned_date), i.title LIMIT 500`, [who, await fixtureSession(pool, req.user.id)])).rows;
    const last = items.length ? (await pool.query(`SELECT DISTINCT ON (content_id) content_id, note, kind FROM public.content_events WHERE content_id = ANY($1::uuid[]) AND kind IN ('revision_requested', 'rejected') ORDER BY content_id, created_at DESC`, [items.map(i => i.id)])).rows : [];
    const feedback = new Map(last.map(r => [r.content_id, r.note]));
    // Whose turn it is: the person doing the current step, the approver while it waits for sign-off, the publisher once it is approved.
    res.json({
      userId: who, today: (await pool.query(`SELECT to_char(${TODAY_SQL}, 'YYYY-MM-DD') AS d`)).rows[0].d,
      items: items.map(i => {
        const raw = { content_type: i.contentType, writer_id: i.writerId, shooter_id: i.shooterId, creator_id: i.creatorId, stage: i.stage, step: i.step, brief: i.brief } as Record<string, any>;
        const working = ['in_production', 'changes_requested', 'rejected'].includes(i.stage), owner = working ? raw[ownerColumn(i.contentType, stepOf(raw))] : null;
        const maker = [i.writerId, i.shooterId, i.creatorId].includes(who);
        const handedIn = working && i.taskStatus === 'in_review';
        return { ...i, lastFeedback: feedback.get(i.id) ?? null, handedIn, maker, myTurn: working ? owner === who && !handedIn : i.stage === 'awaiting_approval' ? i.approverId === who && i.step !== 'client_approval' : ['approved', 'scheduled'].includes(i.stage) && i.publisherId === who };
      }),
    });
  } catch (e) { fail(res, 'mine', e); }
});

// ───────────── MONTHLY DELIVERABLES ─────────────
router.get('/report', planPage, async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  try {
    const month = req.query.month === undefined ? (await pool.query(`SELECT to_char(date_trunc('month', ${TODAY_SQL}), 'YYYY-MM-DD') AS d`)).rows[0].d : monthStart(req.query.month);
    if (!month) return res.status(400).json({ error: 'month must be YYYY-MM' });
    const staff = isStaffRole(req.user.role);
    res.json({ ...(await monthReport(pool, { userId: req.user.id, staff, fixtures: await fixtureSession(pool, req.user.id) }, month)), canSetTargets: staff });
  } catch (e) { fail(res, 'report', e); }
});

// The agreed quantity for a client, branch, format and month. Leadership and operations only. The old number stays in the audit log.
router.put('/targets', requireRole('admin', 'ops'), async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool, b = req.body || {};
  try {
    const month = monthStart(b.month), quantity = b.quantity, repeats = b.repeats !== false, branchId = typeof b.branchId === 'string' && b.branchId ? b.branchId : null;
    if (!month) return res.status(400).json({ error: 'month must be YYYY-MM' });
    if (!TARGET_TYPES.includes(b.contentType)) return res.status(400).json({ error: `contentType must be one of: ${TARGET_TYPES.join(', ')}` });
    if (!Number.isInteger(quantity) || quantity < 0 || quantity > 500) return res.status(400).json({ error: 'quantity must be a whole number from 0 to 500' });
    const c = await openClient(pool, req, b.clientId);
    await checkBranch(pool, c.id, branchId);
    const scope = { userId: req.user.id, staff: true, fixtures: true };
    const now = (await targetsFor(pool, scope, month)).filter(t => t.client_id === c.id && t.branch_id === branchId);
    // "Any video" and separate video formats would count the same reel twice.
    const clash = quantity > 0 && now.find(t => t.target > 0 && (b.contentType === 'any_video' ? VIDEO_TYPES.includes(t.content_type) : VIDEO_TYPES.includes(b.contentType) && t.content_type === 'any_video'));
    if (clash) return res.status(409).json({ error: 'Use either one target for any video, or separate targets for reels, Shorts and long videos. Set the other one to 0 first' });
    const before = now.find(t => t.content_type === b.contentType)?.target ?? null;
    const label = String(b.contentType).replace(/_/g, ' '), ownerReason = safeText(b.ownerReason, 500), noOwner = quantity > (before ?? 0) ? await ownerProblem(pool, c.id) : null; // a smaller promise is always allowed
    if (noOwner && !ownerReason) return res.status(409).json({ error: noOwner, ownerNeeded: true });
    const r = await pool.query(
      `INSERT INTO public.client_deliverables (client_id, branch_id, content_type, starts_month, repeats, quantity_per_month, deliverable_name, deliverable_type, unit, updated_by, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'monthly_recurring', $8, $9, now())
       ON CONFLICT (client_id, COALESCE(branch_id, '00000000-0000-0000-0000-000000000000'::uuid), content_type, starts_month, repeats) WHERE content_type IS NOT NULL
       DO UPDATE SET quantity_per_month = EXCLUDED.quantity_per_month, is_active = true, updated_by = EXCLUDED.updated_by, updated_at = now() RETURNING id`,
      [c.id, branchId, b.contentType, month, repeats, quantity, label[0].toUpperCase() + label.slice(1), VIDEO_TYPES.includes(b.contentType) || b.contentType === 'any_video' ? 'videos' : 'posts', req.user.id]);
    await logAudit(pool, { actorId: req.user.id, actorName: req.user.name || req.user.email, action: 'content_target_set', entity: 'Client', entityRef: c.name, entityId: c.id, clientName: c.name, meta: `${label}, ${b.month}${repeats ? ' onwards' : ' only'}: ${before ?? 'not set'} → ${quantity}${noOwner ? `. Client without an owner, urgent: ${ownerReason}` : ''}` });
    res.json({ id: r.rows[0].id, quantity });
  } catch (e) { fail(res, 'target', e); }
});

// Puts the posts that are still missing for a target on the calendar as ideas, spread over the rest of the month. Counted under a lock, so pressing it twice adds nothing.
router.post('/targets/:id/fill', planPage, async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool, b = req.body || {}, db = await pool.connect();
  try {
    const month = monthStart(b.month);
    if (!month || !UUID_RE.test(req.params.id)) return res.status(400).json({ error: 'Unknown target or month' });
    const all = await targetsFor(pool, { userId: req.user.id, staff: isStaffRole(req.user.role), fixtures: await fixtureSession(pool, req.user.id) }, month), t = all.find(x => x.id === req.params.id);
    if (!t) return res.status(404).json({ error: 'Target not found for this month' });
    const c = await openClient(pool, req, t.client_id);
    const type = t.content_type === 'any_video' ? 'reel' : t.content_type;
    const platform = PLATFORMS.includes(b.platform) ? b.platform : ({ gbp_post: 'google_business', facebook_post: 'facebook', linkedin_post: 'linkedin', short: 'youtube', video: 'youtube' } as Record<string, string>)[type] ?? 'instagram';
    await db.query('BEGIN');
    await db.query('SELECT 1 FROM public.client_deliverables WHERE id = $1 FOR UPDATE', [t.id]);
    const items = (await db.query(`SELECT i.client_id, i.branch_id, i.content_type FROM public.content_items i WHERE i.client_id = $1 AND i.archived_at IS NULL AND i.stage <> 'cancelled' AND ${MONTH_SQL} = $2::date`, [t.client_id, month])).rows;
    const have = items.filter(i => targetFor(all, i)?.id === t.id).length, missing = Math.max(0, t.target - have);
    const range = (await db.query(`SELECT to_char(GREATEST($1::date, ${TODAY_SQL} + 1), 'YYYY-MM-DD') AS a, to_char(($1::date + interval '1 month')::date - 1, 'YYYY-MM-DD') AS z`, [month])).rows[0];
    if (missing && range.a > range.z) throw new FlowError(409, 'This month has no days left to plan');
    const span = Math.round((Date.parse(range.z) - Date.parse(range.a)) / 86_400_000) + 1, name = String(t.content_type === 'any_video' ? 'Video' : type).replace(/_/g, ' ');
    for (let n = 0; n < missing; n++) {
      const day = new Date(Date.parse(range.a) + Math.floor(((n + 0.5) * span) / missing) * 86_400_000).toISOString().slice(0, 10);
      const title = `${name[0].toUpperCase()}${name.slice(1)} ${have + n + 1} of ${t.target}: topic to be decided`;
      const id = (await db.query(
        `INSERT INTO public.content_items (client_id, branch_id, title, platform, content_type, step, planned_date, deliverable_month, stage_since, source, created_by, needs_client_approval)
         VALUES ($1, $2, $3, $4, $5, 'idea', $6, $7, now(), $8, $9, true) RETURNING id`, [t.client_id, t.branch_id, title, platform, type, day, month, c.fixture ? 'fixture' : 'manual', req.user.id])).rows[0].id;
      await db.query('INSERT INTO public.content_publications (content_id, platform) VALUES ($1, $2)', [id, platform]);
      await db.query(`INSERT INTO public.content_events (content_id, kind, to_stage, note, actor_id) VALUES ($1, 'created', 'planned', 'From the monthly target', $2)`, [id, req.user.id]);
    }
    await db.query('COMMIT');
    if (missing) await logAudit(pool, { actorId: req.user.id, actorName: req.user.name || req.user.email, action: 'content_plan_filled', entity: 'Client', entityRef: c.name, entityId: c.id, clientName: c.name, meta: `${missing} ${name} planned for ${b.month}` });
    res.status(missing ? 201 : 200).json({ created: missing });
  } catch (e) { await db.query('ROLLBACK').catch(() => {}); fail(res, 'fill', e); } finally { db.release(); }
});

router.get('/:id', async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  try {
    const item = await loadVisible(pool, req, req.params.id);
    if (!item) return res.status(404).json({ error: 'Content item not found' });
    res.json(await detail(pool, item));
  } catch (e) { fail(res, 'get', e); }
});

// ───────────── CREATE ─────────────
const TEXTS: [string, string, number][] = [['brief', 'brief', 4000], ['script', 'script', 10000], ['caption', 'caption', 3000], ['hashtags', 'hashtags', 1000]];
const PEOPLE: [string, string, string][] = [['writerId', 'writer_id', 'writer'], ['shooterId', 'shooter_id', 'shooting'], ['creatorId', 'creator_id', 'creator'], ['approverId', 'approver_id', 'approver'], ['publisherId', 'publisher_id', 'publisher']];
const MAKERS = ['writerId', 'shooterId', 'creatorId'];
const person = (v: unknown) => (typeof v === 'string' && v ? v : null);

router.post('/', planPage, async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  const b = req.body || {};
  const title = text(b.title, 200), plannedDate = dateOnly(b.plannedDate), dueDate = dateOnly(b.dueDate);
  if (!title) return res.status(400).json({ error: 'A title is required' });
  if (!plannedDate) return res.status(400).json({ error: 'plannedDate must be a valid date (YYYY-MM-DD)' });
  if (b.dueDate && !dueDate) return res.status(400).json({ error: 'dueDate must be a valid date (YYYY-MM-DD)' });
  if (dueDate && dueDate > plannedDate) return res.status(400).json({ error: 'The creative must be due on or before the publishing day' });
  if (!PLATFORMS.includes(b.platform)) return res.status(400).json({ error: `platform must be one of: ${PLATFORMS.join(', ')}` });
  if (!CONTENT_TYPES.includes(b.contentType)) return res.status(400).json({ error: `contentType must be one of: ${CONTENT_TYPES.join(', ')}` });
  const month = b.deliverableMonth ? monthStart(b.deliverableMonth) : `${plannedDate.slice(0, 7)}-01`;
  if (!month) return res.status(400).json({ error: 'deliverableMonth must be YYYY-MM' });
  let db: PoolClient | undefined;
  try {
    const c = await openClient(pool, req, b.clientId), platforms = platformList(b.platform, b.platforms), branchId = person(b.branchId);
    await checkBranch(pool, c.id, branchId);
    const chosen = PEOPLE.map(([k]) => person(b[k]));
    await checkPeople(pool, req, chosen.filter((x): x is string => !!x), MAKERS.map(k => person(b[k])).filter((x): x is string => !!x));
    const texts = TEXTS.map(([k, , max]) => text(b[k], max));
    db = await pool.connect();
    await db.query('BEGIN');
    const id = (await db.query(
      `INSERT INTO public.content_items (client_id, branch_id, title, platform, content_type, step, planned_date, due_date, deliverable_month, stage_since, needs_client_approval, source, created_by, ${[...TEXTS, ...PEOPLE].map(x => x[1]).join(', ')})
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now(), $10, $11, $12, ${[...TEXTS, ...PEOPLE].map((_, i) => `$${i + 13}`).join(', ')}) RETURNING id`,
      [c.id, branchId, title, b.platform, b.contentType, texts[0] ? 'brief' : 'idea', plannedDate, dueDate, month, b.needsClientApproval === true, c.fixture ? 'fixture' : 'manual', req.user.id, ...texts, ...chosen])).rows[0].id;
    for (const p of platforms) await db.query('INSERT INTO public.content_publications (content_id, platform) VALUES ($1, $2)', [id, p]);
    await db.query(`INSERT INTO public.content_events (content_id, kind, to_stage, actor_id) VALUES ($1, 'created', 'planned', $2)`, [id, req.user.id]);
    await db.query('COMMIT');
    await audit(pool, req, 'content_created', title, id, c.name, `${platforms.join(', ')} ${b.contentType} for ${plannedDate}`);
    res.status(201).json(await detail(pool, await loadVisible(pool, req, id)));
  } catch (e) { await db?.query('ROLLBACK').catch(() => {}); fail(res, 'create', e); } finally { db?.release(); }
});

// ───────────── EDIT (never the stage - that only moves through /transition). Earlier wording is kept in the history. ─────────────
router.patch('/:id', async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  const b = req.body || {};
  try {
    const page = await hasPlanPage(pool, req.user);
    const item = await loadVisible(pool, req, req.params.id);
    if (!item) return res.status(404).json({ error: 'Content item not found' });
    // Without the plan page a person writes the words of their own post; dates, people and platforms belong to the plan.
    const own = ['script', 'caption', 'hashtags'];
    if (!page && Object.keys(b).some(k => !own.includes(k))) return res.status(403).json({ error: 'You can change only the script, caption and hashtags of this post' });
    if (!page && ![item.writerId, item.shooterId, item.creatorId, item.publisherId].includes(req.user.id)) return res.status(403).json({ error: 'You can read this post but not change it' });
    const set: Record<string, any> = {}, changed: string[] = [], before: Record<string, any> = {};
    const add = (col: string, val: any, name: string, old: any) => { if ((val ?? null) === (old ?? null)) return; set[col] = val; changed.push(name); before[name] = old ?? null; };
    if (b.title !== undefined) { const t = text(b.title, 200); if (!t) return res.status(400).json({ error: 'A title is required' }); add('title', t, 'title', item.title); }
    for (const [key, col, max] of TEXTS) if (b[key] !== undefined) add(col, text(b[key], max), key, item[key]);
    if (b.platform !== undefined) { if (!PLATFORMS.includes(b.platform)) return res.status(400).json({ error: 'Unknown platform' }); add('platform', b.platform, 'platform', item.platform); }
    if (b.contentType !== undefined) { if (!CONTENT_TYPES.includes(b.contentType)) return res.status(400).json({ error: 'Unknown contentType' }); add('content_type', b.contentType, 'contentType', item.contentType); }
    if (b.plannedDate !== undefined) { const d = dateOnly(b.plannedDate); if (!d) return res.status(400).json({ error: 'plannedDate must be a valid date (YYYY-MM-DD)' }); add('planned_date', d, 'plannedDate', item.plannedDate); }
    if (b.dueDate !== undefined) { const d = b.dueDate ? dateOnly(b.dueDate) : null; if (b.dueDate && !d) return res.status(400).json({ error: 'dueDate must be a valid date (YYYY-MM-DD)' }); add('due_date', d, 'dueDate', item.dueDate); }
    if (b.deliverableMonth !== undefined) { const m = monthStart(b.deliverableMonth); if (!m) return res.status(400).json({ error: 'deliverableMonth must be YYYY-MM' }); add('deliverable_month', m, 'deliverableMonth', `${item.deliverableMonth}-01`); }
    if (b.branchId !== undefined) { const v = person(b.branchId); await checkBranch(pool, item.clientId, v); add('branch_id', v, 'branch', item.branchId); }
    if (b.needsClientApproval !== undefined) add('needs_client_approval', b.needsClientApproval === true, 'client approval', item.needsClientApproval);
    const newPeople: string[] = [], newMakers: string[] = [];
    for (const [key, col, name] of PEOPLE) if (b[key] !== undefined) {
      const v = person(b[key]); if (v && v !== item[key]) { newPeople.push(v); if (MAKERS.includes(key)) newMakers.push(v); }
      add(col, v, name, item[key]);
    }
    const platforms = b.platforms !== undefined || set.platform ? platformList(set.platform ?? item.platform, b.platforms ?? item.publications.map((p: any) => p.platform).filter((p: string) => p !== item.platform)) : null;
    const samePlatforms = !platforms || (platforms.length === item.publications.length && platforms.every(p => item.publications.some((x: any) => x.platform === p)));
    if (!samePlatforms) changed.push('platforms');
    if (!changed.length) return Object.keys(b).length ? res.json(await detail(pool, item)) : res.status(400).json({ error: 'Nothing to change' });
    if (item.stage === 'published' && changed.some(n => ['platform', 'platforms', 'contentType', 'plannedDate', 'dueDate', 'branch', 'deliverableMonth'].includes(n))) return res.status(409).json({ error: 'A published post keeps its platform, type, date, branch and month' });
    if (set.due_date && set.due_date > (set.planned_date ?? item.plannedDate)) return res.status(400).json({ error: 'The creative must be due on or before the publishing day' });
    if (set.content_type && !['planned', 'approved', 'scheduled', 'cancelled'].includes(item.stage) && mainStep(set.content_type) !== mainStep(item.contentType)) return res.status(409).json({ error: 'Work has started, so the format can change only within video or within design' });
    await checkPeople(pool, req, newPeople, newMakers);
    await change(req, item.id, async (db, after, c) => {
      if (Object.keys(set).length) {
        const keys = Object.keys(set);
        await db.query(`UPDATE public.content_items SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`, [c.id, ...keys.map(k => set[k])]);
        Object.assign(c, set);
        if (c.stage === 'planned' && 'brief' in set) await db.query('UPDATE public.content_items SET step = $2 WHERE id = $1', [c.id, set.brief ? 'brief' : 'idea']);
      }
      if (platforms && !samePlatforms) {
        const live = item.publications.filter((p: any) => p.publishedAt && !platforms.includes(p.platform));
        if (live.length) throw new FlowError(409, `Already live on ${live[0].platform.replace('_', ' ')}, so that platform stays`);
        await db.query('DELETE FROM public.content_publications WHERE content_id = $1 AND NOT (platform = ANY($2))', [c.id, platforms]);
        for (const p of platforms) await db.query('INSERT INTO public.content_publications (content_id, platform) VALUES ($1, $2) ON CONFLICT DO NOTHING', [c.id, p]);
      }
      // The open production task follows the plan: title, brief, branch, due day and person.
      if (['in_production', 'changes_requested', 'rejected'].includes(c.stage)) {
        const step = stepOf(c), t = await stepTask(db, c.id, step);
        if (t) await db.query(`UPDATE public.tasks SET title = regexp_replace(title, '^([A-Za-z]+): .*$', '\\1: ') || $2, description = $3, branch_id = $4, deadline_date = CASE WHEN $6::boolean THEN $5::date ELSE deadline_date END, updated_at = now() WHERE id = $1`,
          [t.id, c.title, c.brief, c.branch_id, c.due_date || c.planned_date, 'due_date' in set || ('planned_date' in set && !c.due_date)]);
        if (ownerColumn(c.content_type, step) in set) selfApproval(after, req, c, await ensureStepTask(db, after, c, step, req.user));
      }
      const kept = Object.fromEntries(Object.entries(before).filter(([k]) => ['title', 'brief', 'script', 'caption', 'hashtags', 'plannedDate', 'dueDate'].includes(k)));
      await db.query(`INSERT INTO public.content_events (content_id, kind, note, actor_id, changes) VALUES ($1, 'edited', $2, $3, $4)`, [c.id, `Changed: ${changed.join(', ')}`, req.user.id, Object.keys(kept).length ? JSON.stringify({ before: kept }) : null]);
      if ('planned_date' in set) after.add(p => notify(p, { to: [c.creator_id, c.publisher_id, c.approver_id], actorId: req.user.id, type: 'status_change', taskId: c.task_id, message: `Publishing day moved to ${set.planned_date}: ${c.title}` }));
    });
    await audit(pool, req, 'content_edited', item.title, item.id, item.clientName, changed.join(', '));
    res.json(await detail(pool, await loadVisible(pool, req, item.id)));
  } catch (e) { fail(res, 'edit', e); }
});

// ───────────── STAGE TRANSITION (row-locked: two people pressing the same button change it exactly once) ─────────────
router.post('/:id/transition', async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  const b = req.body || {};
  const to = typeof b.to === 'string' ? b.to : '';
  if (!STAGES.includes(to)) return res.status(400).json({ error: `to must be one of: ${STAGES.join(', ')}` });
  try {
    const visible = await loadVisible(pool, req, req.params.id);
    if (!visible) return res.status(404).json({ error: 'Content item not found' });
    const url = httpUrl(b.publishedUrl);
    let kind = '', from = '';
    await change(req, visible.id, async (db, after, c) => {
      from = c.stage;
      if (typeof b.expectedVersion === 'string' && (await db.query(`SELECT ${contentVersionSql('i')} AS v FROM public.content_items i WHERE i.id = $1`, [c.id])).rows[0].v !== b.expectedVersion) throw new FlowError(409, STALE);
      if (from === 'planned' && to === 'in_production' && !canPlan(c, req.user) && !(await hasPlanPage(pool, req.user))) throw new FlowError(403, 'The person who plans this post starts its production');
      if (to === 'published') {
        if (url === false) throw new FlowError(400, 'publishedUrl must be an http(s) link');
        if (b.platform !== undefined && !PLATFORMS.includes(b.platform)) throw new FlowError(400, 'Unknown platform');
      }
      const publishedAt = b.publishedAt === undefined ? new Date() : instant(b.publishedAt);
      if (to === 'published' && !publishedAt) throw new FlowError(400, 'publishedAt must be a valid date and time');
      kind = await moveContent(db, after, c, {
        to, step: b.step === undefined ? undefined : String(b.step), note: text(b.note, 1000), scheduledAt: instant(b.scheduledAt), platform: b.platform, url: url || null, urlKey: linkKey(url || null), publishedAt: publishedAt || undefined,
        clientApprovedBy: text(b.clientApprovedBy, 120),
      }, req.user);
      if (to === 'in_production') selfApproval(after, req, c, await stepTask(db, c.id, stepOf(c)));
    });
    await audit(pool, req, `content_${kind}`, visible.title, visible.id, visible.clientName, `${from} → ${to}`);
    res.json(await detail(pool, await loadVisible(pool, req, visible.id)));
  } catch (e) { fail(res, 'transition', e); }
});

// A blocker sits on top of the stage: the post keeps its place and continues from there once it is cleared.
router.post('/:id/block', async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool, reason = text(req.body?.reason, 500);
  if (!reason) return res.status(400).json({ error: 'Say what is blocking this post' });
  try {
    const item = await loadVisible(pool, req, req.params.id);
    if (!item) return res.status(404).json({ error: 'Content item not found' });
    await change(req, item.id, (db, after, c) => blockContent(db, after, c, reason, req.user));
    await audit(pool, req, 'content_blocked', item.title, item.id, item.clientName, reason);
    res.json(await detail(pool, await loadVisible(pool, req, item.id)));
  } catch (e) { fail(res, 'block', e); }
});
router.post('/:id/unblock', async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  try {
    const item = await loadVisible(pool, req, req.params.id);
    if (!item) return res.status(404).json({ error: 'Content item not found' });
    await change(req, item.id, (db, after, c) => blockContent(db, after, c, null, req.user));
    await audit(pool, req, 'content_unblocked', item.title, item.id, item.clientName);
    res.json(await detail(pool, await loadVisible(pool, req, item.id)));
  } catch (e) { fail(res, 'unblock', e); }
});

// ───────────── ASSET LINKS (documents / creatives / references) ─────────────
router.post('/:id/assets', async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  const b = req.body || {};
  const label = text(b.label, 120), url = httpUrl(b.url);
  if (!label) return res.status(400).json({ error: 'A label is required' });
  if (!url) return res.status(400).json({ error: 'url must be an http(s) link' });
  if (!ASSET_KINDS.includes(b.kind)) return res.status(400).json({ error: `kind must be one of: ${ASSET_KINDS.join(', ')}` });
  try {
    const item = await loadVisible(pool, req, req.params.id);
    if (!item) return res.status(404).json({ error: 'Content item not found' });
    if (item.assetCount >= MAX_ASSETS) return res.status(409).json({ error: `At most ${MAX_ASSETS} links per post` });
    await pool.query('INSERT INTO public.content_assets (content_id, kind, label, url, added_by, version) VALUES ($1,$2,$3,$4,$5,$6)', [item.id, b.kind, label, url, req.user.id, item.revisionCount + 1]);
    await pool.query(`INSERT INTO public.content_events (content_id, kind, note, actor_id, changes) VALUES ($1, 'asset_added', $2, $3, $4)`, [item.id, `${b.kind}: ${label}`, req.user.id, JSON.stringify({ url, version: item.revisionCount + 1 })]);
    await audit(pool, req, 'content_asset_added', item.title, item.id, item.clientName, `${b.kind}: ${label}`);
    res.status(201).json(await detail(pool, await loadVisible(pool, req, item.id)));
  } catch (e) { fail(res, 'asset add', e); }
});

router.delete('/:id/assets/:assetId', async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  try {
    const item = await loadVisible(pool, req, req.params.id);
    if (!item || !UUID_RE.test(req.params.assetId)) return res.status(404).json({ error: 'Not found' });
    const r = await pool.query('DELETE FROM public.content_assets WHERE id = $1 AND content_id = $2 RETURNING label, kind, url', [req.params.assetId, item.id]);
    if (!r.rows.length) return res.status(404).json({ error: 'Not found' });
    await pool.query(`INSERT INTO public.content_events (content_id, kind, note, actor_id, changes) VALUES ($1, 'asset_removed', $2, $3, $4)`, [item.id, `${r.rows[0].kind}: ${r.rows[0].label}`, req.user.id, JSON.stringify({ url: r.rows[0].url })]);
    await audit(pool, req, 'content_asset_removed', item.title, item.id, item.clientName, `${r.rows[0].kind}: ${r.rows[0].label}`);
    res.json(await detail(pool, await loadVisible(pool, req, item.id)));
  } catch (e) { fail(res, 'asset delete', e); }
});

// ───────────── ARCHIVE (leadership only; history kept) ─────────────
router.delete('/:id', async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  try {
    if (!isStaffRole(req.user.role)) return res.status(403).json({ error: 'Only leadership can archive a content item' });
    const item = await loadVisible(pool, req, req.params.id, true);
    if (!item) return res.status(404).json({ error: 'Content item not found' });
    await pool.query(`UPDATE public.tasks SET status = 'cancelled', updated_at = now() WHERE content_id = $1 AND status NOT IN ('done', 'cancelled')`, [item.id]);
    await pool.query('UPDATE public.content_items SET archived_at = now(), updated_at = now() WHERE id = $1', [item.id]);
    await pool.query(`INSERT INTO public.content_events (content_id, kind, note, actor_id) VALUES ($1, 'edited', 'Archived', $2)`, [item.id, req.user.id]);
    await audit(pool, req, 'content_archived', item.title, item.id, item.clientName);
    res.json({ archived: true });
  } catch (e) { fail(res, 'archive', e); }
});

export default router;
