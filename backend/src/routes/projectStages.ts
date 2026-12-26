import { Router, Request, Response } from 'express';
import { Pool, PoolClient } from 'pg';
import { requireAuth } from '../middleware/auth';
import { logAudit } from '../lib/auditLog';
import { isStaffRole } from '../lib/access';
import { assertAssignable } from '../lib/clientAccess';
import { UUID_RE } from '../lib/projectAccess';
import { notify } from '../lib/notify';
import { STAGE_KINDS } from '../lib/projectStages';
import { projectViewSql } from './projects';

// Stage changes of a project's delivery workflow. Mounted under /api/projects.
const router = Router();
const text = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const day = (v: unknown): string | null | undefined => (v === undefined ? undefined : v === null || v === '' ? null : typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);

const STAGE_SELECT = `SELECT s.*, u.name AS owner_name, cu.name AS completed_by_name FROM public.project_stages s
  LEFT JOIN public.users u ON u.id = s.owner_id LEFT JOIN public.users cu ON cu.id = s.completed_by`;
export const loadStages = async (pool: Pool, projectId: string) => (await pool.query(`${STAGE_SELECT} WHERE s.project_id = $1 ORDER BY s.position`, [projectId])).rows;

// GET /api/projects/stages/open - every stage in progress on projects the caller can see: what is waiting, on whom, until when.
router.get('/stages/open', requireAuth, async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  try {
    const r = await pool.query(
      `SELECT s.id, s.project_id, s.name, s.kind, s.status, s.due_date, s.owner_id, s.blocked_reason, s.revisions, u.name AS owner_name,
              p.name AS project_name, p.workflow, p.lead_id, p.client_id, c.name AS client_name, b.name AS branch_name
       FROM public.project_stages s JOIN public.projects p ON p.id = s.project_id JOIN public.clients c ON c.id = p.client_id
       LEFT JOIN public.client_branches b ON b.id = p.branch_id LEFT JOIN public.users u ON u.id = s.owner_id
       WHERE s.status IN ('active', 'blocked') AND p.archived_at IS NULL AND p.status IN ('planned', 'active') AND ($1::boolean OR ${projectViewSql('p', 2)})
       ORDER BY (s.status = 'blocked') DESC, s.due_date NULLS LAST, p.name LIMIT 300`, [isStaffRole(req.user.role), req.user.id]);
    res.json(r.rows);
  } catch (e) { console.error('open stages error:', e); res.status(500).json({ error: 'Internal server error' }); }
});

interface Ctx { db: PoolClient; project: any; lead: boolean }
/** Loads and locks the project (one stage change at a time), then runs `fn` in a transaction. `fn` returns [status, body]. */
async function withProject(req: Request, res: Response, fn: (c: Ctx) => Promise<[number, any]>) {
  const pool: Pool = req.app.locals.pool;
  if (!UUID_RE.test(req.params.id)) return res.status(404).json({ error: 'Project not found' });
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const staff = isStaffRole(req.user.role);
    const p = (await db.query(`SELECT p.* FROM public.projects p WHERE p.id = $1 AND ($2::boolean OR ${projectViewSql('p', 3)}) FOR UPDATE OF p`, [req.params.id, staff, req.user.id])).rows[0];
    const [code, body]: [number, any] = !p ? [404, { error: 'Project not found' }]
      : p.archived_at || ['completed', 'cancelled'].includes(p.status) ? [409, { error: 'This project is closed. Reopen it to change its stages.' }]
      : await fn({ db, project: p, lead: staff || p.lead_id === req.user.id });
    await db.query(code < 400 ? 'COMMIT' : 'ROLLBACK');
    res.status(code).json(code < 400 ? await loadStages(pool, req.params.id) : body);
  } catch (e) {
    await db.query('ROLLBACK').catch(() => {});
    console.error('stage error:', e);
    res.status(500).json({ error: 'Internal server error' });
  } finally { db.release(); }
}
async function record(req: Request, db: PoolClient, project: any, action: string, note: string) {
  await db.query(`INSERT INTO public.project_events (project_id, event_type, note, actor_id) VALUES ($1, 'stage', $2, $3)`, [project.id, note, req.user.id]);
  await logAudit(db as any, { actorId: req.user.id, actorName: req.user.name || req.user.email, action, entity: 'Project', entityRef: project.name, entityId: project.id, meta: note });
}

