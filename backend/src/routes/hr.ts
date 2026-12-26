import { Router } from 'express';
import multer from 'multer';
import { requireAccess, requireAuth, requireRole } from '../middleware/auth';
import { canManageHr, canSeePeople, isLeadershipRole, scopeArgs, scopeSql } from '../lib/access';
import { logAudit } from '../lib/auditLog';
import { notify } from '../lib/notify';
import { addDays, addMonths, businessDay, isDay, isMonth } from '../lib/businessDate';
import { loadPolicy, missingForLeave, POLICIES, POLICY_KEYS, PolicyKey } from '../lib/hrPolicy';
import { balancesOf, lockLeave, syncLeave } from '../lib/leave';
import { approvalTotals, monthOf, sameTotals, UNPAID_FORMULA } from '../lib/attendance';
import { clip, handle, own, peopleInScope, personInScope, Refusal, tx, VIEW_ONLY } from '../lib/hrPeople';
import { checkManager } from './users';

// HR administration: company rules, employee records, documents, joining and leaving, the overview and the monthly report.
// Records and documents: leadership and the HR department only. An employee reads their own record and the documents shared with them (GET /me).
// Pay is not stored anywhere in this module.
const router = Router();
router.use(requireAuth, VIEW_ONLY);
const hrOnly = requireAccess(canManageHr);
// On a database that also holds real staff, a demo account never touches the company's rules.
const noDemoRules = async (req: any, res: any, next: any) => {
  try {
    if (req.user.demoGroup && (await req.app.locals.pool.query('SELECT 1 FROM public.users WHERE NOT COALESCE(is_demo, false) LIMIT 1')).rowCount) return res.status(403).json({ error: 'Demo accounts cannot change company rules on this database' });
    next();
  } catch (e) { console.error('policy guard:', e); res.status(500).json({ error: 'Internal server error' }); }
};
const day = (v: unknown) => (v === null || v === '' ? null : isDay(v) ? v : undefined);

