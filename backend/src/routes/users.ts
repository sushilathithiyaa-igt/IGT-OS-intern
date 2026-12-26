import { Router, Request, Response } from 'express';
import { Pool } from 'pg';
import bcrypt from 'bcrypt';
import { validatePassword } from '../lib/passwordPolicy';
import { requireAuth, requireRole } from '../middleware/auth';
import { logAudit } from '../lib/auditLog';
import { canAssignAnywhere, canSeePeople } from '../lib/access';
import { getDestination } from '../lib/destination';
import { issueInvitation, revokeUserSessions, NO_CREDENTIAL } from '../lib/accountSecurity';

const router = Router();
const resetRequests = new Map<string, number>();
const RESET_REQUEST_COOLDOWN_MS = 10 * 60 * 1000;

// Any signed-in user can read the roster (assignee pickers and history need names). Contact, reporting-line and
// sign-in details of other people are only sent to admin, operations and HR.
router.get('/', requireAuth, async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  if (!pool) return res.status(500).json({ error: 'Database not configured' });

  try {
    // Disabled employees stay listed (history and attribution need their names); pickers must filter on account_status.
    const result = await pool.query(
      `SELECT id, name, email, role, department, avatar_url, color, must_change_password, employee_id, title, is_head_of_department,
              account_status AS "accountStatus", reporting_manager_id AS "reportingManagerId", secondary_functions AS "secondaryFunctions"
       FROM public.users
       ORDER BY name ASC`
    );
    if (canSeePeople(req.user)) return res.json(result.rows);
    res.json(result.rows.map(({ email, must_change_password, employee_id, reportingManagerId, secondaryFunctions, ...u }) =>
      (u.id === req.user.id ? { ...u, email, must_change_password, employee_id, reportingManagerId, secondaryFunctions } : u)));
  } catch (error: any) {
    console.error('Error fetching users:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// GET /admin/overview - leadership-only management view (status, manager, assignments, pending invitation). Never any credential.
router.get('/admin/overview', requireAuth, requireRole('admin'), async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  try {
    const r = await pool.query(
      `SELECT u.id, u.name, u.email, u.role, u.department, u.title, u.color, u.is_head_of_department AS "isHead",
              u.account_status AS "accountStatus", u.reporting_manager_id AS "reportingManagerId", m.name AS "reportingManagerName",
              u.secondary_functions AS "secondaryFunctions", u.admin_note AS "adminNote", u.is_demo AS "isDemo", u.demo_group AS "demoGroup",
              u.deactivated_at AS "deactivatedAt", u.deactivation_reason AS "deactivationReason",
              (SELECT count(*)::int FROM public.client_assignments a WHERE a.user_id = u.id AND a.ended_at IS NULL) AS "activeAssignments",
              (SELECT count(*)::int FROM public.tasks t WHERE u.id = ANY(t.assigned_to) AND t.status NOT IN ('done', 'cancelled')) AS "openTasks",
              (SELECT min(i.expires_at) FROM public.user_invitations i WHERE i.user_id = u.id AND i.used_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()) AS "pendingLinkExpiresAt"
       FROM public.users u LEFT JOIN public.users m ON m.id = u.reporting_manager_id
       ORDER BY (u.account_status = 'disabled'), u.name`
    );
    res.json(r.rows);
  } catch (e) { console.error('admin overview error:', e); res.status(500).json({ error: 'Internal server error' }); }
});

// GET /:id/assignments - leadership-only: the active client assignments of one employee (Admin > Clients tab).
router.get('/:id/assignments', requireAuth, requireRole('admin', 'ops'), async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  try {
    const r = await pool.query(
      `SELECT a.id, a.client_id AS "clientId", c.name AS "clientName", c.archived_at IS NOT NULL AS "clientArchived", a.function, a.note, a.assigned_at AS "assignedAt"
       FROM public.client_assignments a JOIN public.clients c ON c.id = a.client_id
       WHERE a.user_id = $1 AND a.ended_at IS NULL ORDER BY c.name, a.function`, [req.params.id]);
    res.json(r.rows);
  } catch (e) { console.error('user assignments error:', e); res.status(500).json({ error: 'Internal server error' }); }
});

// GET /me — the authenticated user's own row, including fields not exposed on the
// roster endpoint above (e.g. github_username, used to attribute GitHub commits).
router.get('/me', requireAuth, async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  if (!pool) return res.status(500).json({ error: 'Database not configured' });
  const userId = (req as any).user.id;
  const userEmail = (req as any).user.email;

  try {
    const result = await pool.query(
      `SELECT u.id, u.name, u.email, u.role, u.department, u.avatar_url, u.color, u.github_username, u.must_change_password,
              u.employee_id, u.title, u.is_head_of_department, u.is_demo, u.demo_group,
              (SELECT COALESCE(array_agg(page_path), ARRAY[]::text[]) FROM (SELECT page_path FROM public.page_access WHERE user_id = u.id UNION SELECT '/sales' WHERE u.role <> 'viewer' AND EXISTS (SELECT 1 FROM public.prospects p WHERE p.owner_id = u.id)) g) AS granted_pages
       FROM public.users u WHERE u.id = $1 OR (u.email IS NOT NULL AND LOWER(u.email) = LOWER($2))`,
      [userId, userEmail || '']
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });
    const row = result.rows[0];
    // Included so a page refresh (session restore via cookie) redirects the same way a
    // fresh login would, without the frontend re-deriving this role/department branching.
    res.json({ ...row, can_assign_anywhere: canAssignAnywhere(row), destination: getDestination(row) });
  } catch (error: any) {
    console.error('Error fetching own user:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// PATCH /me — self-service update of the authenticated user's own GitHub username, so
// future commit/PR webhook events can be attributed to them (see githubWebhook.ts).
router.patch('/me', requireAuth, async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  if (!pool) return res.status(500).json({ error: 'Database not configured' });
  const userId = (req as any).user.id;
  const { githubUsername } = req.body;

  if (githubUsername !== null && typeof githubUsername !== 'string') {
    return res.status(400).json({ error: 'githubUsername must be a string or null' });
  }
  const cleaned = githubUsername ? githubUsername.trim().replace(/^@/, '') : null;
  if (cleaned && !/^[A-Za-z0-9-]{1,39}$/.test(cleaned)) {
    return res.status(400).json({ error: 'That doesn\'t look like a valid GitHub username' });
  }

  try {
    const result = await pool.query(
      `UPDATE public.users SET github_username = $1 WHERE id = $2
       RETURNING id, name, email, role, department, avatar_url, github_username, must_change_password`,
      [cleaned, userId]
    );
    res.json(result.rows[0]);
  } catch (error: any) {
    if (error.code === '23505') { // unique_violation
      return res.status(409).json({ error: 'That GitHub username is already linked to another account' });
    }
    console.error('Error updating github_username:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// users.id is a short VARCHAR key with no DB default (a fresh schema cannot generate one), so allocate the next
// numeric id here. The advisory lock serialises concurrent creates; works whether or not a DB default exists.
async function insertInvitedUser(pool: Pool, v: { name: string; email: string; role: string; department: string | null; title: string | null; managerId: string | null; functions: string[] }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(7001)');
    const next = await client.query(`SELECT COALESCE(MAX(id::int), 100) + 1 AS n FROM public.users WHERE id ~ '^[0-9]{1,9}$'`);
    const result = await client.query(
      `INSERT INTO public.users (id, name, email, role, department, title, reporting_manager_id, secondary_functions, password_hash, must_change_password, is_active, account_status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, false, false, 'invited')
       RETURNING id, name, email, role, department, title, account_status AS "accountStatus"`,
      [String(next.rows[0].n), v.name, v.email, v.role, v.department, v.title, v.managerId, v.functions, NO_CREDENTIAL]
    );
    await client.query('COMMIT');
    return result.rows[0];
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

const VALID_ROLES = ['admin', 'ops', 'team', 'viewer'];
// 'super_admin' is deliberately excluded from VALID_ROLES (create-employee form): it is only ever granted to an
// existing account by another super_admin through PUT /:id.
const UPDATABLE_ROLES = [...VALID_ROLES, 'super_admin'];
const VALID_DEPARTMENTS = ['bd', 'operations', 'design', 'development', 'video', 'performance_marketing', 'sales', 'social_media', 'finance', 'hr'];
const VALID_FUNCTIONS = ['social_media', 'bde', 'operations', 'editing', 'design', 'development', 'performance_marketing'];
const audit = (pool: Pool, req: Request, action: string, target: { id: string; name: string }, meta: object) =>
  logAudit(pool, { actorId: req.user.id, actorName: req.user.name || req.user.email, action, entity: 'Employee', entityRef: target.name, entityId: target.id, meta });
const clip = (v: unknown, n: number) => (typeof v === 'string' ? v.trim().slice(0, n) : null);

// Reporting-manager rules: must exist, be an ACTIVE employee, not the employee themselves, and never create a cycle.
export async function checkManager(pool: Pool, employeeId: string | null, managerId: string): Promise<string | null> {
  if (employeeId && managerId === employeeId) return 'An employee cannot be their own manager';
  const m = await pool.query('SELECT id, is_active FROM public.users WHERE id = $1', [managerId]);
  if (!m.rows[0]) return 'Reporting manager not found';
  if (!m.rows[0].is_active) return 'Reporting manager must be an active employee';
  let cur: string | null = managerId;
  for (let i = 0; i < 25 && cur; i++) {
    if (employeeId && cur === employeeId) return 'That reporting line would create a cycle';
    const up: { rows: { reporting_manager_id: string | null }[] } = await pool.query('SELECT reporting_manager_id FROM public.users WHERE id = $1', [cur]);
    cur = up.rows[0]?.reporting_manager_id ?? null;
  }
  return null;
}

// POST / - leadership-only. Creates an INVITED employee with NO credential and returns an expiring, single-use setup link
// (shown once; only its hash is stored). Passwords are never chosen, generated, stored or returned by this API.
router.post('/', requireAuth, requireRole('admin'), async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  if (!pool) return res.status(500).json({ error: 'Database not configured' });
  try {
    const { name, email, role, department, title, reportingManagerId, secondaryFunctions } = req.body || {};
    if ('password' in (req.body || {})) return res.status(400).json({ error: 'Passwords are never set by administrators. The employee chooses one through the setup link.' });
    if (!clip(name, 120) || !clip(email, 200)) return res.status(400).json({ error: 'name and email are required' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email))) return res.status(400).json({ error: 'email is not valid' });
    if (role && !VALID_ROLES.includes(role)) return res.status(400).json({ error: `role must be one of: ${VALID_ROLES.join(', ')}` });
    if (department && !VALID_DEPARTMENTS.includes(department)) return res.status(400).json({ error: `department must be one of: ${VALID_DEPARTMENTS.join(', ')}` });
    const funcs: string[] = Array.isArray(secondaryFunctions) ? secondaryFunctions : [];
    if (funcs.some(f => !VALID_FUNCTIONS.includes(f))) return res.status(400).json({ error: `secondaryFunctions must be from: ${VALID_FUNCTIONS.join(', ')}` });
    if (reportingManagerId) { const err = await checkManager(pool, null, reportingManagerId); if (err) return res.status(400).json({ error: err }); }

    const user = await insertInvitedUser(pool, { name: clip(name, 120)!, email: String(email).trim().toLowerCase(), role: role || 'team', department: department || null, title: clip(title, 120), managerId: reportingManagerId || null, functions: funcs });
    const invitation = await issueInvitation(pool, user.id, 'invite', req.user.id);
    audit(pool, req, 'employee_invited', user, { email: user.email, role: user.role, department: user.department, expiresAt: invitation.expiresAt });
    res.status(201).json({ user, invitation });
  } catch (error: any) {
    if (error.code === '23505') return res.status(409).json({ error: 'A user with that email already exists' });
    console.error('Error creating user:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// PUT /:id - leadership-only edit. Role or department changes are security-sensitive: they revoke the employee's sessions at once.
router.put('/:id', requireAuth, requireRole('admin'), async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  if (!pool) return res.status(500).json({ error: 'Database not configured' });
  const { id } = req.params;
  const b = req.body || {};
  try {
    const cur = (await pool.query('SELECT id, name, role, department, title, color, reporting_manager_id, secondary_functions, admin_note FROM public.users WHERE id = $1', [id])).rows[0];
    if (!cur) return res.status(404).json({ error: 'User not found' });
    if (b.role !== undefined && !UPDATABLE_ROLES.includes(b.role)) return res.status(400).json({ error: `role must be one of: ${UPDATABLE_ROLES.join(', ')}` });
    if (b.department !== undefined && b.department !== null && !VALID_DEPARTMENTS.includes(b.department)) return res.status(400).json({ error: `department must be one of: ${VALID_DEPARTMENTS.join(', ')}` });
    if (b.secondaryFunctions !== undefined && (!Array.isArray(b.secondaryFunctions) || b.secondaryFunctions.some((f: string) => !VALID_FUNCTIONS.includes(f)))) return res.status(400).json({ error: `secondaryFunctions must be from: ${VALID_FUNCTIONS.join(', ')}` });
    // Privilege boundary: only a super_admin may grant, remove or alter the super_admin role.
    if (req.user.role !== 'super_admin' && (b.role === 'super_admin' || cur.role === 'super_admin')) return res.status(403).json({ error: 'Only a super admin can grant or change the super admin role' });
    if (id === req.user.id && b.role !== undefined && b.role !== cur.role) return res.status(409).json({ error: 'You cannot change your own role' });
    if (b.reportingManagerId) { const err = await checkManager(pool, id, b.reportingManagerId); if (err) return res.status(400).json({ error: err }); }

    const next: Record<string, any> = {
      name: b.name !== undefined ? clip(b.name, 120) || cur.name : cur.name,
      title: b.title !== undefined ? clip(b.title, 120) : cur.title,
      role: b.role ?? cur.role,
      department: b.department !== undefined ? b.department : cur.department,
      color: b.color ?? cur.color,
      reportingManagerId: b.reportingManagerId !== undefined ? b.reportingManagerId || null : cur.reporting_manager_id,
      secondaryFunctions: b.secondaryFunctions ?? cur.secondary_functions,
      adminNote: b.adminNote !== undefined ? clip(b.adminNote, 1000) : cur.admin_note,
    };
    const before: Record<string, any> = { name: cur.name, title: cur.title, role: cur.role, department: cur.department, color: cur.color, reportingManagerId: cur.reporting_manager_id, secondaryFunctions: cur.secondary_functions, adminNote: cur.admin_note };
    const changes: Record<string, { from: any; to: any }> = {};
    for (const k of Object.keys(next)) if (JSON.stringify(next[k]) !== JSON.stringify(before[k])) changes[k] = { from: before[k], to: next[k] };
    const sensitive = 'role' in changes || 'department' in changes;

    const db = await pool.connect();
    try {
      await db.query('BEGIN');
      await db.query(
        `UPDATE public.users SET name = $1, title = $2, role = $3, department = $4, color = $5, reporting_manager_id = $6, secondary_functions = $7, admin_note = $8 WHERE id = $9`,
        [next.name, next.title, next.role, next.department, next.color, next.reportingManagerId, next.secondaryFunctions, next.adminNote, id]
      );
      if (sensitive) await revokeUserSessions(db, id);
      await db.query('COMMIT');
    } catch (e) { await db.query('ROLLBACK'); throw e; } finally { db.release(); }

    // Colour alone is cosmetic and not audited; every other change is.
    const audited = Object.keys(changes).filter(k => k !== 'color');
    if (audited.length) audit(pool, req, 'employee_updated', { id, name: next.name }, { changes: Object.fromEntries(audited.map(k => [k, changes[k]])), sessionsRevoked: sensitive });
    const out = (await pool.query(`SELECT id, name, email, role, department, title, avatar_url, color, must_change_password, account_status AS "accountStatus", reporting_manager_id AS "reportingManagerId", secondary_functions AS "secondaryFunctions" FROM public.users WHERE id = $1`, [id])).rows[0];
    res.json({ ...out, sessionsRevoked: sensitive });
  } catch (error: any) {
    console.error('Error updating user:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// POST /:id/invitations - re-issue the setup link of an employee who has not accepted yet (the previous unused link dies).
router.post('/:id/invitations', requireAuth, requireRole('admin'), async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  try {
    const u = (await pool.query('SELECT id, name, account_status FROM public.users WHERE id = $1', [req.params.id])).rows[0];
    if (!u) return res.status(404).json({ error: 'User not found' });
    if (u.account_status !== 'invited') return res.status(409).json({ error: 'This employee already has an account. Use "Reset access" instead.' });
    const invitation = await issueInvitation(pool, u.id, 'invite', req.user.id);
    audit(pool, req, 'employee_invite_resent', u, { expiresAt: invitation.expiresAt });
    res.json({ user: { id: u.id, name: u.name, accountStatus: u.account_status }, invitation });
  } catch (e) { console.error('resend invitation error:', e); res.status(500).json({ error: 'Internal server error' }); }
});

// POST /:id/admin-reset-password - leadership-only. NEVER returns a password: the current credential is invalidated, every session is
// revoked immediately, and a single-use, expiring link lets the employee choose a new password themselves.
router.post('/:id/admin-reset-password', requireAuth, requireRole('admin'), async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  if (!pool) return res.status(500).json({ error: 'Database not configured' });
  const { id } = req.params;
  const db = await pool.connect();
  try {
    const u = (await db.query('SELECT id, name, role, account_status FROM public.users WHERE id = $1', [id])).rows[0];
    if (!u) return res.status(404).json({ error: 'User not found' });
    if (u.account_status !== 'active') return res.status(409).json({ error: u.account_status === 'invited' ? 'This employee has not accepted the invitation yet. Re-send the invitation instead.' : 'Reactivate the employee first.' });
    if (u.role === 'super_admin' && req.user.role !== 'super_admin') return res.status(403).json({ error: 'Only a super admin can reset a super admin' });
    await db.query('BEGIN');
    await db.query('UPDATE public.users SET password_hash = $1, must_change_password = false, failed_login_attempts = 0, locked_until = NULL WHERE id = $2', [NO_CREDENTIAL, id]);
    await revokeUserSessions(db, id);
    const invitation = await issueInvitation(db, id, 'reset', req.user.id);
    await db.query('COMMIT');
    audit(pool, req, 'password_reset_issued', u, { expiresAt: invitation.expiresAt, sessionsRevoked: true, previousCredentialInvalidated: true });
    res.json({ user: { id: u.id, name: u.name }, invitation });
  } catch (error: any) {
    await db.query('ROLLBACK').catch(() => {});
    console.error('Error resetting user access:', error);
    res.status(500).json({ error: 'Internal server error' });
  } finally { db.release(); }
});

// POST /:id/disable - leadership-only. Immediate: sessions revoked, links revoked, login refused. Nothing is deleted:
// tasks, comments, time logs and audit history keep their attribution. Repeating the call changes (and audits) nothing.
router.post('/:id/disable', requireAuth, requireRole('admin'), async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  const { id } = req.params;
  if (id === req.user.id) return res.status(409).json({ error: 'You cannot disable your own account' });
  const reason = clip(req.body?.reason, 500);
  const db = await pool.connect();
  try {
    const u = (await db.query('SELECT id, name, role, account_status FROM public.users WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!u) return res.status(404).json({ error: 'User not found' });
    if (u.role === 'super_admin' && req.user.role !== 'super_admin') return res.status(403).json({ error: 'Only a super admin can disable a super admin' });
    if (u.account_status === 'disabled') return res.json({ id, accountStatus: 'disabled', changed: false });
    if (['admin', 'super_admin'].includes(u.role)) {
      const others = await db.query("SELECT count(*)::int n FROM public.users WHERE id <> $1 AND is_active AND role IN ('admin', 'super_admin')", [id]);
      if (others.rows[0].n === 0) return res.status(409).json({ error: 'This is the last active administrator and cannot be disabled' });
    }
    await db.query('BEGIN');
    await db.query(`UPDATE public.users SET is_active = false, account_status = 'disabled', deactivated_at = now(), deactivated_by = $2, deactivation_reason = $3 WHERE id = $1`, [id, req.user.id, reason]);
    await db.query('UPDATE public.user_invitations SET revoked_at = now() WHERE user_id = $1 AND used_at IS NULL AND revoked_at IS NULL', [id]);
    await revokeUserSessions(db, id);
    await db.query('COMMIT');
    const open = (await pool.query("SELECT count(*)::int n FROM public.tasks WHERE $1 = ANY(assigned_to) AND status NOT IN ('done', 'cancelled')", [id])).rows[0].n;
    audit(pool, req, 'employee_disabled', u, { reason, openTasksStillAttributed: open, sessionsRevoked: true });
    res.json({ id, accountStatus: 'disabled', changed: true, openTasksStillAttributed: open });
  } catch (e) { await db.query('ROLLBACK').catch(() => {}); console.error('disable error:', e); res.status(500).json({ error: 'Internal server error' }); } finally { db.release(); }
});

// POST /:id/reactivate - leadership-only. The old credential is NOT revived: a fresh single-use link is required.
router.post('/:id/reactivate', requireAuth, requireRole('admin'), async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  const { id } = req.params;
  const db = await pool.connect();
  try {
    const u = (await db.query('SELECT id, name, role, account_status FROM public.users WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!u) return res.status(404).json({ error: 'User not found' });
    if (u.account_status !== 'disabled') return res.status(409).json({ error: 'Only a disabled employee can be reactivated' });
    if (u.role === 'super_admin' && req.user.role !== 'super_admin') return res.status(403).json({ error: 'Only a super admin can reactivate a super admin' });
    await db.query('BEGIN');
    await db.query(`UPDATE public.users SET is_active = true, account_status = 'active', password_hash = $2, must_change_password = false, failed_login_attempts = 0, locked_until = NULL WHERE id = $1`, [id, NO_CREDENTIAL]);
    await revokeUserSessions(db, id);
    const invitation = await issueInvitation(db, id, 'reset', req.user.id);
    await db.query('COMMIT');
    audit(pool, req, 'employee_reactivated', u, { expiresAt: invitation.expiresAt, previousCredentialInvalidated: true });
    res.json({ user: { id: u.id, name: u.name, accountStatus: 'active' }, invitation });
  } catch (e) { await db.query('ROLLBACK').catch(() => {}); console.error('reactivate error:', e); res.status(500).json({ error: 'Internal server error' }); } finally { db.release(); }
});

// POST /forgot-password — public. Generic-enough response (found vs not) so the frontend
// knows whether to show the reset form, without this being a hardened anti-enumeration
// flow — acceptable for a small admin-provisioned team, not for a public-signup product.
router.post('/forgot-password', async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  if (!pool) return res.status(500).json({ error: 'Database not configured' });

  // Always the same answer, whether or not the account exists (no account enumeration).
  const generic = { ok: true, message: 'If that account exists, your administrator has been notified and can send you a secure reset link.' };
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!email) return res.status(400).json({ error: 'email is required' });

    const result = await pool.query('SELECT id, name FROM public.users WHERE email = $1 AND is_active = true', [email]);
    const last = resetRequests.get(email) || 0;
    if (result.rows.length > 0 && Date.now() - last > RESET_REQUEST_COOLDOWN_MS) {
      resetRequests.set(email, Date.now());
      // Admins act on this via POST /:id/admin-reset-password (single-use reset link; no password is ever issued).
      await pool.query(
        `INSERT INTO public.notifications (user_id, type, message)
         SELECT id, 'status_change', $1 FROM public.users WHERE role IN ('admin', 'super_admin') AND is_active = true`,
        [`${result.rows[0].name} requested a password reset - send a secure reset link from Admin`]
      ).catch(e => console.error('forgot-password: administrators were not notified:', e)); // an error here must not answer differently from an unknown account
    }
    res.json(generic);
  } catch (error: any) {
    console.error('Error in forgot-password:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// POST /reset-password was removed: it accepted an email + new password from ANYONE with no proof of
// identity (full account takeover). Resets are admin-issued via /:id/admin-reset-password until an
// emailed, single-use, expiring token flow exists (needs an approved mail provider).
router.post('/reset-password', (_req: Request, res: Response) => {
  res.status(410).json({ error: 'Self-service reset is disabled. Ask your administrator to send you a secure reset link.' });
});

router.post('/set-password', requireAuth, async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  const { password } = req.body;
  const userId = (req as any).user.id;

  const policyError = validatePassword(password, (req as any).user.email);
  if (policyError) return res.status(400).json({ error: policyError });

  try {
    const hash = await bcrypt.hash(password, 12);
    await pool.query(
      'UPDATE public.users SET password_hash = $1, must_change_password = false WHERE id = $2',
      [hash, userId]
    );
    res.json({ success: true });
  } catch (error: any) {
    console.error('Error setting password:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
