import { Router } from 'express';
import type { Pool } from 'pg';
import { requireAuth } from '../middleware/auth';
import { isLeadershipRole, isStaffRole } from '../lib/access';
import { approversOf, Cx } from '../lib/approvals';
import { logAudit } from '../lib/auditLog';
import { businessDay, isDay } from '../lib/businessDate';
import { canAccessClient } from '../lib/clientAccess';
import { handle, own, Refusal, tx, VIEW_ONLY } from '../lib/hrPeople';
import type { Db } from '../lib/hrPolicy';
import { CATEGORIES, DRAFT_SQL, mayPublish, READ_SQL, reader, searchPublished, snippet } from '../lib/knowledge';
import { notify } from '../lib/notify';
import { ablePerson } from '../lib/ownership';
import { addEvidence, CHANGED, event, evidence, history, readEvidence, sendEvidence, taken, UUID } from '../lib/registers';
import { safeText } from '../lib/secretText';
import { uploadOne } from './hr';

// Knowledge base: draft, review, published, replaced. A published version is never edited; a change is a new version. Search and lists go through READ_SQL, so a title is never shown to somebody who may not open it.
const router = Router();
router.use(requireAuth, VIEW_ONLY);
const audit = (pool: Pool, req: any, action: string, d: any, meta: object = {}) => logAudit(pool, { actorId: req.user.id, actorName: own(req).name, action, entity: 'Document', entityRef: d.title, entityId: d.id, meta });
const TWICE = taken('A document with this title already exists');
const OPEN = taken('Somebody else is already preparing a new version');
const LIST = `SELECT d.id, d.number, d.title, d.category, d.department, d.client_id AS "clientId", c.name AS "clientName", d.audience, d.owner_id AS "ownerId", o.name AS "ownerName", d.review_on AS "reviewOn", d.archived_at AS "archivedAt", d.archive_reason AS "archiveReason", d.created_by AS "createdById",
    p.version AS "publishedVersion", p.effective_on AS "effectiveOn", p.published_at AS "publishedAt", pb.name AS "publishedBy", ${READ_SQL} AS "canRead",
    CASE WHEN ${DRAFT_SQL} THEN w.id END AS "openId", CASE WHEN ${DRAFT_SQL} THEN w.status END AS "openStatus", CASE WHEN ${DRAFT_SQL} THEN w.version END AS "openVersion", CASE WHEN ${DRAFT_SQL} THEN w.created_by END AS "writerId", CASE WHEN ${DRAFT_SQL} THEN wb.name END AS "writer"
  FROM public.knowledge_documents d LEFT JOIN public.clients c ON c.id = d.client_id LEFT JOIN public.users o ON o.id = d.owner_id LEFT JOIN public.knowledge_versions p ON p.document_id = d.id AND p.status = 'published' LEFT JOIN public.users pb ON pb.id = p.decided_by
    LEFT JOIN public.knowledge_versions w ON w.document_id = d.id AND w.status IN ('draft', 'review') LEFT JOIN public.users wb ON wb.id = w.created_by`;
/** Published and readable, or in preparation and this person takes part in it. */
const SHOWN = `(d.archived_at IS NULL OR $6::boolean OR d.created_by = $1 OR d.owner_id = $1) AND ((p.id IS NOT NULL AND ${READ_SQL}) OR ${DRAFT_SQL})`;
const rights = (u: any, d: any) => {
  const lead = isLeadershipRole(u.role), writer = d.writerId === u.id, publish = mayPublish(u, d), keeps = d.ownerId === u.id || publish, live = !d.archivedAt;
  return { edit: live && d.openStatus === 'draft' && (writer || publish), submit: live && d.openStatus === 'draft' && writer, decide: live && d.openStatus === 'review' && publish && (!writer || u.role === 'super_admin'), drop: live && !!d.openStatus && (writer || publish),
    revise: live && !!d.publishedVersion && !d.openStatus, details: live && keeps, reviewed: live && !!d.publishedVersion && keeps, archive: live && (publish || (!d.publishedVersion && d.createdById === u.id)), restore: !live && lead, evidence: live && (writer || keeps) };
};
const shape = (u: any, d: any) => ({ ...d, reviewLate: !!d.publishedVersion && !d.archivedAt && !!d.reviewOn && d.reviewOn < businessDay(), rights: rights(u, d) });
const find = async (db: Db, req: any, id = req.params.id) => {
  const d = UUID.test(id) ? (await db.query(`${LIST} WHERE d.id = $8 AND ${SHOWN}`, [...reader(req.user), id])).rows[0] : null;
  if (!d) throw new Refusal(404, 'Document not found');
  return d;
};
const lock = async (db: Db, req: any) => { await db.query('SELECT 1 FROM public.knowledge_documents WHERE id = $1 FOR UPDATE', [UUID.test(req.params.id) ? req.params.id : null]); const d = await find(db, req); return { ...d, rights: rights(req.user, d) }; };
const need = (yes: boolean, why = 'You cannot do this with this document') => { if (!yes) throw new Refusal(403, why); };
/** The version in preparation, as the person last saw it. */
const openVersion = async (db: Db, d: any, rev: unknown) => { const v = d.openId ? (await db.query('SELECT * FROM public.knowledge_versions WHERE id = $1 FOR UPDATE', [d.openId])).rows[0] : null; if (!v || Number(rev) !== v.rev) throw new Refusal(409, v ? CHANGED : 'This version was already decided'); return v; };