// ---- company rules: HR proposes, leadership approves, and only approved rules are used ----
router.get('/policies', handle(async (req, res, pool) => {
  const rows = (await pool.query(`SELECT p.*, a.name AS approver, b.name AS proposer FROM public.hr_policies p LEFT JOIN public.users a ON a.id = p.approved_by LEFT JOIN public.users b ON b.id = p.proposed_by`)).rows, manage = canManageHr(req.user);
  res.json({ canPropose: manage, canApprove: isLeadershipRole(req.user.role), policies: POLICY_KEYS.map(key => {
    const r = rows.find(x => x.key === key), { group, label, help } = POLICIES[key], waiting = r?.proposed != null;
    return { key, group, label, help, value: r?.value ?? null, state: waiting ? 'waiting' : r?.value == null ? 'not_set' : r.approved_at ? 'approved' : 'carried_over', source: r?.source ?? null, approvedBy: r?.approver ?? null, approvedAt: r?.approved_at ?? null,
      ...(manage && waiting ? { proposed: r.proposed, proposedBy: r.proposer, proposedAt: r.proposed_at, note: r.proposed_note } : {}) };
  }) });
}));
router.put('/policies/:key', hrOnly, noDemoRules, handle(async (req, res, pool) => {
  const key = req.params.key as PolicyKey, value = req.body?.value, note = clip(req.body?.note, 1000);
  if (!Object.prototype.hasOwnProperty.call(POLICIES, key)) throw new Refusal(404, 'Unknown rule');
  const problem = value === undefined || value === null ? 'Enter a value' : POLICIES[key].check(value);
  if (problem) throw new Refusal(400, problem);
  const old = (await loadPolicy(pool)) as any;
  if (key === 'leave_types' && old.leave_types) { // a type people already used keeps existing; it can only be switched off
    const gone = (await pool.query('SELECT DISTINCT leave_type FROM public.leave_ledger')).rows.map(r => r.leave_type).filter(c => !value.some((t: any) => t.code === c));
    if (gone.length) throw new Refusal(409, `These leave types have a history. Switch them off instead of removing them: ${gone.join(', ')}`);
  }
  if ((key === 'leave_tracking_from' || key === 'leave_year_start') && old[key] !== null && old[key] !== value && (await pool.query('SELECT 1 FROM public.leave_ledger LIMIT 1')).rowCount) throw new Refusal(409, 'Balances already exist, so this can no longer change. Use adjustments in the leave ledger.');
  await pool.query(`INSERT INTO public.hr_policies (key, proposed, proposed_by, proposed_at, proposed_note) VALUES ($1, $2, $3, now(), $4) ON CONFLICT (key) DO UPDATE SET proposed = EXCLUDED.proposed, proposed_by = EXCLUDED.proposed_by, proposed_at = now(), proposed_note = EXCLUDED.proposed_note`, [key, JSON.stringify(value), req.user.id, note]);
  await logAudit(pool, { actorId: req.user.id, actorName: own(req).name, action: 'policy_proposed', entity: 'HR policy', entityRef: POLICIES[key].label, entityId: key, meta: { value, note } });
  const leaders = await pool.query(`SELECT u.id FROM public.users u WHERE u.is_active AND u.role IN ('admin', 'super_admin') AND u.demo_group IS NOT DISTINCT FROM $1::text`, [req.user.demoGroup ?? null]);
  await notify(pool, { to: leaders.rows.map(r => r.id), actorId: req.user.id, type: 'status_change', message: `${own(req).name} proposed a company rule for approval: ${POLICIES[key].label}` });
  res.json({ ok: true });
}));
router.post('/policies/:key/decision', requireRole('admin'), noDemoRules, handle(async (req, res, pool) => {
  const key = req.params.key as PolicyKey, approve = req.body?.status === 'approved', note = clip(req.body?.note, 500);
  if (!['approved', 'rejected'].includes(req.body?.status)) throw new Refusal(400, 'status must be approved or rejected');
  const r = await pool.query(approve
    ? `UPDATE public.hr_policies h SET value = COALESCE(o.proposed, o.value), approved_by = $2, approved_at = now(), source = CASE WHEN o.proposed IS NULL THEN h.source END, proposed = NULL, proposed_by = NULL, proposed_at = NULL, proposed_note = NULL
         FROM (SELECT key, value, proposed FROM public.hr_policies WHERE key = $1 FOR UPDATE) o WHERE h.key = o.key AND (o.proposed IS NOT NULL OR (o.value IS NOT NULL AND h.approved_at IS NULL)) RETURNING o.value AS before, h.value AS after, NULL AS proposer`
    : `UPDATE public.hr_policies h SET proposed = NULL, proposed_by = NULL, proposed_at = NULL, proposed_note = NULL FROM (SELECT key, proposed, proposed_by FROM public.hr_policies WHERE key = $1 FOR UPDATE) o WHERE h.key = o.key AND o.proposed IS NOT NULL AND $2::text IS NOT NULL RETURNING o.proposed AS before, h.value AS after, o.proposed_by AS proposer`, [key, req.user.id]);
  if (!r.rowCount) throw new Refusal(409, 'Nothing is waiting for approval here');
  await logAudit(pool, { actorId: req.user.id, actorName: own(req).name, action: `policy_${req.body.status}`, entity: 'HR policy', entityRef: POLICIES[key].label, entityId: key, meta: { from: r.rows[0].before, to: r.rows[0].after, note } });
  await notify(pool, { to: [r.rows[0].proposer], actorId: req.user.id, type: 'status_change', message: `Your proposed rule "${POLICIES[key].label}" was not approved${note ? `: ${note}` : ''}` });
  res.json({ ok: true });
}));

// ---- employee records ----
const EMPLOYEE = `SELECT u.id, u.name, u.email, u.employee_id AS "employeeId", u.title, u.department::text AS department, u.role, u.is_head_of_department AS "isHead", u.account_status AS "accountStatus", u.reporting_manager_id AS "managerId", m.name AS "managerName",
    r.employment_status AS "employmentStatus", r.employment_type AS "employmentType", r.joining_date AS "joiningDate", r.exit_date AS "exitDate", r.shift_id AS "shiftId",
    (SELECT count(*) FROM public.employee_checklist c WHERE c.user_id = u.id AND c.done_at IS NULL)::int AS "openSteps"
  FROM public.users u LEFT JOIN public.users m ON m.id = u.reporting_manager_id LEFT JOIN public.employee_records r ON r.user_id = u.id`;
