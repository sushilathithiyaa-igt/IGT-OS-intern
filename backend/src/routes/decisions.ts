import { Router } from 'express';
import type { Pool } from 'pg';
import { requireAuth } from '../middleware/auth';
import { isLeadershipRole, isStaffRole } from '../lib/access';
import { Cx } from '../lib/approvals';
import { logAudit } from '../lib/auditLog';
import { businessDay, isDay } from '../lib/businessDate';
import { canAccessClient, involvedClientSql } from '../lib/clientAccess';
import { handle, own, Refusal, tx, VIEW_ONLY } from '../lib/hrPeople';
import type { Db } from '../lib/hrPolicy';
import { notify } from '../lib/notify';
import { ablePerson } from '../lib/ownership';
import { addEvidence, CHANGED, checkMeeting, event, evidence, history, readEvidence, sendEvidence, taken, UUID } from '../lib/registers';
import { safeText } from '../lib/secretText';
import { uploadOne } from './hr';

// The decisions register. A draft is a proposal and binds nobody. It becomes a decision when leadership approves it, and is then never edited: a newer decision replaces it, or leadership voids it with a reason.
const router = Router();
router.use(requireAuth, VIEW_ONLY);
const DEPARTMENTS = async (db: Db) => (await db.query('SELECT unnest(enum_range(NULL::public.user_department))::text AS d')).rows.map(r => r.d as string);
const mayPropose = (u: any) => u.role !== 'viewer' && (isStaffRole(u.role) || !!u.isHead);
const audit = (pool: Pool, req: any, action: string, d: any, meta: object = {}) => logAudit(pool, { actorId: req.user.id, actorName: own(req).name, action, entity: 'Decision', entityRef: `D-${d.number}`, entityId: d.id, meta });
const TWICE = taken('You already have a draft with this title');

/** Who reads what, in SQL, so that lists, details and files all agree. Binds: my id, leadership, staff or head, my department, my demo group, staff. */
const VISIBLE = `(d.demo_group IS NOT DISTINCT FROM $5::text AND ($2::boolean OR d.created_by = $1 OR d.maker_id = $1 AND d.status IN ('approved', 'superseded') OR (d.status IN ('approved', 'superseded') AND (d.audience = 'everyone' OR (d.audience = 'managers' AND $3::boolean))
  AND (d.scope <> 'department' OR $6::boolean OR d.department = $4) AND (d.client_id IS NULL OR $6::boolean OR EXISTS (SELECT 1 FROM public.clients c WHERE c.id = d.client_id AND c.archived_at IS NULL AND ${involvedClientSql('c', 1)})))))`;
const viewer = (u: any) => [u.id, isLeadershipRole(u.role), u.role !== 'viewer' && (isStaffRole(u.role) || !!u.isHead), u.department || '', u.demoGroup ?? null, isStaffRole(u.role)];
const LIST = `SELECT d.id, d.number, d.title, d.decision, d.rationale, d.scope, d.department, d.client_id AS "clientId", cl.name AS "clientName", d.project_id AS "projectId", p.name AS "projectName", d.meeting_id AS "meetingId", m.title AS "meetingTitle", d.audience, d.decided_on AS "decidedOn", d.effective_on AS "effectiveOn",
    d.maker_id AS "makerId", mk.name AS "makerName", d.status, d.submitted_at AS "submittedAt", d.version, d.created_by AS "createdById", cr.name AS "createdBy", d.created_at AS "createdAt", ap.name AS "approvedBy", d.approved_at AS "approvedAt", d.ended_at AS "endedAt", d.end_reason AS "endReason",
    d.supersedes_id AS "supersedesId", s.number AS "supersedesNumber", s.title AS "supersedesTitle", n.id AS "supersededById", n.number AS "supersededByNumber", (SELECT count(*) FROM public.record_evidence e WHERE e.decision_id = d.id)::int AS evidence
  FROM public.decisions d LEFT JOIN public.clients cl ON cl.id = d.client_id LEFT JOIN public.projects p ON p.id = d.project_id LEFT JOIN public.meetings m ON m.id = d.meeting_id LEFT JOIN public.users mk ON mk.id = d.maker_id LEFT JOIN public.users cr ON cr.id = d.created_by LEFT JOIN public.users ap ON ap.id = d.approved_by
    LEFT JOIN public.decisions s ON s.id = d.supersedes_id LEFT JOIN public.decisions n ON n.supersedes_id = d.id AND n.status IN ('approved', 'superseded')`;