// Add a milestone or an extra step at the end. Project lead or staff.
router.post('/:id/stages', requireAuth, (req: Request, res: Response) => withProject(req, res, async ({ db, project, lead }) => {
  if (!lead) return [403, { error: 'Only the project lead or operations can add a stage' }];
  const name = text(req.body?.name, 120), kind = req.body?.kind ?? 'work', due = day(req.body?.dueDate), ownerId = req.body?.ownerId || project.lead_id;
  if (!name) return [400, { error: 'name is required' }];
  if (!STAGE_KINDS.includes(kind)) return [400, { error: `kind must be one of: ${STAGE_KINDS.join(', ')}` }];
  if (!ownerId) return [400, { error: 'Choose who is responsible for this stage' }];
  if (await assertAssignable(req.app.locals.pool, [String(ownerId)])) return [400, { error: 'The owner must be an active employee' }];
  const last = (await db.query(`SELECT COALESCE(max(position), 0) AS n, bool_and(status = 'done') AS all_done FROM public.project_stages WHERE project_id = $1`, [project.id])).rows[0];
  await db.query(`INSERT INTO public.project_stages (project_id, position, name, kind, status, owner_id, due_date) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [project.id, last.n + 1, name, kind, last.all_done !== false ? 'active' : 'pending', ownerId, due ?? null]);
  await record(req, db, project, 'project_stage_added', `Stage added: ${name}`);
  return [200, null];
}));

const ACTIONS = ['complete', 'approve', 'request_changes', 'block', 'unblock', 'update'];
router.patch('/:id/stages/:stageId', requireAuth, (req: Request, res: Response) => withProject(req, res, async ({ db, project, lead }) => {
  const b = req.body || {}, action = b.action, pool: Pool = req.app.locals.pool;
  if (!ACTIONS.includes(action)) return [400, { error: `action must be one of: ${ACTIONS.join(', ')}` }];
  if (!UUID_RE.test(req.params.stageId)) return [404, { error: 'Stage not found' }];
  const stages = (await db.query('SELECT * FROM public.project_stages WHERE project_id = $1 ORDER BY position', [project.id])).rows;
  const s = stages.find(x => x.id === req.params.stageId);
  if (!s) return [404, { error: 'Stage not found' }];
  const owner = s.owner_id === req.user.id, note = text(b.note, 1000);
  const set = (id: string, sql: string, ...v: any[]) => db.query(`UPDATE public.project_stages SET ${sql}, updated_at = now() WHERE id = $1`, [id, ...v]);

  if (action === 'update') {
    if (!lead) return [403, { error: 'Only the project lead or operations can change the owner or due date' }];
    const due = day(b.dueDate);
    if (b.dueDate !== undefined && due === undefined) return [400, { error: 'dueDate must be a date' }];
    if (b.ownerId && await assertAssignable(pool, [String(b.ownerId)])) return [400, { error: 'The owner must be an active employee' }];
    if (b.ownerId !== undefined && !b.ownerId) return [400, { error: 'Every stage needs someone responsible' }];
    await set(s.id, 'owner_id = COALESCE($2, owner_id), due_date = CASE WHEN $3::boolean THEN $4::date ELSE due_date END', b.ownerId || null, due !== undefined, due ?? null);
    if (b.ownerId && b.ownerId !== s.owner_id) await notify(pool, { to: [b.ownerId], actorId: req.user.id, type: 'assignment', message: `You are responsible for "${s.name}" on ${project.name}` });
    await record(req, db, project, 'project_stage_updated', `${s.name}: owner or due date changed`);
    return [200, null];
  }

  if (s.status === 'done') return [409, { error: 'This stage is already finished' }];
  if (s.status === 'pending') return [409, { error: 'Finish the earlier stages first' }];
  if (!lead && !owner) return [403, { error: 'Only the stage owner, the project lead or operations can do this' }];

  if (action === 'block') {
    if (!note) return [400, { error: 'Say what is blocking this stage' }];
    await set(s.id, `status = 'blocked', blocked_reason = $2`, note);
    await record(req, db, project, 'project_stage_blocked', `${s.name} blocked: ${note}`);
    await notify(pool, { to: [project.lead_id], actorId: req.user.id, type: 'status_change', message: `"${s.name}" on ${project.name} is blocked: ${note}` });
    return [200, null];
  }
  if (action === 'unblock') {
    if (s.status !== 'blocked') return [409, { error: 'This stage is not blocked' }];
    await set(s.id, `status = 'active', blocked_reason = NULL`);
    await record(req, db, project, 'project_stage_unblocked', `${s.name} unblocked${note ? `: ${note}` : ''}`);
    return [200, null];
  }
  if (s.status === 'blocked') return [409, { error: 'Clear the blocker first' }];

  const gate = s.kind === 'review' || s.kind === 'client_approval';
  // Reviews, client answers and releases are recorded by the lead or operations, not by whoever did the work.
  if (s.kind !== 'work' && !lead) return [403, { error: 'Only the project lead or operations can decide this stage' }];
  if (action === 'request_changes') {
    if (!gate) return [400, { error: 'Changes can only be requested at a review or approval stage' }];
    if (!note) return [400, { error: 'Say what needs to change' }];
    const back = stages.filter(x => x.position < s.position && x.kind === 'work').pop();
    if (!back) return [409, { error: 'There is no earlier work stage to return to' }];
    // Everything between the reopened work and this stage has to be checked again.
    await db.query(`UPDATE public.project_stages SET status = 'pending', completed_at = NULL, completed_by = NULL, approved_by_client = NULL, updated_at = now() WHERE project_id = $1 AND position > $2 AND position <= $3`, [project.id, back.position, s.position]);
    await set(s.id, 'revisions = revisions + 1');
    await set(back.id, `status = 'active', completed_at = NULL, completed_by = NULL`);
    await record(req, db, project, 'project_changes_requested', `${s.name}: changes requested, back to ${back.name}: ${note}`);
    await notify(pool, { to: [back.owner_id], actorId: req.user.id, type: 'status_change', message: `Changes requested on ${project.name} (${s.name}): ${note}` });
    return [200, null];
  }
  if ((action === 'approve') !== gate) return [400, { error: gate ? 'This stage needs an approval or a request for changes' : 'This stage is finished with "complete"' }];
  const client = text(b.approvedByClient, 200);
  if (s.kind === 'client_approval' && !client) return [400, { error: 'Enter the name of the client contact who approved' }];

  await set(s.id, `status = 'done', completed_at = now(), completed_by = $2, approved_by_client = $3`, req.user.id, s.kind === 'client_approval' ? client : null);
  const next = stages.find(x => x.position > s.position && x.status === 'pending');
  if (next) {
    await set(next.id, `status = 'active'`);
    await notify(pool, { to: [next.owner_id], actorId: req.user.id, type: 'status_change', message: `${project.name}: "${s.name}" is finished. "${next.name}" is next.` });
  }
  await record(req, db, project, gate ? 'project_stage_approved' : s.kind === 'release' ? 'project_released' : 'project_stage_completed',
    `${s.name} ${gate ? 'approved' : 'finished'}${client && s.kind === 'client_approval' ? ` by ${client} (client)` : ''}${note ? `: ${note}` : ''}`);
  return [200, null];
}));

export default router;