const DOCS = `SELECT d.id, d.category, d.title, d.file_name AS "fileName", d.mime_type AS "mimeType", d.size_bytes AS "sizeBytes", d.shared_with_employee AS shared, d.created_at AS "createdAt", b.name AS "uploadedBy"
  FROM public.employee_documents d LEFT JOIN public.users b ON b.id = d.uploaded_by WHERE d.user_id = $1 AND d.removed_at IS NULL`;
const target = async (req: any, pool: any, id = req.params.id) => { const who = await personInScope(pool, req.user, id); if (!who) throw new Refusal(404, 'Employee not found'); return who; };

router.get('/employees', hrOnly, handle(async (req, res, pool) => { res.json((await pool.query(`${EMPLOYEE} WHERE ${scopeSql('u', 1)} ORDER BY (u.account_status = 'disabled'), u.name`, scopeArgs(req.user))).rows); }));

// GET /me - the signed-in person's own record and the documents shared with them. HR's notes are not part of it.
router.get('/me', handle(async (req, res, pool) => {
  const [e, docs, steps] = await Promise.all([pool.query(`${EMPLOYEE} WHERE u.id = $1`, [req.user.id]), pool.query(`${DOCS} AND d.shared_with_employee ORDER BY d.created_at DESC`, [req.user.id]),
    pool.query(`SELECT id, kind, title, due_date AS "dueDate", done_at AS "doneAt" FROM public.employee_checklist WHERE user_id = $1 ORDER BY kind DESC, position`, [req.user.id])]);
  const { openSteps, ...employee } = e.rows[0];
  res.json({ employee, documents: docs.rows, steps: steps.rows });
}));

router.get('/employees/:id', hrOnly, handle(async (req, res, pool) => {
  const who = await target(req, pool), id = who.id;
  const [e, extra, docs, steps, clients, projects, pages, history] = await Promise.all([
    pool.query(`${EMPLOYEE} WHERE u.id = $1`, [id]), pool.query('SELECT exit_reason AS "exitReason", hr_note AS "hrNote" FROM public.employee_records WHERE user_id = $1', [id]), pool.query(`${DOCS} ORDER BY d.created_at DESC`, [id]),
    pool.query(`SELECT c.id, c.kind, c.title, c.due_date AS "dueDate", c.done_at AS "doneAt", c.critical, b.name AS "doneBy" FROM public.employee_checklist c LEFT JOIN public.users b ON b.id = c.done_by WHERE c.user_id = $1 ORDER BY c.kind DESC, c.position, c.created_at`, [id]),
    pool.query('SELECT DISTINCT c.id, c.name, a.function FROM public.client_assignments a JOIN public.clients c ON c.id = a.client_id WHERE a.user_id = $1 AND a.ended_at IS NULL ORDER BY c.name', [id]),
    pool.query(`SELECT p.id, p.name, c.name AS "clientName", p.lead_id = $1 AS lead FROM public.projects p JOIN public.clients c ON c.id = p.client_id WHERE p.archived_at IS NULL AND p.status IN ('planned', 'active', 'on_hold')
       AND (p.lead_id = $1 OR EXISTS (SELECT 1 FROM public.tasks t WHERE t.project_id = p.id AND $1 = ANY(t.assigned_to) AND t.status NOT IN ('done', 'cancelled'))) ORDER BY p.name LIMIT 50`, [id]),
    pool.query('SELECT page_path AS page FROM public.page_access WHERE user_id = $1 ORDER BY 1', [id]),
    pool.query(`SELECT id, actor_name AS "actorName", action, created_at AS "createdAt" FROM public.audit_log WHERE entity IN ('Employee', 'HR record') AND entity_id = $1 ORDER BY created_at DESC LIMIT 20`, [id]),
  ]);
  res.json({ employee: { ...e.rows[0], exitReason: null, hrNote: null, ...extra.rows[0] }, documents: docs.rows, steps: steps.rows, clients: clients.rows, projects: projects.rows, pages: pages.rows.map(p => p.page), history: history.rows,
    canEditRole: isLeadershipRole(req.user.role), self: id === req.user.id });
}));