router.get('/', handle(async (req, res, pool) => {
  const text = String(req.query.q ?? '').slice(0, 200).trim(), rows = (await pool.query(`${LIST} WHERE ${SHOWN} ORDER BY d.title LIMIT 1000`, reader(req.user))).rows;
  const hits = text ? new Map((await searchPublished(pool, req.user, text)).map(h => [h.id, snippet(h.body, text)])) : null, words = text.toLowerCase().split(/\s+/);
  res.json({ today: businessDay(), documents: rows.filter(d => !hits || hits.has(d.id) || words.every(w => d.title.toLowerCase().includes(w))).map(d => ({ ...shape(req.user, d), snippet: hits?.get(d.id) ?? null })) });
}));
router.get('/:id', handle(async (req, res, pool) => {
  const d = await find(pool, req), drafts = !!d.openId || (await pool.query(`SELECT 1 FROM public.knowledge_documents d WHERE d.id = $8 AND ${DRAFT_SQL}`, [...reader(req.user), d.id])).rowCount! > 0;
  // everybody sees the published text; earlier and unpublished versions and the history are for those who maintain the document
  const versions = (await pool.query(`SELECT v.id, v.version, v.rev, v.status, v.body, v.change_note AS "changeNote", v.source_url AS "sourceUrl", v.effective_on AS "effectiveOn", v.published_at AS "publishedAt", v.submitted_at AS "submittedAt", a.name AS "by", x.name AS "decidedBy"
    FROM public.knowledge_versions v LEFT JOIN public.users a ON a.id = v.created_by LEFT JOIN public.users x ON x.id = v.decided_by WHERE v.document_id = $1 AND ((v.status = 'published' AND $2) OR $3) ORDER BY v.version DESC`, [d.id, d.canRead, drafts])).rows;
  res.json({ ...shape(req.user, d), versions, files: await evidence(pool, 'document_id', d.id), history: drafts ? await history(pool, 'document_id', d.id) : [] });
}));

