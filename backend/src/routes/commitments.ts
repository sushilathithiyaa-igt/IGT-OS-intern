import { Router } from 'express';
import type { Pool } from 'pg';
import { requireAuth } from '../middleware/auth';
import { isStaffRole, taskVisibleSql } from '../lib/access';
import { Cx, loadRules } from '../lib/approvals';
import { logAudit } from '../lib/auditLog';
import { businessDay, isDay } from '../lib/businessDate';
import { canAccessClient } from '../lib/clientAccess';
import { Commitment, loadCommitments, rightsOf, soonDays } from '../lib/commitments';
import { handle, own, Refusal, tx, VIEW_ONLY } from '../lib/hrPeople';
import type { Db } from '../lib/hrPolicy';
import { notify } from '../lib/notify';
import { ablePerson, ownedClients } from '../lib/ownership';
import { addEvidence, CHANGED, checkMeeting, event, evidence, history, readEvidence, sendEvidence, taken, UUID } from '../lib/registers';
import { escalateTo, sweepSoon } from '../lib/reminders';
import { safeText } from '../lib/secretText';
import { uploadOne } from './hr';

// Commitments made to clients. Anybody who works with a client can write one down; the owner and the date count once operations, leadership or the client's owner confirms them.
const router = Router();
router.use(requireAuth, VIEW_ONLY);
const audit = (pool: Pool, req: any, action: string, k: any, client: string, meta: object = {}) => logAudit(pool, { actorId: req.user.id, actorName: own(req).name, action, entity: 'Commitment', entityRef: k.title, entityId: k.id, clientName: client, meta });
const TWICE = taken('This commitment is already open for this client');
const find = async (db: Db, req: any, id = req.params.id): Promise<Commitment> => {
  const k = UUID.test(id) ? (await loadCommitments(db, req.user, 'k.id = $1', [id]))[0] : null;
  if (!k) throw new Refusal(404, 'Commitment not found');
  return k;
};
const lock = async (db: Db, req: any, version: unknown) => {
  if (!UUID.test(req.params.id)) throw new Refusal(404, 'Commitment not found');
  const row = (await db.query('SELECT * FROM public.client_commitments WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0], k = await find(db, req);
  if (Number(version) !== row.version) throw new Refusal(409, CHANGED);
  return { row, k };
};
const need = (yes: boolean, message = 'Operations, leadership or the client’s owner does this') => { if (!yes) throw new Refusal(403, message); };

router.get('/', handle(async (req, res, pool) => {
  const c = req.query.client as string | undefined;
  if (c && (!UUID.test(c) || !(await canAccessClient(pool, req.user, c)))) throw new Refusal(404, 'Client not found');
  sweepSoon(pool);
  res.json({ today: businessDay(), soonDays: await soonDays(pool), commitments: await loadCommitments(pool, req.user, c ? 'k.client_id = $1' : `($1::boolean OR NOT COALESCE(c.is_test_fixture, false))`, [c ?? req.user.demoGroup === 'fixture']) });
}));
router.get('/:id', handle(async (req, res, pool) => { const k = await find(pool, req); res.json({ ...k, history: await history(pool, 'commitment_id', k.id), files: await evidence(pool, 'commitment_id', k.id) }); }));

const read = async (db: Db, pool: Pool, req: any, clientId: string, old?: any) => {
  const b = req.body ?? {}, title = safeText(b.title, 200), branch = b.branchId || null, task = b.taskId || null, project = b.projectId || null, owner = b.ownerId || null, due = b.dueOn || null, staff = isStaffRole(req.user.role);
  if (!title) throw new Refusal(400, 'Write what was promised');
  if (due && !isDay(due)) throw new Refusal(400, 'Enter a valid date');
  if (owner && owner !== old?.owner_id) await ablePerson(db, owner, req.user.demoGroup);
  if (branch && (!UUID.test(branch) || !(await db.query('SELECT 1 FROM public.client_branches WHERE id = $1 AND client_id = $2', [branch, clientId])).rowCount)) throw new Refusal(400, 'This branch belongs to a different client');
  if (task && task !== old?.task_id && (!UUID.test(task) || !(await db.query(`SELECT 1 FROM public.tasks t WHERE t.id = $1 AND t.client_id = $2 AND ($3::boolean OR ${taskVisibleSql('t', 4)})`, [task, clientId, staff, req.user.id])).rowCount)) throw new Refusal(400, 'Choose a task of this client that you can open');
  if (project && (!UUID.test(project) || !(await db.query('SELECT 1 FROM public.projects WHERE id = $1 AND client_id = $2', [project, clientId])).rowCount)) throw new Refusal(400, 'Choose a project of this client');
  return { title, details: safeText(b.details, 2000), branch_id: branch, owner_id: owner, due_on: due, task_id: task, project_id: project, meeting_id: await checkMeeting(db, req.user, b.meetingId, staff, old?.meeting_id) } as Record<string, any>;
};
router.post('/', handle(async (req, res, pool) => {
  const clientId = req.body?.clientId, me = req.user;
  if (typeof clientId !== 'string' || !UUID.test(clientId) || !(await pool.query('SELECT 1 FROM public.clients WHERE id = $1 AND archived_at IS NULL', [clientId])).rowCount || !(await canAccessClient(pool, me, clientId))) throw new Refusal(403, 'You do not work with this client');
  const { id, owner, sure, client } = await tx(pool, async db => {
    const f = await read(db, pool, req, clientId), c = (await ownedClients(db, 'c.id = $1', [clientId]))[0], sure = rightsOf(me, { p_id: c.primary?.id ?? null, b_id: c.backup?.id ?? null, owner_id: null }).manage && !!f.owner_id && !!f.due_on, cols = Object.keys(f);
    const id = (await db.query(`INSERT INTO public.client_commitments (${cols.join(', ')}, client_id, created_by, confirmed_by, confirmed_at, proposal_id) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}, $${cols.length + 1}, $${cols.length + 2}, $${cols.length + 3}, $${cols.length + 4}, $${cols.length + 5}) RETURNING id`, [...Object.values(f), clientId, me.id, sure ? me.id : null, sure ? new Date() : null, req.proposalId ?? null]).catch(TWICE)).rows[0].id;
    await event(db, 'commitment_id', id, 1, 'added', me.id, null, { owner: f.owner_id, due: f.due_on, confirmed: sure });
    return { id, owner: f.owner_id, sure, client: c };
  });
  const k = await find(pool, req, id);
  await audit(pool, req, 'commitment_added', k, client.name, { confirmed: sure });
  if (sure) await notify(pool, { to: [owner], actorId: me.id, type: 'assignment', message: `You are accountable for a commitment to ${client.name}: ${k.title}, due ${k.dueOn}` });
  else await notify(pool, { to: [client.primary?.id], actorId: me.id, type: 'status_change', message: `Please confirm who is accountable and the date of a commitment to ${client.name}: ${k.title}` });
  res.status(201).json(k);
}));
router.patch('/:id', handle(async (req, res, pool) => {
  const { row, k, changed, sure } = await tx(pool, async db => {
    const { row, k } = await lock(db, req, req.body?.version), me = req.user;
    need(k.rights.manage || (row.created_by === me.id && !row.confirmed_at));
    if (!['open', 'in_progress'].includes(row.status)) throw new Refusal(409, 'This commitment is closed');
    const f = await read(db, pool, req, row.client_id, row), cols = Object.keys(f), changed = cols.filter(c => (f[c] ?? null) !== (row[c] ?? null)), sure = k.rights.manage && !!f.owner_id && !!f.due_on;
    if (row.confirmed_at && row.due_on && f.due_on && f.due_on > row.due_on && !safeText(req.body?.reason, 500)) throw new Refusal(400, 'Write why the date moves');
    if (changed.length || (sure && !row.confirmed_at)) {
      await db.query(`UPDATE public.client_commitments SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')}, confirmed_at = CASE WHEN $${cols.length + 2} THEN COALESCE(confirmed_at, now()) END, confirmed_by = CASE WHEN $${cols.length + 2} THEN COALESCE(confirmed_by, $${cols.length + 3}) END, version = version + 1, updated_at = now() WHERE id = $1`, [row.id, ...Object.values(f), sure, me.id]).catch(TWICE);
      await event(db, 'commitment_id', row.id, row.version + 1, sure && !row.confirmed_at ? 'confirmed' : 'edited', me.id, safeText(req.body?.reason, 500), Object.fromEntries(changed.map(c => [c, { from: row[c], to: f[c] }])));
    }
    return { row, k, changed, sure };
  });
  const now = await find(pool, req);
  if (changed.length || (sure && !row.confirmed_at)) await audit(pool, req, sure && !row.confirmed_at ? 'commitment_confirmed' : 'commitment_edited', now, k.clientName, { fields: changed });
  if (sure && now.owner && (now.owner.id !== row.owner_id || !row.confirmed_at)) await notify(pool, { to: [now.owner.id], actorId: req.user.id, type: 'assignment', message: `You are accountable for a commitment to ${k.clientName}: ${now.title}, due ${now.dueOn}` });
  res.json(now);
}));

// POST /:id/:action - one step on the commitment. Every step is written into its history.
const STEPS = ['start', 'block', 'unblock', 'escalate', 'complete', 'cancel', 'reopen'] as const;
router.post('/:id/:action(start|block|unblock|escalate|complete|cancel|reopen)', handle(async (req, res, pool) => {
  const action = req.params.action as (typeof STEPS)[number], me = req.user, note = safeText(req.body?.note, 1000);
  const { k } = await tx(pool, async db => {
    const { row, k } = await lock(db, req, req.body?.version), open = ['open', 'in_progress'].includes(row.status);
    need(['cancel', 'reopen'].includes(action) ? k.rights.manage : k.rights.work, ['cancel', 'reopen'].includes(action) ? undefined : 'The accountable person, operations or the client’s owner does this');
    if (action === 'reopen' ? open : !open) throw new Refusal(409, open ? 'This commitment is still open' : 'This commitment is closed');
    const set: Record<string, any> = {};
    if (action === 'start') { if (row.status === 'in_progress') throw new Refusal(409, 'Work on this has already started'); set.status = 'in_progress'; }
    if (action === 'block') {
      if (!note) throw new Refusal(400, 'Write what is in the way');
      if (!['client', 'agency', 'vendor'].includes(req.body?.waitingOn)) throw new Refusal(400, 'Choose who has to act');
      Object.assign(set, { blocker: note, waiting_on: req.body.waitingOn, blocked_at: new Date() });
    }
    if (action === 'unblock') { if (!row.blocker) throw new Refusal(409, 'Nothing is blocking this'); Object.assign(set, { blocker: null, waiting_on: null, blocked_at: null }); }
    if (action === 'escalate') { if (!note) throw new Refusal(400, 'Write what you need'); if (row.escalated_at) throw new Refusal(409, 'This was already escalated'); Object.assign(set, { escalated_at: new Date(), escalated_by: me.id, escalation_note: note }); }
    if (action === 'complete') {
      if (!note) throw new Refusal(400, 'Write how the client got it');
      if (!row.confirmed_at) throw new Refusal(409, 'Confirm the accountable person and the date first');
      if (row.task_id && !['done', 'cancelled'].includes((await db.query('SELECT status::text FROM public.tasks WHERE id = $1', [row.task_id])).rows[0]?.status)) throw new Refusal(409, 'The linked task is not finished yet');
      Object.assign(set, { status: 'done', closed_at: new Date(), closed_by: me.id, close_note: note, blocker: null, waiting_on: null, blocked_at: null });
    }
    if (action === 'cancel') { if (!note) throw new Refusal(400, 'Write why it is cancelled'); Object.assign(set, { status: 'cancelled', closed_at: new Date(), closed_by: me.id, close_note: note }); }
    if (action === 'reopen') { if (!note) throw new Refusal(400, 'Write why it is open again'); Object.assign(set, { status: 'open', closed_at: null, closed_by: null, close_note: null, escalated_at: null, escalated_by: null, escalation_note: null }); }
    const cols = Object.keys(set);
    await db.query(`UPDATE public.client_commitments SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')}, version = version + 1, updated_at = now() WHERE id = $1`, [row.id, ...Object.values(set)]).catch(TWICE);
    await event(db, 'commitment_id', row.id, row.version + 1, { start: 'started', block: 'blocked', unblock: 'unblocked', escalate: 'escalated', complete: 'completed', cancel: 'cancelled', reopen: 'reopened' }[action], me.id, note, action === 'block' ? { waitingOn: set.waiting_on } : null);
    return { k };
  });
  await audit(pool, req, `commitment_${action}`, k, k.clientName, { note });
  if (action === 'escalate') {
    const cx = await Cx.open(pool), rule = (await loadRules(pool)).get('commitment');
    await notify(pool, { to: escalateTo(cx, rule?.escalateTo ?? ['leadership'], k.clientOwner?.id ?? null, k.backup?.id ?? null, me.id), actorId: me.id, type: 'status_change', message: `${own(req).name} needs help with a commitment to ${k.clientName}, "${k.title}": ${note}` });
  }
  if (['complete', 'cancel', 'reopen'].includes(action)) await notify(pool, { to: [k.owner?.id, k.clientOwner?.id], actorId: me.id, type: 'status_change', message: `The commitment to ${k.clientName}, "${k.title}", was ${{ complete: 'completed', cancel: 'cancelled', reopen: 'opened again' }[action as 'complete']}` });
  res.json(await find(pool, req));
}));
router.post('/:id/evidence', uploadOne('file'), handle(async (req, res, pool) => {
  const e = readEvidence(req);
  const k = await tx(pool, async db => {
    const k = await find(db, req); need(k.rights.work || k.createdById === req.user.id, 'The accountable person, operations or the client’s owner does this');
    const v = (await db.query('SELECT version FROM public.client_commitments WHERE id = $1 FOR UPDATE', [k.id])).rows[0].version;
    await addEvidence(db, 'commitment_id', k.id, e, req.user.id); await event(db, 'commitment_id', k.id, v, 'evidence_added', req.user.id, e.label); return k;
  });
  await audit(pool, req, 'commitment_evidence_added', k, k.clientName, { label: e.label });
  res.status(201).json({ ok: true });
}));
router.get('/:id/evidence/:evidenceId', handle(async (req, res, pool) => { const k = await find(pool, req); await sendEvidence(pool, res, 'commitment_id', k.id, req.params.evidenceId); }));
export default router;
