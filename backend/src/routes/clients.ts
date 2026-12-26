import { Router, Request, Response } from 'express';
import { Pool } from 'pg';
import { requireAuth, requireRole, requireAccess } from '../middleware/auth';
import { canSeeFinance, taskVisibleSql, withoutFinance } from '../lib/access';
import { TODAY_SQL, deadlineDaySql } from '../lib/businessDate';
import { projectViewSql } from './projects';
import { logAudit } from '../lib/auditLog';
import { ENGAGEMENT_STATUSES, CONTRACT_MIRROR, EngagementStatus } from '../lib/clientEngagement';
import { isStaffRole, involvedClientSql, canAccessClient, ASSIGNMENT_FUNCTIONS } from '../lib/clientAccess';
import { loadFinSettings, loadInvoices } from '../lib/finance';
import { ownedClients } from '../lib/ownership';

const router = Router();
const BILLING_COLUMNS = ['id', 'name', 'short_code', 'color_hex', 'engagement_status', 'contract_status', 'is_test_fixture', 'monthly_retainer_inr'].join(', c.');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

router.get('/', requireAuth, async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  if (!pool) return res.status(500).json({ error: 'Database not configured' });

  try {
    if (isStaffRole(req.user.role)) {
      // Archived clients stay on record but are left out unless explicitly requested.
      const includeArchived = req.query.includeArchived === 'true';
      const result = await pool.query(`SELECT * FROM public.clients WHERE ($1::boolean OR archived_at IS NULL) ORDER BY name ASC`, [includeArchived]);
      return res.json(result.rows.map(c => withoutFinance(req.user, c)));
    }
    // Finance: every client, but only the billing side.
    if (canSeeFinance(req.user)) {
      const all = await pool.query(`SELECT c.${BILLING_COLUMNS} FROM public.clients c WHERE c.archived_at IS NULL ORDER BY c.name ASC`);
      return res.json(all.rows);
    }
    // Everyone else: only clients they are involved with, minimal columns.
    const result = await pool.query(
      `SELECT c.id, c.name, c.short_code, c.color_hex, c.engagement_status, c.contract_status, c.is_test_fixture FROM public.clients c
       WHERE c.archived_at IS NULL AND ${involvedClientSql('c', 1)} ORDER BY c.name ASC`, [req.user.id]);
    res.json(result.rows);
  } catch (error: any) {
    console.error('Error fetching clients:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Quick-add: name + short code only. Everything else (retainer, contact, etc.) is
// filled in later from the Clients page — this exists so a client can be created
// inline from the New Task modal without leaving the flow. Admin and operations only.
router.post('/', requireAuth, requireRole('admin', 'ops'), async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  if (!pool) return res.status(500).json({ error: 'Database not configured' });

  const name = (req.body.name || '').trim();
  const shortCode = (req.body.shortCode || '').trim().toUpperCase();

  if (!name) return res.status(400).json({ error: 'name is required' });
  if (shortCode.length < 3 || shortCode.length > 4) {
    return res.status(400).json({ error: 'shortCode must be 3-4 characters' });
  }

  try {
    const result = await pool.query(
      `INSERT INTO public.clients (name, short_code, category)
       VALUES ($1, $2, 'other')
       RETURNING *`,
      [name, shortCode]
    );
    logAudit(pool, {
      actorId: req.user.id,
      actorName: req.user.name || req.user.email,
      action: 'client_created',
      entity: 'Client',
      entityRef: result.rows[0].name,
      entityId: result.rows[0].id,
      clientName: result.rows[0].name,
    });
    res.status(201).json(withoutFinance(req.user, result.rows[0]));
  } catch (error: any) {
    if (error.code === '23505') {
      return res.status(409).json({ error: `A client with code "${shortCode}" already exists` });
    }
    console.error('Error creating client:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.get('/:id', requireAuth, async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  if (!pool) return res.status(500).json({ error: 'Database not configured' });

  try {
    const { id } = req.params;
    if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(404).json({ error: 'Client not found' });
    const staff = isStaffRole(req.user.role), finance = canSeeFinance(req.user);
    if (!staff && !finance && !(await canAccessClient(pool, req.user, id))) return res.status(404).json({ error: 'Client not found' });
    const result = await pool.query(`SELECT ${staff ? 'c.*' : finance ? `c.${BILLING_COLUMNS}` : 'c.id, c.name, c.short_code, c.color_hex, c.engagement_status'} FROM public.clients c WHERE c.id = $1`, [id]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'Client not found' });
    res.json(withoutFinance(req.user, result.rows[0]));
  } catch (error: any) {
    console.error('Error fetching client:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// PATCH /api/clients/:id/engagement - leadership only. Changes the confirmed engagement status (mirrors contract_status) and always
// writes an audit row with the previous and new value; a no-op change writes nothing. Clients are never deleted to reflect a status.
router.patch('/:id/engagement', requireAuth, requireRole('admin', 'super_admin'), async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  if (!pool) return res.status(500).json({ error: 'Database not configured' });
  const status = req.body?.engagementStatus as EngagementStatus;
  const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 500) : null;
  if (!ENGAGEMENT_STATUSES.includes(status)) return res.status(400).json({ error: `engagementStatus must be one of: ${ENGAGEMENT_STATUSES.join(', ')}` });
  // Row-locked read-compare-write: concurrent or repeated requests for the same change are applied (and audited) exactly once.
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const prev = await db.query('SELECT id, name, engagement_status, contract_status FROM public.clients WHERE id = $1 FOR UPDATE', [req.params.id]);
    if (prev.rows.length === 0) { await db.query('ROLLBACK'); return res.status(404).json({ error: 'Client not found' }); }
    const before = prev.rows[0];
    if (before.engagement_status === status) { await db.query('COMMIT'); return res.json({ ...before, changed: false }); }
    const updated = await db.query(
      `UPDATE public.clients SET engagement_status = $1, contract_status = $2::contract_status, engagement_confirmed_on = ${TODAY_SQL} WHERE id = $3 RETURNING *`,
      [status, CONTRACT_MIRROR[status], req.params.id]
    );
    await db.query('COMMIT');
    logAudit(pool, {
      actorId: req.user.id, actorName: req.user.name || req.user.email, action: 'engagement_status_set', entity: 'Client',
      entityRef: before.name, entityId: before.id, clientName: before.name,
      meta: { from: before.engagement_status, to: status, contract_status_from: before.contract_status, contract_status_to: CONTRACT_MIRROR[status], note, via: 'api' },
    });
    res.json({ ...updated.rows[0], changed: true });
  } catch (error: any) {
    await db.query('ROLLBACK').catch(() => {});
    console.error('Error updating engagement status:', error);
    res.status(500).json({ error: 'Internal server error' });
  } finally {
    db.release();
  }
});

const LEADERSHIP = ['admin', 'super_admin'] as const;
const clip = (v: unknown, n: number) => (typeof v === 'string' ? v.trim().slice(0, n) : null);
const auditClient = (pool: Pool, req: Request, action: string, c: { id: string; name: string }, meta: object) =>
  logAudit(pool, { actorId: req.user.id, actorName: req.user.name || req.user.email, action, entity: 'Client', entityRef: c.name, entityId: c.id, clientName: c.name, meta });

// POST /:id/archive and /:id/restore - leadership only, audited once per real change. Archiving hides the client from default lists
// and blocks new tasks; every record, task and history entry is kept. Engagement status is a separate concept and is left untouched.
router.post('/:id/archive', requireAuth, requireRole(...LEADERSHIP), async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  try {
    const c = (await pool.query('SELECT id, name, archived_at FROM public.clients WHERE id = $1', [req.params.id])).rows[0];
    if (!c) return res.status(404).json({ error: 'Client not found' });
    if (c.archived_at) return res.json({ id: c.id, archived: true, changed: false });
    const reason = clip(req.body?.reason, 500);
    const upd = await pool.query('UPDATE public.clients SET archived_at = now(), archived_by = $2, archive_reason = $3 WHERE id = $1 AND archived_at IS NULL RETURNING id', [c.id, req.user.id, reason]);
    if (!upd.rowCount) return res.json({ id: c.id, archived: true, changed: false });
    const open = (await pool.query("SELECT count(*)::int n FROM public.tasks WHERE client_id = $1 AND status NOT IN ('done', 'cancelled')", [c.id])).rows[0].n;
    auditClient(pool, req, 'client_archived', c, { reason, openTasksKept: open });
    res.json({ id: c.id, archived: true, changed: true, openTasksKept: open });
  } catch (e) { console.error('archive error:', e); res.status(500).json({ error: 'Internal server error' }); }
});

router.post('/:id/restore', requireAuth, requireRole(...LEADERSHIP), async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  try {
    const c = (await pool.query('SELECT id, name, archived_at FROM public.clients WHERE id = $1', [req.params.id])).rows[0];
    if (!c) return res.status(404).json({ error: 'Client not found' });
    if (!c.archived_at) return res.json({ id: c.id, archived: false, changed: false });
    const upd = await pool.query('UPDATE public.clients SET archived_at = NULL, archived_by = NULL, archive_reason = NULL WHERE id = $1 AND archived_at IS NOT NULL RETURNING id', [c.id]);
    if (!upd.rowCount) return res.json({ id: c.id, archived: false, changed: false });
    auditClient(pool, req, 'client_restored', c, { previouslyArchivedAt: c.archived_at });
    res.json({ id: c.id, archived: false, changed: true });
  } catch (e) { console.error('restore error:', e); res.status(500).json({ error: 'Internal server error' }); }
});

// Client assignments: who works on which client, per function. Leadership manages; ops may read.
router.get('/:id/assignments', requireAuth, requireRole('admin', 'ops'), async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  try {
    const r = await pool.query(
      `SELECT a.id, a.user_id AS "userId", u.name AS "userName", u.account_status AS "userStatus", a.function, a.note, a.assigned_at AS "assignedAt", a.assigned_by AS "assignedBy"
       FROM public.client_assignments a JOIN public.users u ON u.id = a.user_id
       WHERE a.client_id = $1 AND a.ended_at IS NULL ORDER BY a.function, u.name`, [req.params.id]);
    res.json(r.rows);
  } catch (e) { res.status(404).json({ error: 'Client not found' }); }
});

router.post('/:id/assignments', requireAuth, requireRole(...LEADERSHIP), async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  const { userId, function: fn, note } = req.body || {};
  if (fn === 'backup_owner') return res.status(400).json({ error: 'Set the backup owner in Ownership on the client page' });
  if (!ASSIGNMENT_FUNCTIONS.includes(fn)) return res.status(400).json({ error: `function must be one of: ${ASSIGNMENT_FUNCTIONS.join(', ')}` });
  try {
    const c = (await pool.query('SELECT id, name FROM public.clients WHERE id = $1', [req.params.id])).rows[0];
    if (!c) return res.status(404).json({ error: 'Client not found' });
    const u = (await pool.query('SELECT id, name, is_active FROM public.users WHERE id = $1', [userId])).rows[0];
    if (!u) return res.status(404).json({ error: 'Employee not found' });
    if (!u.is_active) return res.status(400).json({ error: 'Only active employees can be assigned to a client' });
    const ins = await pool.query(
      `INSERT INTO public.client_assignments (client_id, user_id, function, note, assigned_by) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (client_id, user_id, function) WHERE ended_at IS NULL DO NOTHING RETURNING id`, [c.id, u.id, fn, clip(note, 500), req.user.id]);
    if (!ins.rows[0]) return res.status(409).json({ error: 'This employee already has that function for the client' });
    auditClient(pool, req, 'client_assignment_added', c, { employeeId: u.id, employee: u.name, function: fn });
    res.status(201).json({ id: ins.rows[0].id });
  } catch (e) { console.error('assignment error:', e); res.status(500).json({ error: 'Internal server error' }); }
});