const STATUS = ['probation', 'confirmed', 'notice', 'exited'], TYPES = ['full_time', 'part_time', 'intern', 'contract'];
// PATCH /employees/:id - facts HR keeps. Department, access role and account status stay with leadership (Admin), because they change what a person can open.
router.patch('/employees/:id', hrOnly, handle(async (req, res, pool) => {
  const who = await target(req, pool), b = req.body ?? {}, has = (k: string) => Object.prototype.hasOwnProperty.call(b, k);
  if (who.id === req.user.id && !isLeadershipRole(req.user.role)) throw new Refusal(403, 'Another HR person or an administrator keeps your own record');
  const u = (await pool.query('SELECT role FROM public.users WHERE id = $1', [who.id])).rows[0];
  if (isLeadershipRole(u.role) && !isLeadershipRole(req.user.role)) throw new Refusal(403, 'Only an administrator can change this record');
  const policy = await loadPolicy(pool);
  if (has('employmentStatus') && b.employmentStatus !== null && !STATUS.includes(b.employmentStatus)) throw new Refusal(400, 'Unknown employment status');
  if (has('employmentType') && b.employmentType !== null && !TYPES.includes(b.employmentType)) throw new Refusal(400, 'Unknown employment type');
  for (const k of ['joiningDate', 'exitDate']) if (has(k) && day(b[k]) === undefined) throw new Refusal(400, 'Enter a valid date');
  if (has('shiftId') && b.shiftId && !policy.shifts?.some(s => s.id === b.shiftId)) throw new Refusal(400, 'Choose a shift from the approved list');
  if (b.managerId) { const problem = await checkManager(pool, who.id, String(b.managerId)); if (problem) throw new Refusal(400, problem); }
  const cur = (await pool.query(`${EMPLOYEE} WHERE u.id = $1`, [who.id])).rows[0], more = (await pool.query('SELECT exit_reason, hr_note FROM public.employee_records WHERE user_id = $1', [who.id])).rows[0] ?? {};
  const next = {
    employeeId: has('employeeId') ? clip(b.employeeId, 40) : cur.employeeId, title: has('title') ? clip(b.title, 120) : cur.title, managerId: has('managerId') ? b.managerId || null : cur.managerId,
    employmentStatus: has('employmentStatus') ? b.employmentStatus : cur.employmentStatus, employmentType: has('employmentType') ? b.employmentType : cur.employmentType, joiningDate: has('joiningDate') ? day(b.joiningDate) : cur.joiningDate,
    exitDate: has('exitDate') ? day(b.exitDate) : cur.exitDate, shiftId: has('shiftId') ? b.shiftId || null : cur.shiftId, exitReason: has('exitReason') ? clip(b.exitReason, 500) : more.exit_reason ?? null, hrNote: has('hrNote') ? clip(b.hrNote, 2000) : more.hr_note ?? null,
  } as Record<string, any>;
  if (next.joiningDate && next.exitDate && next.exitDate < next.joiningDate) throw new Refusal(400, 'The exit date must be after the joining date');
  if (['notice', 'exited'].includes(next.employmentStatus) && !next.exitDate) throw new Refusal(400, 'Enter the last working day');
  const leaving = (await pool.query(`SELECT status FROM public.offboardings WHERE user_id = $1 AND status <> 'cancelled' ORDER BY started_at DESC LIMIT 1`, [who.id])).rows[0]?.status;
  if (next.employmentStatus === 'exited' && cur.employmentStatus !== 'exited' && leaving !== 'closed') throw new Refusal(409, 'An exit is completed by the sign-off under Leaving, once nothing critical is open. Access can be closed at any time in Admin.');
  if (leaving === 'open' && (!next.exitDate || next.employmentStatus !== 'notice') && (has('exitDate') || has('employmentStatus'))) throw new Refusal(409, 'Offboarding is open. Stop it under Leaving first.');
  const changed = Object.keys(next).filter(k => (next[k] ?? null) !== ((k === 'exitReason' ? more.exit_reason : k === 'hrNote' ? more.hr_note : cur[k]) ?? null));
  try {
    await tx(pool, async db => {
      await db.query('UPDATE public.users SET employee_id = $2, title = $3, reporting_manager_id = $4 WHERE id = $1', [who.id, next.employeeId, next.title, next.managerId]);
      await db.query(`INSERT INTO public.employee_records (user_id, employment_status, employment_type, joining_date, exit_date, exit_reason, shift_id, hr_note, updated_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        ON CONFLICT (user_id) DO UPDATE SET employment_status = $2, employment_type = $3, joining_date = $4, exit_date = $5, exit_reason = $6, shift_id = $7, hr_note = $8, updated_by = $9, updated_at = now()`,
        [who.id, next.employmentStatus, next.employmentType, next.joiningDate, next.exitDate, next.exitReason, next.shiftId, next.hrNote, req.user.id]);
      if (leaving === 'open' && next.exitDate) await db.query(`UPDATE public.offboardings SET last_day = $2 WHERE user_id = $1 AND status = 'open'`, [who.id, next.exitDate]);
    });
  } catch (e: any) { if (e.code === '23505') throw new Refusal(409, 'Another employee already has this employee ID'); throw e; }
  // which facts changed, never what was written in the confidential ones
  if (changed.length) await logAudit(pool, { actorId: req.user.id, actorName: own(req).name, action: 'hr_record_updated', entity: 'HR record', entityRef: who.name, entityId: who.id, meta: { fields: changed } });
  res.json({ ok: true, changed });
}));