const rights = (u: any, d: any) => { const lead = isLeadershipRole(u.role), mine = d.createdById === u.id; return { edit: d.status === 'draft' && (mine || lead), submit: d.status === 'draft' && !d.submittedAt && mine, decide: d.status === 'draft' && !!d.submittedAt && lead && (!mine || u.role === 'super_admin'), void: d.status === 'approved' ? lead : d.status === 'draft' && mine, evidence: d.status !== 'void' && (mine || lead), replace: d.status === 'approved' && mayPropose(u) }; };
const find = async (db: Db, req: any, id = req.params.id) => {
  const d = UUID.test(id) ? (await db.query(`${LIST} WHERE d.id = $7 AND ${VISIBLE}`, [...viewer(req.user), id])).rows[0] : null;
  if (!d) throw new Refusal(404, 'Decision not found');
  return d;
};
const lock = async (db: Db, req: any, version?: unknown) => {
  await find(db, req);
  const d = (await db.query('SELECT * FROM public.decisions WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
  if (version !== undefined && Number(version) !== d.version) throw new Refusal(409, d.status === 'draft' ? CHANGED : 'This was already decided');
  return d;
};
/** The titles of linked records are shown only to people who can open the decision; the meeting title only to those who can open the meeting. */
const shape = (u: any, d: any) => ({ ...d, meetingTitle: isStaffRole(u.role) || d.createdById === u.id ? d.meetingTitle : null, rights: rights(u, d) });

router.get('/', handle(async (req, res, pool) => {
  const rows = (await pool.query(`${LIST} WHERE ${VISIBLE} ORDER BY (d.status = 'draft') DESC, d.effective_on DESC, d.number DESC LIMIT 1000`, viewer(req.user))).rows;
  res.json({ today: businessDay(), canPropose: mayPropose(req.user), decisions: rows.map(d => shape(req.user, d)) });
}));
router.get('/:id', handle(async (req, res, pool) => { const d = await find(pool, req); res.json({ ...shape(req.user, d), history: await history(pool, 'decision_id', d.id), files: await evidence(pool, 'decision_id', d.id) }); }));

const read = async (db: Db, pool: Pool, req: any, old?: any) => {
  const b = req.body ?? {}, u = req.user, title = safeText(b.title, 200), text = safeText(b.decision, 4000), scope = b.scope ?? 'company', clientId = b.clientId || null, projectId = b.projectId || null, department = b.department || null;
  if (!title) throw new Refusal(400, 'Give the decision a title');
  if (!text) throw new Refusal(400, 'Write what was decided');
  if (!['company', 'department', 'client'].includes(scope)) throw new Refusal(400, 'Choose what it is about');
  if (scope === 'department' && !(await DEPARTMENTS(db)).includes(department)) throw new Refusal(400, 'Choose the department');
  if (scope === 'client' && !clientId) throw new Refusal(400, 'Choose the client');
  if (clientId && (!UUID.test(clientId) || !(await db.query('SELECT 1 FROM public.clients WHERE id = $1', [clientId])).rowCount || !(await canAccessClient(pool, u, clientId)))) throw new Refusal(403, 'You do not work with this client');
  if (!isStaffRole(u.role) && scope === 'department' && department !== u.department) throw new Refusal(403, 'You can propose decisions for your own department');
  if (projectId && (!clientId || !UUID.test(projectId) || !(await db.query('SELECT 1 FROM public.projects WHERE id = $1 AND client_id = $2', [projectId, clientId])).rowCount)) throw new Refusal(400, 'Choose a project of this client');
  if (!['leadership', 'managers', 'everyone'].includes(b.audience ?? 'managers')) throw new Refusal(400, 'Choose who can read it');
  if (!isDay(b.decidedOn) || b.decidedOn > businessDay()) throw new Refusal(400, 'Choose the day it was decided: today or earlier');
  if (!isDay(b.effectiveOn)) throw new Refusal(400, 'Choose the day it takes effect');
  if (!b.makerId) throw new Refusal(400, 'Choose who made the decision');
  if (b.makerId !== old?.maker_id) await ablePerson(db, b.makerId, u.demoGroup);
  const supersedes = b.supersedesId || null;
  if (supersedes) { // it must be a decision this person can read, and still in force
    const s = UUID.test(supersedes) && supersedes !== old?.id ? (await db.query(`SELECT d.status FROM public.decisions d WHERE d.id = $7 AND ${VISIBLE}`, [...viewer(u), supersedes])).rows[0] : null;
    if (!s) throw new Refusal(400, 'Choose the decision it replaces');
    if (s.status !== 'approved') throw new Refusal(409, 'Only a decision that is in force can be replaced');
  }
  return { title, decision: text, rationale: safeText(b.rationale, 4000), scope, department: scope === 'department' ? department : null, client_id: clientId, project_id: projectId, meeting_id: await checkMeeting(db, u, b.meetingId, isStaffRole(u.role), old?.meeting_id), audience: b.audience ?? 'managers', decided_on: b.decidedOn, effective_on: b.effectiveOn, maker_id: b.makerId, supersedes_id: supersedes } as Record<string, any>;
};
router.post('/', handle(async (req, res, pool) => {
  if (!mayPropose(req.user)) throw new Refusal(403, 'Department heads, operations and leadership propose decisions');
  const d = await tx(pool, async db => {
    const f = await read(db, pool, req), cols = Object.keys(f);
    const d = (await db.query(`INSERT INTO public.decisions (${cols.join(', ')}, demo_group, created_by, proposal_id) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}, $${cols.length + 1}, $${cols.length + 2}, $${cols.length + 3}) RETURNING *`, [...Object.values(f), req.user.demoGroup ?? null, req.user.id, req.proposalId ?? null]).catch(TWICE)).rows[0];
    await event(db, 'decision_id', d.id, 1, 'drafted', req.user.id); return d;
  });
  await audit(pool, req, 'decision_drafted', d);
  res.status(201).json(shape(req.user, await find(pool, req, d.id)));
}));
router.patch('/:id', handle(async (req, res, pool) => {
  const { d, changed } = await tx(pool, async db => {
    const d = await lock(db, req, req.body?.version ?? null);
    if (d.status !== 'draft') throw new Refusal(409, 'An approved decision is not edited. Write a new one that replaces it.');
    if (d.created_by !== req.user.id && !isLeadershipRole(req.user.role)) throw new Refusal(403, 'Only the person who drafted it or leadership can change a draft');
    const f = await read(db, pool, req, d), changed = Object.keys(f).filter(k => (f[k] ?? null) !== (d[k] ?? null)), cols = Object.keys(f);
    if (changed.length) {
      await db.query(`UPDATE public.decisions SET ${cols.map((k, i) => `${k} = $${i + 2}`).join(', ')}, version = version + 1, updated_at = now() WHERE id = $1`, [d.id, ...Object.values(f)]).catch(TWICE);
      const text = ['title', 'decision', 'rationale']; // the wording of every version stays readable
      await event(db, 'decision_id', d.id, d.version + 1, 'edited', req.user.id, null, { fields: changed, before: Object.fromEntries(changed.filter(k => text.includes(k)).map(k => [k, d[k]])) });
    }
    return { d, changed };
  });
  if (changed.length) await audit(pool, req, 'decision_edited', d, { fields: changed });
  res.json(shape(req.user, await find(pool, req)));
}));
router.post('/:id/submit', handle(async (req, res, pool) => {
  const d = await tx(pool, async db => {
    const d = await lock(db, req, req.body?.version ?? null);
    if (d.created_by !== req.user.id) throw new Refusal(403, 'The person who drafted it sends it for approval');
    if (d.status !== 'draft') throw new Refusal(409, 'This was already decided');
    if (d.submitted_at) throw new Refusal(409, 'This is already waiting for approval');
    await db.query('UPDATE public.decisions SET submitted_at = now(), updated_at = now() WHERE id = $1', [d.id]);
    await event(db, 'decision_id', d.id, d.version, 'submitted', req.user.id); return d;
  });
  await audit(pool, req, 'decision_submitted', d, { version: d.version });
  const cx = await Cx.open(pool);
  await notify(pool, { to: cx.ceo(req.user.id, [req.user.id]), actorId: req.user.id, type: 'status_change', message: `${own(req).name} asks for your approval of a decision: ${d.title}` });
  res.json(shape(req.user, await find(pool, req)));
}));
router.post('/:id/decision', handle(async (req, res, pool) => {
  const action = req.body?.action, note = safeText(req.body?.note, 1000);
  if (!['approve', 'reject', 'corrections'].includes(action)) throw new Refusal(400, 'Choose approve, reject or corrections');
  if (action !== 'approve' && !note) throw new Refusal(400, 'Write the reason');
  const { d, old } = await tx(pool, async db => {
    const d = await lock(db, req, req.body?.expectedVersion ?? null);
    if (!isLeadershipRole(req.user.role)) throw new Refusal(403, 'Only the CEO or an administrator approves decisions');
    if (d.created_by === req.user.id && req.user.role !== 'super_admin') throw new Refusal(403, 'Somebody else has to approve a decision you drafted');
    if (d.status !== 'draft') throw new Refusal(409, 'This was already decided');
    if (!d.submitted_at) throw new Refusal(409, 'This draft has not been sent for approval');
    let old: any = null;
    if (action === 'corrections') await db.query('UPDATE public.decisions SET submitted_at = NULL, updated_at = now() WHERE id = $1', [d.id]);
    else if (action === 'reject') await db.query(`UPDATE public.decisions SET status = 'void', submitted_at = NULL, ended_at = now(), end_reason = $2, updated_at = now() WHERE id = $1`, [d.id, `Rejected: ${note}`]);
    else {
      if (d.supersedes_id) {
        old = (await db.query('SELECT * FROM public.decisions WHERE id = $1 FOR UPDATE', [d.supersedes_id])).rows[0];
        if (old?.status !== 'approved') throw new Refusal(409, `D-${old?.number ?? '?'} is no longer in force, so it cannot be replaced. Send this back for corrections.`);
        await db.query(`UPDATE public.decisions SET status = 'superseded', ended_at = now(), end_reason = $2, updated_at = now() WHERE id = $1`, [old.id, `Replaced by D-${d.number}`]);
        await event(db, 'decision_id', old.id, old.version, 'superseded', req.user.id, `Replaced by D-${d.number}`);
      }
      await db.query(`UPDATE public.decisions SET status = 'approved', approved_by = $2, approved_at = now(), updated_at = now() WHERE id = $1`, [d.id, req.user.id]);
    }
    await event(db, 'decision_id', d.id, d.version, { approve: 'approved', reject: 'rejected', corrections: 'returned' }[action as 'approve'], req.user.id, note);
    return { d, old };
  });
  await audit(pool, req, `decision_${{ approve: 'approved', reject: 'rejected', corrections: 'returned' }[action as 'approve']}`, d, { version: d.version, note, ...(old ? { replaces: `D-${old.number}` } : {}) });
  await notify(pool, { to: [d.created_by], actorId: req.user.id, type: 'status_change', message: `Decision "${d.title}" was ${{ approve: 'approved', reject: 'rejected', corrections: 'sent back' }[action as 'approve']}${note ? `: ${note}` : ''}` });
  res.json({ ok: true });
}));
router.post('/:id/void', handle(async (req, res, pool) => {
  const note = safeText(req.body?.note, 1000); if (!note) throw new Refusal(400, 'Write why it no longer applies');
  const d = await tx(pool, async db => {
    const d = await lock(db, req, req.body?.version ?? null), lead = isLeadershipRole(req.user.role);
    if (!['approved', 'draft'].includes(d.status)) throw new Refusal(409, 'This decision is already closed');
    if (d.status === 'approved' ? !lead : d.created_by !== req.user.id) throw new Refusal(403, d.status === 'approved' ? 'Only the CEO or an administrator can void a decision' : 'Only the person who drafted it can drop a draft');
    await db.query(`UPDATE public.decisions SET status = 'void', submitted_at = NULL, ended_at = now(), end_reason = $2, updated_at = now() WHERE id = $1`, [d.id, note]);
    await event(db, 'decision_id', d.id, d.version, 'voided', req.user.id, note); return d;
  });
  await audit(pool, req, 'decision_voided', d, { note, was: d.status });
  res.json(shape(req.user, await find(pool, req)));
}));
router.post('/:id/evidence', uploadOne('file'), handle(async (req, res, pool) => {
  const e = readEvidence(req);
  const d = await tx(pool, async db => {
    const d = await lock(db, req);
    if (d.created_by !== req.user.id && !isLeadershipRole(req.user.role)) throw new Refusal(403, 'Only the person who drafted it or leadership can add documents');
    if (d.status === 'void') throw new Refusal(409, 'This decision is void');
    await addEvidence(db, 'decision_id', d.id, e, req.user.id);
    if (d.status === 'draft') { await db.query('UPDATE public.decisions SET version = version + 1, updated_at = now() WHERE id = $1', [d.id]); d.version++; } // a reviewer must see the new document
    await event(db, 'decision_id', d.id, d.version, 'document_added', req.user.id, e.label); return d;
  });
  await audit(pool, req, 'decision_document_added', d, { label: e.label });
  res.status(201).json({ ok: true, version: d.version });
}));
router.get('/:id/evidence/:evidenceId', handle(async (req, res, pool) => { const d = await find(pool, req); await sendEvidence(pool, res, 'decision_id', d.id, req.params.evidenceId); }));
export default router;