const details = async (db: Db, pool: Pool, req: any, old?: any) => {
  const b = req.body ?? {}, u = req.user, staff = isStaffRole(u.role), title = safeText(b.title, 200), category = b.category, department = b.department || null, clientId = category === 'client' ? b.clientId || null : null;
  if (!title) throw new Refusal(400, 'Give the document a title');
  if (!CATEGORIES.includes(category)) throw new Refusal(400, 'Choose what kind of document it is');
  if (category === 'client' && !clientId) throw new Refusal(400, 'Choose the client');
  if (clientId && (!UUID.test(clientId) || !(await db.query('SELECT 1 FROM public.clients WHERE id = $1', [clientId])).rowCount || !(await canAccessClient(pool, u, clientId)))) throw new Refusal(403, 'You do not work with this client');
  if (department && !(await db.query('SELECT 1 FROM unnest(enum_range(NULL::public.user_department)) x WHERE x::text = $1', [department])).rowCount) throw new Refusal(400, 'Choose the department');
  if (department && !staff && department !== u.department && department !== old?.department) throw new Refusal(403, 'You can write for your own department or for everybody');
  if (!['leadership', 'managers', 'everyone'].includes(b.audience ?? 'everyone')) throw new Refusal(400, 'Choose who can read it');
  if (b.reviewOn && (!isDay(b.reviewOn) || (b.reviewOn < businessDay() && b.reviewOn !== old?.reviewOn))) throw new Refusal(400, 'Choose a review day that is still to come');
  if (b.ownerId && b.ownerId !== old?.ownerId) await ablePerson(db, b.ownerId, u.demoGroup);
  return { title, category, department, client_id: clientId, audience: b.audience ?? 'everyone', owner_id: b.ownerId || null, review_on: b.reviewOn || null } as Record<string, any>;
};
const text = (b: any) => {
  const body = safeText(b?.body, 60000), url = safeText(b?.sourceUrl, 1000);
  if (!body) throw new Refusal(400, 'Write the text');
  if (url && !/^https?:\/\/\S+$/i.test(url)) throw new Refusal(400, 'The link has to start with http:// or https://');
  if (b?.effectiveOn && !isDay(b.effectiveOn)) throw new Refusal(400, 'Choose the day it applies from');
  return [body, safeText(b?.changeNote, 500), url, b?.effectiveOn || null];
};
/** Nobody may take a published document away from its readers, or show it to more people, without the right to publish it. */
const saveDetails = async (db: Db, req: any, d: any, f: Record<string, any>) => {
  const was: Record<string, any> = { title: d.title, category: d.category, department: d.department, client_id: d.clientId, audience: d.audience, owner_id: d.ownerId, review_on: d.reviewOn }, changed = Object.keys(f).filter(k => (f[k] ?? null) !== (was[k] ?? null));
  if (!changed.length) return changed;
  if (d.publishedVersion && !(mayPublish(req.user, d) && mayPublish(req.user, f as any))) throw new Refusal(403, 'Only somebody who can publish this document changes who reads it, its owner or its review day');
  await db.query(`UPDATE public.knowledge_documents SET ${Object.keys(f).map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`, [d.id, ...Object.values(f)]).catch(TWICE);
  return changed;
};