// ---- joining and leaving ----
router.post('/employees/:id/checklist', hrOnly, handle(async (req, res, pool) => {
  const who = await target(req, pool), { kind, dueDate } = req.body ?? {}, titles = (Array.isArray(req.body?.titles) ? req.body.titles : []).map((t: unknown) => clip(t, 200)).filter(Boolean);
  if (!['onboarding', 'offboarding'].includes(kind) || !titles.length || titles.length > 40) throw new Refusal(400, 'Write at least one step');
  if (dueDate && !isDay(dueDate)) throw new Refusal(400, 'Enter a valid date');
  await pool.query(`INSERT INTO public.employee_checklist (user_id, kind, title, position, due_date, critical) SELECT $1::varchar, $2::text, t, (SELECT count(*) FROM public.employee_checklist WHERE user_id = $1::varchar AND kind = $2::text) + n, $4::date, $5 FROM unnest($3::text[]) WITH ORDINALITY AS x(t, n) ON CONFLICT (user_id, kind, title) DO NOTHING`, [who.id, kind, titles, dueDate || null, kind === 'offboarding' && req.body?.critical === true]);
  await logAudit(pool, { actorId: req.user.id, actorName: own(req).name, action: `${kind}_steps_added`, entity: 'HR record', entityRef: who.name, entityId: who.id, meta: { steps: titles.length } });
  res.status(201).json({ ok: true });
}));
router.patch('/checklist/:id', hrOnly, handle(async (req, res, pool) => {
  const step = (await pool.query('SELECT id, user_id, title, critical FROM public.employee_checklist WHERE id = $1', [req.params.id])).rows[0];
  if (!step) throw new Refusal(404, 'Step not found');
  const who = await target(req, pool, step.user_id), done = req.body?.done === true;
  if (step.critical && step.user_id === req.user.id) throw new Refusal(403, 'Someone else has to do this for you');
  await pool.query('UPDATE public.employee_checklist SET done_at = CASE WHEN $2 THEN now() END, done_by = CASE WHEN $2 THEN $3 END WHERE id = $1', [step.id, done, req.user.id]);
  await logAudit(pool, { actorId: req.user.id, actorName: own(req).name, action: done ? 'checklist_step_done' : 'checklist_step_reopened', entity: 'HR record', entityRef: who.name, entityId: who.id, meta: { step: step.title } });
  res.json({ ok: true });
}));
router.delete('/checklist/:id', hrOnly, handle(async (req, res, pool) => {
  const step = (await pool.query('SELECT id, user_id, title, critical FROM public.employee_checklist WHERE id = $1 AND done_at IS NULL', [req.params.id])).rows[0];
  if (!step) throw new Refusal(404, 'Only a step that is not done can be removed');
  const who = await target(req, pool, step.user_id);
  if (step.critical && !isLeadershipRole(req.user.role)) throw new Refusal(403, 'Only an administrator can remove a critical step');
  if (step.user_id === req.user.id) throw new Refusal(403, 'Someone else has to do this for you');
  await pool.query('DELETE FROM public.employee_checklist WHERE id = $1', [step.id]);
  await logAudit(pool, { actorId: req.user.id, actorName: own(req).name, action: 'checklist_step_removed', entity: 'HR record', entityRef: who.name, entityId: who.id, meta: { step: step.title } });
  res.json({ ok: true });
}));