router.delete('/:id/assignments/:assignmentId', requireAuth, requireRole(...LEADERSHIP), async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  try {
    if ((await pool.query(`SELECT 1 FROM public.client_assignments WHERE id = $1 AND client_id = $2 AND ended_at IS NULL AND confirmed_at IS NOT NULL AND function IN ('account_owner', 'backup_owner')`, [req.params.assignmentId, req.params.id])).rowCount) return res.status(409).json({ error: 'This person is the confirmed owner or backup. Change that in Ownership on the client page, so the history is kept.' });
    const r = await pool.query(
      `UPDATE public.client_assignments SET ended_at = now(), ended_by = $3 WHERE id = $1 AND client_id = $2 AND ended_at IS NULL RETURNING user_id, function`,
      [req.params.assignmentId, req.params.id, req.user.id]);
    if (!r.rows[0]) return res.status(404).json({ error: 'Active assignment not found' });
    const c = (await pool.query('SELECT id, name FROM public.clients WHERE id = $1', [req.params.id])).rows[0];
    auditClient(pool, req, 'client_assignment_ended', c, { employeeId: r.rows[0].user_id, function: r.rows[0].function });
    res.json({ ok: true });
  } catch (e) { res.status(404).json({ error: 'Active assignment not found' }); }
});

router.get('/:id/deliverables', requireAuth, async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  if (!pool) return res.status(500).json({ error: 'Database not configured' });

  try {
    const { id } = req.params;
    if (!/^[0-9a-f-]{36}$/i.test(id) || !(await canAccessClient(pool, req.user, id))) return res.status(404).json({ error: 'Client not found' });
    const result = await pool.query('SELECT * FROM public.client_deliverables WHERE client_id = $1 ORDER BY deliverable_name ASC', [id]);
    res.json(result.rows);
  } catch (error: any) {
    console.error('Error fetching deliverables:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Client 360: one page of facts about a client, each from its own table and each limited to what the caller may see.
//   everyone involved   their visible projects, tasks and meetings, the deliverables and the team
//   operations / admin  everything operational, plus contact details
//   finance             billing only (operations never receives it)
router.get('/:id/overview', requireAuth, async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  const { id } = req.params, me = req.user;
  try {
    if (!UUID.test(id)) return res.status(404).json({ error: 'Client not found' });
    const staff = isStaffRole(me.role), finance = canSeeFinance(me);
    const involved = staff || await canAccessClient(pool, me, id);
    if (!involved && !finance) return res.status(404).json({ error: 'Client not found' });
    const c = (await pool.query('SELECT * FROM public.clients WHERE id = $1', [id])).rows[0];
    if (!c) return res.status(404).json({ error: 'Client not found' });
    const q = async (sql: string, ...v: any[]) => (await pool.query(sql, v)).rows;

    const out: any = {
      client: { id: c.id, name: c.name, short_code: c.short_code, category: c.category, engagement_status: c.engagement_status, contract_status: c.contract_status, archived: !!c.archived_at },
      access: { operational: involved, contact: staff, billing: finance, manage: staff },
    };
    if (staff) {
      Object.assign(out.client, { services: c.services || [], contract_start_date: c.contract_start_date, notes: c.notes });
      out.contact = { name: c.primary_contact_name, email: c.primary_contact_email, phone: c.primary_contact_phone };
    }
    if (involved) {
      out.branches = await q('SELECT id, name, city, is_active' + (staff ? ', address, contact_name, contact_phone' : '') + ' FROM public.client_branches WHERE client_id = $1 ORDER BY is_active DESC, name', id);
      out.owners = (await ownedClients(pool, 'c.id = $1', [id])).map(o => ({ required: o.required, primary: o.primary, backup: o.backup, gaps: o.gaps }))[0];
      out.team = await q(`SELECT u.id, u.name, u.title, array_agg(a.function ORDER BY a.function) AS functions FROM public.client_assignments a JOIN public.users u ON u.id = a.user_id
        WHERE a.client_id = $1 AND a.ended_at IS NULL GROUP BY u.id, u.name, u.title ORDER BY ('account_owner' = ANY(array_agg(a.function))) DESC, u.name`, id);
      out.projects = await q(`SELECT p.id, p.name, p.status, p.branch_id, p.target_date, p.completed_at, lu.name AS lead_name,
          (SELECT s.name FROM public.project_stages s WHERE s.project_id = p.id AND s.status IN ('active', 'blocked') ORDER BY s.position LIMIT 1) AS current_stage,
          (SELECT count(*) FROM public.tasks t WHERE t.project_id = p.id AND t.status <> 'cancelled')::int AS tasks_total,
          (SELECT count(*) FROM public.tasks t WHERE t.project_id = p.id AND t.status = 'done')::int AS tasks_done
        FROM public.projects p LEFT JOIN public.users lu ON lu.id = p.lead_id
        WHERE p.client_id = $1 AND p.archived_at IS NULL AND ($2::boolean OR ${projectViewSql('p', 3)}) ORDER BY (p.status = 'completed'), p.target_date NULLS LAST LIMIT 100`, id, staff, me.id);
      out.tasks = await q(`SELECT t.id, t.title, t.status, t.priority, t.branch_id, t.project_id, ${deadlineDaySql('t')} AS due, COALESCE(${deadlineDaySql('t')} < ${TODAY_SQL}, false) AS overdue,
          COALESCE((SELECT string_agg(u.name, ', ' ORDER BY u.name) FROM public.users u WHERE u.id = ANY(t.assigned_to)), '') AS owners
        FROM public.tasks t WHERE t.client_id = $1 AND t.status NOT IN ('done', 'cancelled') AND ($2::boolean OR ${taskVisibleSql('t', 3)}) ORDER BY due NULLS LAST, t.title LIMIT 500`, id, staff, me.id);
      out.deliverables = await q(`SELECT * FROM (
          SELECT d.id, d.deliverable_name, d.deliverable_type, d.quantity_per_month, d.unit, b.name AS branch_name FROM public.client_deliverables d LEFT JOIN public.client_branches b ON b.id = d.branch_id WHERE d.client_id = $1 AND d.content_type IS NULL
          UNION ALL SELECT * FROM (SELECT DISTINCT ON (d.branch_id, d.content_type) d.id, d.deliverable_name, d.deliverable_type, d.quantity_per_month, d.unit, b.name FROM public.client_deliverables d LEFT JOIN public.client_branches b ON b.id = d.branch_id
            WHERE d.client_id = $1 AND d.content_type IS NOT NULL AND (d.repeats AND d.starts_month <= ${TODAY_SQL} OR d.starts_month = date_trunc('month', ${TODAY_SQL})::date) ORDER BY d.branch_id, d.content_type, d.repeats, d.starts_month DESC) now_in_force
        ) x ORDER BY deliverable_name, branch_name NULLS FIRST`, id);
      out.content = await q(`SELECT stage, count(*)::int AS n FROM public.content_items WHERE client_id = $1 AND archived_at IS NULL AND stage <> 'cancelled' AND COALESCE(deliverable_month, date_trunc('month', planned_date)::date) = date_trunc('month', ${TODAY_SQL}) GROUP BY stage`, id);
      out.meetings = (await q(`SELECT m.id, m.title, m.created_at, m.result->>'summary' AS summary,
          (SELECT COALESCE(json_agg(json_build_object('id', t.id, 'title', t.title, 'status', t.status) ORDER BY t.title), '[]'::json) FROM public.tasks t WHERE t.id = ANY(m.tasks_created) AND ($2::boolean OR ${taskVisibleSql('t', 3)})) AS actions
        FROM public.meetings m WHERE m.client_id = $1 AND ($2::boolean OR m.created_by = $3) ORDER BY m.created_at DESC LIMIT 10`, id, staff, me.id)).map(m => ({ ...m, summary: m.summary ? String(m.summary).slice(0, 400) : null }));
      out.approvals = await q(`SELECT s.id, s.name, s.status, s.due_date, s.completed_at, s.approved_by_client, s.revisions, p.id AS project_id, p.name AS project_name, p.branch_id
        FROM public.project_stages s JOIN public.projects p ON p.id = s.project_id
        WHERE p.client_id = $1 AND s.kind = 'client_approval' AND s.status <> 'pending' AND p.archived_at IS NULL AND ($2::boolean OR ${projectViewSql('p', 3)}) ORDER BY (s.status = 'done'), s.due_date NULLS LAST LIMIT 50`, id, staff, me.id);
      out.changes = await q(`SELECT cr.id, cr.title, cr.classification, cr.priority, cr.decision, cr.created_at, cr.project_id FROM public.change_requests cr WHERE cr.client_id = $1 AND ($2::boolean OR cr.created_by = $3) ORDER BY (cr.decision = 'pending') DESC, cr.created_at DESC LIMIT 20`, id, staff, me.id);
    }
    if (staff) {
      out.integrations = {
        social: await q('SELECT platform, account_label, last_synced_at FROM public.social_accounts WHERE client_id = $1 ORDER BY platform', id),
        repositories: await q('SELECT repo_name FROM public.github_repos WHERE client_id = $1 ORDER BY repo_name', id),
        ad_accounts: await q('SELECT platform, label FROM public.ad_accounts WHERE client_id = $1 AND closed_at IS NULL ORDER BY platform, label', id),
      };
      // Health is a plain rule over the records above and always says why; it is not a score.
      const b = (await q(`SELECT count(*)::int AS n FROM public.blockers WHERE client_id = $1 AND status = 'open' AND severity IN ('high', 'critical')`, id))[0].n;
      const late = out.tasks.filter((t: any) => t.overdue).length, waiting = out.approvals.filter((a: any) => a.status !== 'done').length, pending = out.changes.filter((x: any) => x.decision === 'pending').length;
      const n = (x: number, one: string, many: string) => `${x} ${x === 1 ? one : many}`;
      const red = [late && n(late, 'overdue task', 'overdue tasks'), b && n(b, 'serious blocker open', 'serious blockers open')].filter(Boolean);
      const amber = [waiting && n(waiting, 'approval waiting for the client', 'approvals waiting for the client'), pending && n(pending, 'change request undecided', 'change requests undecided')].filter(Boolean);
      out.health = { status: red.length ? 'attention' : amber.length ? 'watch' : 'on_track', reasons: [...red, ...amber] };
    }
    if (finance) {
      out.billing = {
        monthly_retainer_inr: Number(c.monthly_retainer_inr || 0),
        invoices: (await loadInvoices(pool, await loadFinSettings(pool), true, id)).slice(0, 24).map(i => ({ id: i.id, invoice_number: i.number, amount_inr: i.total, balance: i.balance, status: i.status, issue_date: i.issuedOn, due_date: i.dueOn, trust: i.trust, late: i.state === 'late' && i.trust === 'checked' })),
      };
    }
    res.json(out);
  } catch (error) {
    console.error('Error building client overview:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Branches of a multi-branch client. They belong to the one client record; projects and tasks may name the branch they are for.
router.get('/:id/branches', requireAuth, async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  if (!UUID.test(req.params.id) || !(await canAccessClient(pool, req.user, req.params.id))) return res.status(404).json({ error: 'Client not found' });
  res.json((await pool.query('SELECT id, name, city, is_active FROM public.client_branches WHERE client_id = $1 ORDER BY is_active DESC, name', [req.params.id])).rows);
});

const branchValues = (b: any) => [clip(b.name, 120) || null, clip(b.city, 120), clip(b.address, 500), clip(b.contactName, 120), clip(b.contactPhone, 40)];
router.post('/:id/branches', requireAuth, requireRole('admin', 'ops'), async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  if (!UUID.test(req.params.id)) return res.status(404).json({ error: 'Client not found' });
  const v = branchValues(req.body || {});
  if (!v[0]) return res.status(400).json({ error: 'Branch name is required' });
  try {
    const c = (await pool.query('SELECT id, name FROM public.clients WHERE id = $1', [req.params.id])).rows[0];
    if (!c) return res.status(404).json({ error: 'Client not found' });
    const r = await pool.query('INSERT INTO public.client_branches (client_id, name, city, address, contact_name, contact_phone, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *', [c.id, ...v, req.user.id]);
    auditClient(pool, req, 'client_branch_added', c, { branch: v[0] });
    res.status(201).json(r.rows[0]);
  } catch (e: any) {
    if (e.code === '23505') return res.status(409).json({ error: 'This client already has a branch with that name' });
    console.error('branch create error:', e); res.status(500).json({ error: 'Internal server error' });
  }
});

router.patch('/:id/branches/:branchId', requireAuth, requireRole('admin', 'ops'), async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  const b = req.body || {};
  if (!UUID.test(req.params.id) || !UUID.test(req.params.branchId)) return res.status(404).json({ error: 'Branch not found' });
  if (b.isActive !== undefined && typeof b.isActive !== 'boolean') return res.status(400).json({ error: 'isActive must be true or false' });
  try {
    const r = await pool.query(
      `UPDATE public.client_branches SET name = COALESCE($3, name), city = COALESCE($4, city), address = COALESCE($5, address), contact_name = COALESCE($6, contact_name),
         contact_phone = COALESCE($7, contact_phone), is_active = COALESCE($8, is_active) WHERE id = $1 AND client_id = $2 RETURNING *`, [req.params.branchId, req.params.id, ...branchValues(b), b.isActive ?? null]);
    if (!r.rows[0]) return res.status(404).json({ error: 'Branch not found' });
    const c = (await pool.query('SELECT id, name FROM public.clients WHERE id = $1', [req.params.id])).rows[0];
    auditClient(pool, req, 'client_branch_updated', c, { branch: r.rows[0].name, isActive: r.rows[0].is_active });
    res.json(r.rows[0]);
  } catch (e: any) {
    if (e.code === '23505') return res.status(409).json({ error: 'This client already has a branch with that name' });
    console.error('branch update error:', e); res.status(500).json({ error: 'Internal server error' });
  }
});

// Invoices: CEO / administrators and the Finance department only.
router.get('/:id/invoices', requireAuth, requireAccess(canSeeFinance), async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  if (!pool) return res.status(500).json({ error: 'Database not configured' });

  try {
    const { id } = req.params;
    const result = await pool.query('SELECT * FROM public.invoices WHERE client_id = $1 ORDER BY issue_date DESC', [id]);
    res.json(result.rows);
  } catch (error: any) {
    console.error('Error fetching invoices:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
