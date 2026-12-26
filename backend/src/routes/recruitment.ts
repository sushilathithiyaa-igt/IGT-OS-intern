import { Router } from 'express';
import { requireAccess, requireAuth } from '../middleware/auth';
import { canManageHr } from '../lib/access';
import { logAudit } from '../lib/auditLog';
import { clip, handle, own, Refusal } from '../lib/hrPeople';

// Job openings and candidates. Candidates' contact details are confidential: leadership and the HR department only.
const router = Router();
router.use(requireAuth, requireAccess(canManageHr));
const DEPARTMENTS = ['bd', 'operations', 'design', 'development', 'video', 'performance_marketing', 'sales', 'social_media', 'finance', 'hr'];
const OPENING = ['open', 'on_hold', 'filled', 'closed'], STAGES = ['applied', 'screening', 'interview', 'offer', 'hired', 'rejected', 'withdrawn'], ENDED = ['hired', 'rejected', 'withdrawn'];

router.get('/', handle(async (req, res, pool) => {
  const mine = 'EXISTS (SELECT 1 FROM public.users o WHERE o.id = j.created_by AND o.demo_group IS NOT DISTINCT FROM $1::text)', args = [req.user.demoGroup ?? null]; // demo records and real ones never mix
  const [jobs, people] = await Promise.all([
    pool.query(`SELECT j.id, j.title, j.department::text AS department, j.positions, j.status, j.description, j.created_at AS "createdAt" FROM public.job_openings j WHERE ${mine} ORDER BY (j.status = 'open') DESC, j.created_at DESC`, args),
    pool.query(`SELECT c.id, c.opening_id AS "openingId", c.name, c.email, c.phone, c.source, c.stage, c.interview_at AS "interviewAt", c.created_at AS "createdAt",
      (SELECT COALESCE(json_agg(json_build_object('stage', e.stage, 'note', e.note, 'at', e.created_at, 'by', u.name) ORDER BY e.created_at DESC), '[]'::json) FROM public.candidate_events e LEFT JOIN public.users u ON u.id = e.actor_id WHERE e.candidate_id = c.id) AS events FROM public.candidates c JOIN public.job_openings j ON j.id = c.opening_id WHERE ${mine} ORDER BY c.created_at DESC LIMIT 2000`, args)]);
  res.json({ openings: jobs.rows, candidates: people.rows });
}));
router.post('/openings', handle(async (req, res, pool) => {
  const b = req.body ?? {}, title = clip(b.title, 120), positions = Number(b.positions ?? 1);
  if (!title) throw new Refusal(400, 'Enter the job title');
  if (!DEPARTMENTS.includes(b.department)) throw new Refusal(400, 'Choose a department');
  if (!Number.isInteger(positions) || positions < 1 || positions > 100) throw new Refusal(400, 'Enter 1 to 100 positions');
  const id = (await pool.query('INSERT INTO public.job_openings (title, department, positions, description, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING id', [title, b.department, positions, clip(b.description, 4000), req.user.id])).rows[0].id;
  await logAudit(pool, { actorId: req.user.id, actorName: own(req).name, action: 'opening_created', entity: 'Recruitment', entityRef: title, entityId: id });
  res.status(201).json({ id });
}));
router.patch('/openings/:id', handle(async (req, res, pool) => {
  if (!OPENING.includes(req.body?.status)) throw new Refusal(400, 'Unknown status');
  const r = await pool.query('UPDATE public.job_openings SET status = $2 WHERE id = $1 RETURNING title', [req.params.id, req.body.status]);
  if (!r.rowCount) throw new Refusal(404, 'Opening not found');
  await logAudit(pool, { actorId: req.user.id, actorName: own(req).name, action: `opening_${req.body.status}`, entity: 'Recruitment', entityRef: r.rows[0].title, entityId: req.params.id });
  res.json({ ok: true });
}));
router.post('/candidates', handle(async (req, res, pool) => {
  const b = req.body ?? {}, name = clip(b.name, 120), email = clip(b.email, 200);
  if (!name) throw new Refusal(400, 'Enter the name');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Refusal(400, 'The email address is not valid');
  const job = (await pool.query('SELECT title, status FROM public.job_openings WHERE id = $1', [b.openingId ?? null])).rows[0];
  if (!job) throw new Refusal(400, 'Choose an opening');
  if (job.status !== 'open') throw new Refusal(409, 'This opening does not take candidates now');
  const id = (await pool.query(`WITH c AS (INSERT INTO public.candidates (opening_id, name, email, phone, source, created_by) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id), e AS (INSERT INTO public.candidate_events (candidate_id, stage, actor_id) SELECT id, 'applied', $6 FROM c) SELECT id FROM c`, [b.openingId, name, email, clip(b.phone, 40), clip(b.source, 120), req.user.id])).rows[0].id;
  await logAudit(pool, { actorId: req.user.id, actorName: own(req).name, action: 'candidate_added', entity: 'Recruitment', entityRef: job.title, entityId: id });
  res.status(201).json({ id });
}));
router.post('/candidates/:id/stage', handle(async (req, res, pool) => {
  const { stage, interviewAt } = req.body ?? {}, note = clip(req.body?.note, 1000), at = interviewAt ? new Date(interviewAt) : null;
  if (!STAGES.includes(stage)) throw new Refusal(400, 'Unknown stage');
  if (at && Number.isNaN(at.getTime())) throw new Refusal(400, 'Enter a valid interview time');
  if (stage === 'interview' && !at) throw new Refusal(400, 'Enter the interview time');
  if (stage === 'rejected' && !note) throw new Refusal(400, 'Write the reason');
  const c = (await pool.query('SELECT c.stage, j.title FROM public.candidates c JOIN public.job_openings j ON j.id = c.opening_id WHERE c.id = $1', [req.params.id])).rows[0];
  if (!c) throw new Refusal(404, 'Candidate not found');
  if (ENDED.includes(c.stage)) throw new Refusal(409, 'This candidate already has an outcome');
  await pool.query('WITH u AS (UPDATE public.candidates SET stage = $2, interview_at = COALESCE($3, interview_at) WHERE id = $1) INSERT INTO public.candidate_events (candidate_id, stage, note, actor_id) VALUES ($1, $2, $4, $5)', [req.params.id, stage, at, note, req.user.id]);
  await logAudit(pool, { actorId: req.user.id, actorName: own(req).name, action: `candidate_${stage}`, entity: 'Recruitment', entityRef: c.title, entityId: req.params.id });
  res.json({ ok: true });
}));
export default router;