// ---- confidential documents: kept in the database like task files, never at a public address; every download by HR is recorded ----
const MAX = 10 * 1024 * 1024;
// the type is decided from the file's first bytes, not from what the browser claims
const kindOf = (b: Buffer): string | null => (b.subarray(0, 5).toString('latin1') === '%PDF-' ? 'application/pdf' : b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' ? 'image/png' : b.subarray(0, 3).toString('hex') === 'ffd8ff' ? 'image/jpeg' : null);
export const uploadOne = (field: string) => (req: any, res: any, next: any) => multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX, files: 1 } }).single(field)(req, res, (err: any) =>
  (err ? res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'The file is larger than 10 MB' : 'The upload failed' }) : next()));
export const checkedFile = (req: any): { name: string; mime: string; data: Buffer; size: number } | null => {
  const f = req.file; if (!f) return null;
  const mime = kindOf(f.buffer); if (!mime) throw new Refusal(400, 'Upload a PDF, JPG or PNG file');
  return { name: String(f.originalname).replace(/[\r\n"\\/]/g, '_').slice(0, 200), mime, data: f.buffer, size: f.size };
};
export const sendFile = (res: any, name: string, mime: string, data: Buffer) => {
  res.setHeader('Content-Type', mime); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`); res.send(data);
};
const CATEGORIES = ['identity', 'contract', 'education', 'policy', 'exit', 'other'];
router.post('/employees/:id/documents', hrOnly, uploadOne('file'), handle(async (req, res, pool) => {
  const who = await target(req, pool), file = checkedFile(req), title = clip(req.body?.title, 200), category = req.body?.category;
  if (!file) throw new Refusal(400, 'Choose a file');
  if (!title || !CATEGORIES.includes(category)) throw new Refusal(400, 'Enter a title and choose a category');
  const shared = req.body?.shared === 'true';
  const r = await pool.query('INSERT INTO public.employee_documents (user_id, category, title, file_name, mime_type, size_bytes, file_data, shared_with_employee, uploaded_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id', [who.id, category, title, file.name, file.mime, file.size, file.data, shared, req.user.id]);
  await logAudit(pool, { actorId: req.user.id, actorName: own(req).name, action: 'hr_document_added', entity: 'HR record', entityRef: who.name, entityId: who.id, meta: { category, shared } });
  if (shared) await notify(pool, { to: [who.id], actorId: req.user.id, type: 'status_change', message: `HR shared a document with you: ${title}` });
  res.status(201).json({ id: r.rows[0].id });
}));
router.get('/documents/:id/download', handle(async (req, res, pool) => {
  const d = (await pool.query('SELECT * FROM public.employee_documents WHERE id = $1 AND removed_at IS NULL', [req.params.id])).rows[0], mine = d?.user_id === req.user.id && d.shared_with_employee;
  if (!d || (!mine && !(canManageHr(req.user) && await personInScope(pool, req.user, d.user_id)))) throw new Refusal(404, 'Document not found');
  if (d.user_id !== req.user.id) await logAudit(pool, { actorId: req.user.id, actorName: own(req).name, action: 'hr_document_opened', entity: 'HR record', entityRef: (await target(req, pool, d.user_id)).name, entityId: d.user_id, meta: { category: d.category } });
  sendFile(res, d.file_name, d.mime_type, d.file_data);
}));
router.patch('/documents/:id', hrOnly, handle(async (req, res, pool) => {
  const d = (await pool.query('SELECT user_id, title, category FROM public.employee_documents WHERE id = $1 AND removed_at IS NULL', [req.params.id])).rows[0];
  if (!d) throw new Refusal(404, 'Document not found');
  const who = await target(req, pool, d.user_id), b = req.body ?? {};
  if (b.removed === true) await pool.query('UPDATE public.employee_documents SET removed_at = now(), removed_by = $2 WHERE id = $1', [req.params.id, req.user.id]);
  else if (typeof b.shared === 'boolean') await pool.query('UPDATE public.employee_documents SET shared_with_employee = $2 WHERE id = $1', [req.params.id, b.shared]);
  else throw new Refusal(400, 'Nothing to change');
  await logAudit(pool, { actorId: req.user.id, actorName: own(req).name, action: b.removed ? 'hr_document_removed' : b.shared ? 'hr_document_shared' : 'hr_document_unshared', entity: 'HR record', entityRef: who.name, entityId: who.id, meta: { category: d.category } });
  res.json({ ok: true });
}));

// ---- overview for HR and the CEO ----
router.get('/overview', hrOnly, handle(async (req, res, pool) => {
  const today = businessDay(), month = today.slice(0, 7), args = scopeArgs(req.user), p = await loadPolicy(pool), people = await peopleInScope(pool, req.user, today, today), ids = people.map(x => x.id);
  const all = await monthOf(pool, people, month, p), now = people.map(u => ({ u, d: all.get(u.id)!.days.find(x => x.date === today)!, t: all.get(u.id)!.totals }));
  const [leave, fixes, sheets, away, steps, exits, gaps, rules] = await Promise.all([
    pool.query(`SELECT l.id, l.user_id AS "userId", u.name, l.type, l.from_date AS "from", l.to_date AS "to", l.day_part AS "dayPart", l.days::float, l.paid_days::float AS "paidDays", l.unpaid_days::float AS "unpaidDays" FROM public.leave_requests l JOIN public.users u ON u.id = l.user_id WHERE l.status = 'pending' AND ${scopeSql('u', 1)} ORDER BY l.from_date`, args),
    pool.query(`SELECT c.id, u.name, c.date, c.reason FROM public.attendance_corrections c JOIN public.users u ON u.id = c.user_id WHERE c.status = 'pending' AND ${scopeSql('u', 1)} ORDER BY c.date`, args),
    pool.query(`SELECT count(*)::int AS n FROM public.timesheets t JOIN public.users u ON u.id = t.user_id WHERE t.status = 'submitted' AND ${scopeSql('u', 1)}`, args),
    pool.query(`SELECT l.id, l.user_id AS "userId", u.name, u.department::text AS department, l.type, l.from_date AS "from", l.to_date AS "to", l.day_part AS "dayPart" FROM public.leave_requests l JOIN public.users u ON u.id = l.user_id WHERE l.status = 'approved' AND l.to_date >= $5 AND l.from_date <= $6 AND ${scopeSql('u', 1)} ORDER BY l.from_date, u.name`, [...args, today, addDays(today, 30)]),
    pool.query(`SELECT u.id, u.name, c.kind, count(*)::int AS total, count(c.done_at)::int AS done, min(c.due_date) FILTER (WHERE c.done_at IS NULL) AS "nextDue" FROM public.employee_checklist c JOIN public.users u ON u.id = c.user_id WHERE ${scopeSql('u', 1)} GROUP BY u.id, u.name, c.kind HAVING count(*) > count(c.done_at) ORDER BY u.name`, args),
    pool.query(`SELECT u.id, u.name, u.department::text AS department, r.exit_date AS "exitDate" FROM public.employee_records r JOIN public.users u ON u.id = r.user_id WHERE r.exit_date >= $5 AND ${scopeSql('u', 1)} ORDER BY r.exit_date`, [...args, today]),
    pool.query(`SELECT count(*) FILTER (WHERE r.joining_date IS NULL)::int AS joining, count(*) FILTER (WHERE u.employee_id IS NULL)::int AS ids FROM public.users u LEFT JOIN public.employee_records r ON r.user_id = u.id WHERE u.account_status <> 'disabled' AND u.role <> 'viewer' AND ${scopeSql('u', 1)}`, args),
    pool.query('SELECT count(*) FILTER (WHERE proposed IS NOT NULL)::int AS waiting, count(*) FILTER (WHERE value IS NOT NULL AND approved_at IS NULL AND proposed IS NULL)::int AS unconfirmed, count(*) FILTER (WHERE value IS NOT NULL OR proposed IS NOT NULL)::int AS known FROM public.hr_policies'),
  ]);
  const missing = missingForLeave(p), exhausted: any[] = [];
  if (!missing.length) for (const u of people) for (const b of await tx(pool, async db => { await lockLeave(db, u.id); await syncLeave(db, u.id, p); return balancesOf(db, u.id, p); })) if (b.paid && b.yearlyDays > 0 && b.available < 0.5 && (b.accrued || b.opening)) exhausted.push({ id: u.id, name: u.name, type: b.name, remaining: b.remaining, pending: b.pending });
  const isIn = (x: (typeof now)[number]) => x.d.state === 'present', off = (x: (typeof now)[number]) => ['holiday', 'off'].includes(x.d.state), full = (x: (typeof now)[number]) => !!x.d.leave && x.d.leave.portion >= 1;
  const count = (f: (x: (typeof now)[number]) => boolean) => now.filter(f).length;
  res.json({
    today, month, people: people.length, attendance: { present: count(isIn), late: count(x => x.d.late > 0), onLeave: count(x => !!x.d.leave), notIn: count(x => !isIn(x) && !full(x) && !off(x)), dayOff: count(x => !isIn(x) && off(x)) },
    notIn: now.filter(x => !isIn(x) && !full(x) && !off(x)).map(x => ({ id: x.u.id, name: x.u.name, department: x.u.department })),
    pendingLeave: leave.rows, corrections: fixes.rows, timesheets: sheets.rows[0].n, upcoming: away.rows, checklists: steps.rows, exits: exits.rows, gaps: gaps.rows[0], leaveReady: !missing.length, missing, exhausted,
    unpaid: { rule: UNPAID_FORMULA(p), people: now.filter(x => x.t.unpaidDays || x.t.noRecord || x.t.undecidedLeave).map(x => ({ id: x.u.id, name: x.u.name, unpaid: x.t.unpaidDays, noRecord: x.t.noRecord, undecided: x.t.undecidedLeave })) },
    staffing: [...new Set(now.map(x => x.u.department ?? ''))].sort().map(d => { const g = now.filter(x => (x.u.department ?? '') === d); return { department: d || null, people: g.length, present: g.filter(isIn).length, onLeave: g.filter(x => x.d.leave).length }; }),
    policy: { waiting: rules.rows[0].waiting, unconfirmed: rules.rows[0].unconfirmed, notSet: POLICY_KEYS.length - rules.rows[0].known },
  });
}));

// GET /report?month= - one line per employee, with every part of the calculation, for everyone who may see attendance and leave
router.get('/report', requireAccess(canSeePeople), handle(async (req, res, pool) => {
  const month = req.query.month || businessDay().slice(0, 7);
  if (!isMonth(month)) throw new Refusal(400, 'Choose a month');
  const from = `${month}-01`, to = addDays(addMonths(from, 1), -1), p = await loadPolicy(pool), people = await peopleInScope(pool, req.user, from, to), all = await monthOf(pool, people, month, p), ids = people.map(x => x.id);
  const [done, ids2, taken] = await Promise.all([pool.query('SELECT user_id, totals, approved_at FROM public.attendance_months WHERE month = $1 AND user_id = ANY($2)', [from, ids]), pool.query('SELECT id, employee_id FROM public.users WHERE id = ANY($1)', [ids]),
    pool.query(`SELECT l.user_id, l.id, l.type, l.from_date AS "from", l.to_date AS "to", l.day_part AS "dayPart", (SELECT sum(d.portion)::float FROM public.leave_days d WHERE d.request_id = l.id AND d.date BETWEEN $1 AND $2) AS days, (SELECT sum(d.paid)::float FROM public.leave_days d WHERE d.request_id = l.id AND d.date BETWEEN $1 AND $2) AS paid
       FROM public.leave_requests l WHERE l.status = 'approved' AND l.from_date <= $2 AND l.to_date >= $1 AND l.user_id = ANY($3) ORDER BY l.from_date`, [from, to, ids])]);
  res.json({ month, finished: to < businessDay(), unpaidRule: UNPAID_FORMULA(p), daysOffDecided: !!p.weekly_off, missing: missingForLeave(p), note: 'Attendance and approved leave only. No pay is calculated or changed here.', people: people.map(u => {
    const t = all.get(u.id)!.totals, a = done.rows.find(x => x.user_id === u.id);
    return { id: u.id, name: u.name, employeeId: ids2.rows.find(x => x.id === u.id)?.employee_id ?? null, department: u.department, totals: t, approved: !!a, changedSince: !!a && !sameTotals(a.totals, approvalTotals(t)), leave: taken.rows.filter(l => l.user_id === u.id).map(({ user_id, ...l }) => ({ ...l, type: p.leave_types?.find(t => t.code === l.type)?.name ?? `${l.type.charAt(0).toUpperCase()}${l.type.slice(1)} leave` })) };
  }) });
}));

export default router;