router.post('/', handle(async (req, res, pool) => {
  const id = await tx(pool, async db => {
    const f = await details(db, pool, req), t = text(req.body), cols = Object.keys(f);
    const d = (await db.query(`INSERT INTO public.knowledge_documents (${cols.join(', ')}, demo_group, created_by) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}, $${cols.length + 1}, $${cols.length + 2}) RETURNING id`, [...Object.values(f), req.user.demoGroup ?? null, req.user.id]).catch(TWICE)).rows[0];
    await db.query('INSERT INTO public.knowledge_versions (document_id, version, body, change_note, source_url, effective_on, created_by) VALUES ($1, 1, $2, $3, $4, $5, $6)', [d.id, ...t, req.user.id]);
    await event(db, 'document_id', d.id, 1, 'drafted', req.user.id); return d.id as string;
  });
  const d = await find(pool, req, id); await audit(pool, req, 'document_drafted', d); res.status(201).json(shape(req.user, d));
}));
// a new version of a published document: starts as a draft while the published text stays valid
router.post('/:id/versions', handle(async (req, res, pool) => {
  const d = await tx(pool, async db => {
    const d = await lock(db, req), t = text(req.body); if (d.openStatus) throw new Refusal(409, 'Somebody else is already preparing a new version'); need(d.rights.revise);
    if (!t[1]) throw new Refusal(400, 'Say what changes in this version');
    const v = (await db.query('SELECT max(version) + 1 AS n FROM public.knowledge_versions WHERE document_id = $1', [d.id])).rows[0].n;
    await db.query('INSERT INTO public.knowledge_versions (document_id, version, body, change_note, source_url, effective_on, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7)', [d.id, v, ...t, req.user.id]).catch(OPEN);
    await event(db, 'document_id', d.id, v, 'drafted', req.user.id, t[1]); return d;
  });
  await audit(pool, req, 'document_drafted', d); res.status(201).json(shape(req.user, await find(pool, req)));
}));
router.patch('/:id/draft', handle(async (req, res, pool) => {
  const d = await tx(pool, async db => {
    const d = await lock(db, req); if (d.openStatus === 'review') throw new Refusal(409, 'It is being reviewed. Take it back before you change it.');
    const v = await openVersion(db, d, req.body?.rev); need(d.rights.edit); const t = text(req.body);
    const changed = d.publishedVersion ? [] : await saveDetails(db, req, d, await details(db, pool, req, d));
    await db.query('UPDATE public.knowledge_versions SET body = $2, change_note = $3, source_url = $4, effective_on = $5, rev = rev + 1 WHERE id = $1', [v.id, ...t]);
    await event(db, 'document_id', d.id, v.version, 'edited', req.user.id, null, changed.length ? { fields: changed } : null); return d;
  });
  await audit(pool, req, 'document_draft_changed', d); res.json(shape(req.user, await find(pool, req)));
}));
router.post('/:id/submit', handle(async (req, res, pool) => {
  const d = await tx(pool, async db => {
    const d = await lock(db, req); if (d.openStatus === 'review') throw new Refusal(409, 'This is already waiting for review');
    const v = await openVersion(db, d, req.body?.rev); need(d.rights.submit, 'The person who wrote the draft sends it for review');
    if (!d.ownerId || !d.reviewOn) throw new Refusal(400, 'Name an owner and the next review day first. Somebody has to keep this document correct.');
    await db.query(`UPDATE public.knowledge_versions SET status = 'review', submitted_at = now(), rev = rev + 1 WHERE id = $1`, [v.id]);
    await event(db, 'document_id', d.id, v.version, 'submitted', req.user.id); return d;
  });
  await audit(pool, req, 'document_submitted', d, { version: d.openVersion });
  await notify(pool, { to: approversOf(await Cx.open(pool), d, req.user.id), actorId: req.user.id, type: 'status_change', message: `${own(req).name} asks you to review a document: ${d.title}` });
  res.json(shape(req.user, await find(pool, req)));
}));
router.post('/:id/decision', handle(async (req, res, pool) => {
  const action = req.body?.action, note = safeText(req.body?.note, 1000);
  if (!['approve', 'reject', 'corrections'].includes(action)) throw new Refusal(400, 'Choose approve, reject or corrections');
  if (action !== 'approve' && !note) throw new Refusal(400, 'Write the reason');
  const { d, v } = await tx(pool, async db => {
    const d = await lock(db, req), v = await openVersion(db, d, req.body?.expectedVersion);
    if (v.status !== 'review') throw new Refusal(409, 'This draft has not been sent for review');
    need(mayPublish(req.user, d), d.category === 'policy' ? 'Only the CEO or an administrator publishes a company policy' : 'Operations, leadership or the head of the department publishes this');
    need(v.created_by !== req.user.id || req.user.role === 'super_admin', 'Somebody else has to publish a document you wrote');
    if (action === 'corrections') await db.query(`UPDATE public.knowledge_versions SET status = 'draft', submitted_at = NULL, rev = rev + 1 WHERE id = $1`, [v.id]);
    else if (action === 'reject') await db.query(`UPDATE public.knowledge_versions SET status = 'dropped', decided_by = $2, rev = rev + 1 WHERE id = $1`, [v.id, req.user.id]);
    else {
      if (!d.ownerId || !d.reviewOn) throw new Refusal(409, 'It has no owner or no review day any more. Send it back.');
      await db.query(`UPDATE public.knowledge_versions SET status = 'superseded' WHERE document_id = $1 AND status = 'published'`, [d.id]);
      await db.query(`UPDATE public.knowledge_versions SET status = 'published', decided_by = $2, published_at = now(), effective_on = COALESCE(effective_on, $3::date), rev = rev + 1 WHERE id = $1`, [v.id, req.user.id, businessDay()]);
      await db.query('UPDATE public.knowledge_documents SET updated_at = now() WHERE id = $1', [d.id]);
    }
    await event(db, 'document_id', d.id, v.version, { approve: 'published', reject: 'rejected', corrections: 'returned' }[action as 'approve'], req.user.id, note); return { d, v };
  });
  const word = { approve: 'published', reject: 'rejected', corrections: 'returned' }[action as 'approve'];
  await audit(pool, req, `document_${word}`, d, { version: v.version, note });
  await notify(pool, { to: [v.created_by], actorId: req.user.id, type: 'status_change', message: `Document "${d.title}" was ${{ approve: 'published', reject: 'rejected', corrections: 'sent back' }[action as 'approve']}${note ? `: ${note}` : ''}` });
  res.json({ ok: true });
}));
router.post('/:id/drop', handle(async (req, res, pool) => { // back to draft while it waits, or give the draft up
  const back = req.body?.back === true, d = await tx(pool, async db => {
    const d = await lock(db, req), v = await openVersion(db, d, req.body?.rev); need(back ? v.created_by === req.user.id && v.status === 'review' : d.rights.drop);
    await db.query(back ? `UPDATE public.knowledge_versions SET status = 'draft', submitted_at = NULL, rev = rev + 1 WHERE id = $1` : `UPDATE public.knowledge_versions SET status = 'dropped', rev = rev + 1 WHERE id = $1`, [v.id]);
    await event(db, 'document_id', d.id, v.version, back ? 'taken_back' : 'dropped', req.user.id);
    if (!back && !d.publishedVersion) await db.query(`UPDATE public.knowledge_documents SET archived_at = now(), archived_by = $2, archive_reason = 'The first draft was dropped' WHERE id = $1`, [d.id, req.user.id]); // nothing is left to read
    return d;
  });
  await audit(pool, req, back ? 'document_taken_back' : 'document_draft_dropped', d); res.json({ ok: true });
}));
router.patch('/:id', handle(async (req, res, pool) => {
  const { d, changed } = await tx(pool, async db => { const d = await lock(db, req); need(d.rights.details); if (d.openStatus === 'review') throw new Refusal(409, 'A new version is being reviewed. Wait for the decision.');
    const f = await details(db, pool, req, d); if (d.publishedVersion && (!f.owner_id || !f.review_on)) throw new Refusal(400, 'A published document needs an owner and a review day');
    const changed = await saveDetails(db, req, d, f);
    if (changed.length) await event(db, 'document_id', d.id, d.publishedVersion ?? d.openVersion ?? 1, 'edited', req.user.id, null, { fields: changed }); return { d, changed }; });
  if (changed.length) await audit(pool, req, 'document_details_changed', d, { fields: changed }); res.json(shape(req.user, await find(pool, req)));
}));
// the owner read it again and it is still right: only the next review day moves
router.post('/:id/reviewed', handle(async (req, res, pool) => {
  const next = req.body?.reviewOn; if (!isDay(next) || next <= businessDay()) throw new Refusal(400, 'Choose the next review day');
  const d = await tx(pool, async db => { const d = await lock(db, req); need(d.rights.reviewed, 'The owner or somebody who can publish it confirms this');
    await db.query('UPDATE public.knowledge_documents SET review_on = $2, updated_at = now() WHERE id = $1', [d.id, next]); await event(db, 'document_id', d.id, d.publishedVersion, 'reviewed', req.user.id, safeText(req.body?.note, 500), { review_on: { from: d.reviewOn, to: next } }); return d; });
  await audit(pool, req, 'document_reviewed', d, { next }); res.json(shape(req.user, await find(pool, req)));
}));
router.post('/:id/archive', handle(async (req, res, pool) => {
  const restore = req.body?.restore === true, note = safeText(req.body?.note, 500); if (!restore && !note) throw new Refusal(400, 'Write why it is archived');
  const d = await tx(pool, async db => { const d = await lock(db, req); need(restore ? d.rights.restore : d.rights.archive); if (!restore && d.openStatus === 'review') throw new Refusal(409, 'A version is being reviewed. Decide about it first.');
    await db.query('UPDATE public.knowledge_documents SET archived_at = CASE WHEN $2 THEN NULL ELSE now() END, archived_by = $3, archive_reason = $4, updated_at = now() WHERE id = $1', [d.id, restore, restore ? null : req.user.id, restore ? null : note]).catch(TWICE);
    await event(db, 'document_id', d.id, d.publishedVersion ?? d.openVersion ?? 1, restore ? 'restored' : 'archived', req.user.id, note); return d; });
  await audit(pool, req, restore ? 'document_restored' : 'document_archived', d, { note }); res.json({ ok: true });
}));
router.post('/:id/evidence', uploadOne('file'), handle(async (req, res, pool) => {
  const e = readEvidence(req), d = await tx(pool, async db => { const d = await lock(db, req); need(d.rights.evidence);
    await addEvidence(db, 'document_id', d.id, e, req.user.id); if (d.openId) await db.query('UPDATE public.knowledge_versions SET rev = rev + 1 WHERE id = $1', [d.openId]); // a reviewer must see the new file
    await event(db, 'document_id', d.id, d.openVersion ?? d.publishedVersion ?? 1, 'document_added', req.user.id, e.label); return d; });
  await audit(pool, req, 'document_file_added', d, { label: e.label }); res.status(201).json({ ok: true });
}));
router.get('/:id/evidence/:evidenceId', handle(async (req, res, pool) => { const d = await find(pool, req); await sendEvidence(pool, res, 'document_id', d.id, req.params.evidenceId); }));
export default router;
