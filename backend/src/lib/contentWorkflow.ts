// The one place that moves a content item through its workflow, and keeps the production task of each step in the same state.
// Called by the content API (someone acts on the item) and by the task API (someone acts on the task in My Day). Both run inside the
// caller's transaction with the content row locked first, so the two records can never disagree.
import type { Pool, PoolClient } from 'pg';
import { logAudit } from './auditLog';
import { isStaffRole } from './access';
import { notify } from './notify';

export const PLATFORMS = ['instagram', 'facebook', 'linkedin', 'youtube', 'x', 'google_business', 'whatsapp', 'other'];
export const CONTENT_TYPES = ['reel', 'poster', 'carousel', 'video', 'story', 'short', 'gbp_post', 'facebook_post', 'linkedin_post', 'blog', 'ad_creative', 'other'];
export const VIDEO_TYPES = ['reel', 'short', 'video'];
export const STAGES = ['planned', 'in_production', 'awaiting_approval', 'changes_requested', 'rejected', 'approved', 'scheduled', 'published', 'cancelled'];
export const STEPS = ['idea', 'brief', 'script', 'design', 'editing', 'internal_review', 'client_approval'];
const FLOW: Record<string, string[]> = {
  planned: ['in_production', 'cancelled'], in_production: ['awaiting_approval', 'cancelled'], awaiting_approval: ['approved', 'changes_requested', 'rejected', 'cancelled'],
  changes_requested: ['in_production', 'cancelled'], rejected: ['in_production', 'cancelled'], approved: ['scheduled', 'published', 'cancelled'], scheduled: ['published', 'approved', 'cancelled'],
  published: [], cancelled: ['planned'],
};

export const isVideo = (type: string) => VIDEO_TYPES.includes(type);
/** The production steps of a format, in order. The last one is where "Makes it" (creator_id) works. */
export const productionSteps = (type: string) => (isVideo(type) ? ['script', 'design', 'editing'] : ['script', 'design']);
export const mainStep = (type: string) => (isVideo(type) ? 'editing' : 'design');
export const ownerColumn = (type: string, step: string) => (step === 'script' ? 'writer_id' : step === mainStep(type) ? 'creator_id' : 'shooter_id');
export const stepLabel = (type: string, step: string) => (step === 'script' ? (isVideo(type) ? 'Script' : 'Copy') : step === 'design' ? (isVideo(type) ? 'Shoot' : 'Design') : 'Edit');
const CATEGORY: Record<string, string> = { script: 'social_media', design: 'design_creative', editing: 'video_editing' };

export interface User { id: string; role: string; name?: string; email?: string }
export class FlowError extends Error { constructor(public status: number, message: string, public extra: Record<string, unknown> = {}) { super(message); } }

/** Things that must happen once the transaction has committed: audit lines and notifications. */
export class After {
  private jobs: ((pool: Pool) => Promise<unknown>)[] = [];
  add(job: (pool: Pool) => Promise<unknown>) { this.jobs.push(job); }
  async run(pool: Pool) { for (const j of this.jobs) await j(pool); }
}

export const lockContent = async (db: PoolClient, id: string) =>
  (await db.query('SELECT i.*, c.name AS client_name FROM public.content_items i JOIN public.clients c ON c.id = i.client_id WHERE i.id = $1 FOR UPDATE OF i', [id])).rows[0];
const event = (db: PoolClient, id: string, kind: string, actor: User, o: { from?: string; to?: string; note?: string | null; changes?: unknown } = {}) =>
  db.query('INSERT INTO public.content_events (content_id, kind, from_stage, to_stage, note, actor_id, changes, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, clock_timestamp())',
    [id, kind, o.from ?? null, o.to ?? null, o.note ?? null, actor.id, o.changes ? JSON.stringify(o.changes) : null]);
const patch = async (db: PoolClient, c: any, set: Record<string, unknown>) => {
  const keys = Object.keys(set), staged = 'stage' in set || 'step' in set;
  await db.query(`UPDATE public.content_items SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}${staged ? ', stage_since = now()' : ''}, updated_at = now() WHERE id = $1`, [c.id, ...keys.map(k => set[k])]);
  Object.assign(c, set);
};
export const stepOf = (c: any): string => c.step || (c.stage === 'planned' ? (c.brief ? 'brief' : 'idea') : c.stage === 'awaiting_approval' ? 'internal_review' : mainStep(c.content_type));

// ───────────── tasks ─────────────
const TASK_NOTE: Record<string, string> = { in_review: 'Sent for review', rework: 'Corrections requested', blocked: 'Blocked', cancelled: 'Cancelled' };
export const stepTask = async (db: PoolClient, contentId: string, step: string) =>
  (await db.query('SELECT * FROM public.tasks WHERE content_id = $1 AND content_step = $2 FOR UPDATE', [contentId, step])).rows[0];

async function setTask(db: PoolClient, after: After, c: any, task: any, status: string, actor: User, note?: string | null) {
  if (!task || task.status === status) return;
  await db.query(`UPDATE public.tasks SET status = $2::task_status, completed_at = CASE WHEN $2 = 'done' THEN now() ELSE NULL END, updated_at = now() WHERE id = $1`, [task.id, status]);
  if (note && TASK_NOTE[status]) await db.query('INSERT INTO public.task_comments (task_id, user_id, content) VALUES ($1, $2, $3)', [task.id, actor.id, `${TASK_NOTE[status]}: ${note}`]);
  if (status === 'in_progress') {
    if ((task.assigned_to || []).includes(actor.id)) await db.query(`INSERT INTO public.time_logs (task_id, user_id, started_at) SELECT $1::uuid, $2::text, now()
      WHERE NOT EXISTS (SELECT 1 FROM public.time_logs WHERE task_id = $1::uuid AND user_id = $2::text AND ended_at IS NULL)`, [task.id, actor.id]);
  } else {
    await db.query(`UPDATE public.time_logs SET ended_at = now(), duration_minutes = GREATEST(0, EXTRACT(EPOCH FROM (now() - started_at)) / 60)::int WHERE task_id = $1 AND ended_at IS NULL`, [task.id]);
  }
  const from = task.status; task.status = status;
  after.add(pool => logAudit(pool, { actorId: actor.id, actorName: actor.name || actor.email || actor.id, action: 'task_status_change', entity: 'Task', entityRef: task.title, entityId: task.id, clientName: c.client_name, meta: `${from} → ${status}` }));
}

/** Makes sure the person who owns this step has its task. No owner yet means no task; choosing the owner later creates it. */
export async function ensureStepTask(db: PoolClient, after: After, c: any, step: string, actor: User, status = 'todo') {
  const owner: string | null = c[ownerColumn(c.content_type, step)];
  let task = await stepTask(db, c.id, step);
  if (task) {
    if (owner && !(task.assigned_to || []).includes(owner)) {
      await db.query('UPDATE public.tasks SET assigned_to = ARRAY[$2]::varchar[], updated_at = now() WHERE id = $1', [task.id, owner]);
      task.assigned_to = [owner];
      after.add(pool => notify(pool, { to: [owner], actorId: actor.id, type: 'assignment', taskId: task.id, message: `You have been assigned to task: ${task.title}` }));
    }
    if (['done', 'cancelled'].includes(task.status)) await setTask(db, after, c, task, status, actor);
  } else if (owner) {
    const title = `${stepLabel(c.content_type, step)}: ${c.title}`;
    task = (await db.query(
      `INSERT INTO public.tasks (title, description, client_id, branch_id, category, assigned_to, created_by, priority, status, deadline_date, tags, type, content_id, content_step)
       VALUES ($1, $2, $3, $4, $5::task_category, ARRAY[$6]::varchar[], $7, 'medium', $8::task_status, $9, $10, 'task', $11, $12) RETURNING *`,
      [title, c.brief, c.client_id, c.branch_id, CATEGORY[step], owner, actor.id, status, c.due_date || c.planned_date, [`content:${c.content_type}`], c.id, step])).rows[0];
    after.add(pool => logAudit(pool, { actorId: actor.id, actorName: actor.name || actor.email || actor.id, action: 'task_create', entity: 'Task', entityRef: title, entityId: task.id, clientName: c.client_name, meta: 'From the content plan' }));
    after.add(pool => notify(pool, { to: [owner], actorId: actor.id, type: 'assignment', taskId: task.id, message: `You have been assigned a new task: ${title}` }));
  }
  if (c.task_id !== (task?.id ?? null)) await patch(db, c, { task_id: task?.id ?? null });
  return task;
}

// ───────────── who may do what ─────────────
export const canReview = (c: any, u: User) => isStaffRole(u.role) || c.approver_id === u.id;
export const canPlan = (c: any, u: User) => canReview(c, u) || c.created_by === u.id;
const canRelease = (c: any, u: User) => isStaffRole(u.role) || [c.creator_id, c.approver_id, c.publisher_id].includes(u.id);
const people = (c: any) => [c.writer_id, c.shooter_id, c.creator_id];

export interface Move { to: string; step?: string; note?: string | null; scheduledAt?: Date | null; platform?: string; url?: string | null; urlKey?: string | null; publishedAt?: Date; clientApprovedBy?: string | null }

/** Moves the item. Throws FlowError with the reason when the move is not allowed. Returns the event kind that was recorded. */
export async function moveContent(db: PoolClient, after: After, c: any, m: Move, actor: User): Promise<string> {
  const from: string = c.stage, to = m.to, step = stepOf(c), note = m.note || null, words = (s: string) => s.replace(/_/g, ' ');
  const production = productionSteps(c.content_type), changesStep = m.step !== undefined && m.step !== step;
  if (m.step !== undefined && !STEPS.includes(m.step)) throw new FlowError(400, `step must be one of: ${STEPS.join(', ')}`);
  const sameStage = from === to && changesStep && ((to === 'planned' && ['idea', 'brief'].includes(m.step!)) || (to === 'in_production' && production.includes(m.step!)));
  if (!sameStage && !(FLOW[from] || []).includes(to)) throw new FlowError(409, `A ${words(from)} post cannot move to ${words(to)}`, { stage: from });
  if (c.blocked_reason && to !== 'cancelled') throw new FlowError(409, `This post is blocked: ${c.blocked_reason}. Clear the blocker first`);
  if (['approved', 'changes_requested', 'rejected'].includes(to) && from !== 'scheduled' && !canReview(c, actor)) throw new FlowError(403, 'Only leadership or the named approver can approve or request changes');
  if (to === 'approved' && from === 'awaiting_approval' && step === 'internal_review' && c.creator_id === actor.id && actor.role !== 'super_admin') throw new FlowError(403, 'Somebody else has to approve a post you made');
  if ((to === 'scheduled' || to === 'published' || from === 'scheduled') && to !== 'cancelled' && !canRelease(c, actor)) throw new FlowError(403, 'Only leadership or the creator, approver or publisher can schedule or confirm publication');
  if ((to === 'cancelled' || from === 'cancelled') && !canPlan(c, actor)) throw new FlowError(403, 'Only leadership, the approver or the person who planned this post can cancel or reopen it');

  const task = ['planned', 'awaiting_approval'].includes(from) ? null : await stepTask(db, c.id, step);
  const say = (to: (string | null)[], message: string) => after.add(pool => notify(pool, { to, actorId: actor.id, type: 'status_change', taskId: c.task_id, message }));
  const done = async (kind: string, eventNote: string | null, target = to) => { await event(db, c.id, kind, actor, { from, to: target, note: eventNote }); return kind; };

  if (sameStage) {
    if (to === 'planned') { await patch(db, c, { step: m.step }); return done('stage_changed', m.step === 'brief' ? 'Brief' : 'Back to idea'); }
    const forward = production.indexOf(m.step!) > production.indexOf(step);
    // The person doing a step hands it in; whoever planned or approves the post accepts it and starts the next one.
    if (forward && task && !['done', 'cancelled'].includes(task.status) && !canPlan(c, actor)) {
      if (task.status === 'in_review') throw new FlowError(409, 'This step has already been sent for review');
      await setTask(db, after, c, task, 'in_review', actor, note);
      say([c.created_by, c.approver_id], `${stepLabel(c.content_type, step)} is ready for review: ${c.title}`);
      return done('submitted', [stepLabel(c.content_type, step), note].filter(Boolean).join(': '));
    }
    if (!forward && !canPlan(c, actor)) throw new FlowError(403, 'Only leadership, the approver or the person who planned this post can send it back a step');
    if (forward) await setTask(db, after, c, task, 'done', actor);
    else await setTask(db, after, c, task, 'todo', actor);
    await patch(db, c, { step: m.step });
    await ensureStepTask(db, after, c, m.step!, actor, forward ? 'todo' : 'rework');
    return done('stage_changed', [stepLabel(c.content_type, m.step!), note].filter(Boolean).join(': '));
  }

  switch (to) {
    case 'in_production': {
      const redo = from !== 'planned';
      if (m.step !== undefined && !production.includes(m.step)) throw new FlowError(400, `step must be one of: ${production.join(', ')}`);
      const next = m.step ?? (redo ? step : production.find(s => c[ownerColumn(c.content_type, s)]) ?? mainStep(c.content_type));
      await patch(db, c, { stage: to, step: next });
      const t = await ensureStepTask(db, after, c, next, actor, redo ? 'rework' : 'todo');
      if (redo && t && (t.assigned_to || []).includes(actor.id)) await setTask(db, after, c, t, 'in_progress', actor);
      return done('stage_changed', note);
    }
    case 'awaiting_approval': {
      if (step !== mainStep(c.content_type) && task && !['done', 'cancelled'].includes(task.status) && !canPlan(c, actor)) throw new FlowError(409, `Send the ${stepLabel(c.content_type, step).toLowerCase()} for review first`);
      await setTask(db, after, c, task, step === mainStep(c.content_type) ? 'in_review' : 'done', actor, note);
      await patch(db, c, { stage: to, step: 'internal_review' });
      say([c.approver_id || c.created_by], `Waiting for your approval: ${c.title}`);
      return done('stage_changed', note);
    }
    case 'changes_requested': case 'rejected': {
      if (!note) throw new FlowError(400, to === 'rejected' ? 'Say why it is rejected' : 'Say what needs to change');
      const back = m.step ?? mainStep(c.content_type);
      if (!production.includes(back)) throw new FlowError(400, `step must be one of: ${production.join(', ')}`);
      const main = await stepTask(db, c.id, mainStep(c.content_type));
      if (back !== mainStep(c.content_type)) await setTask(db, after, c, main, 'todo', actor);
      await patch(db, c, { stage: to, step: back, client_approved_by: null });
      const t = await ensureStepTask(db, after, c, back, actor, 'rework');
      const reason = to === 'rejected' ? `Rejected, please make a new version. ${note}` : note;
      if (t && t.status === 'rework') await db.query('INSERT INTO public.task_comments (task_id, user_id, content) VALUES ($1, $2, $3)', [t.id, actor.id, `Corrections requested: ${reason}`]);
      else await setTask(db, after, c, t, 'rework', actor, reason);
      say([c[ownerColumn(c.content_type, back)]], `${to === 'rejected' ? 'Rejected' : 'Corrections requested'} on "${c.title}": ${note}`);
      return done(to === 'rejected' ? 'rejected' : 'revision_requested', note);
    }
    case 'approved': {
      if (from === 'scheduled') { await patch(db, c, { stage: to, step: null, scheduled_at: null }); return done('stage_changed', note); }
      if (c.needs_client_approval && step === 'internal_review') {
        await patch(db, c, { step: 'client_approval' });
        say([c.created_by, c.publisher_id], `Approved inside the team, now waiting for the client: ${c.title}`);
        return done('internally_approved', note, 'awaiting_approval');
      }
      if (step === 'client_approval' && !m.clientApprovedBy) throw new FlowError(400, 'Write who approved it at the client');
      await setTask(db, after, c, await stepTask(db, c.id, mainStep(c.content_type)), 'done', actor);
      await patch(db, c, { stage: to, step: null, client_approved_by: step === 'client_approval' ? m.clientApprovedBy : null });
      say([c.creator_id, c.publisher_id, c.created_by], `Approved: ${c.title}`);
      return done('approved', [step === 'client_approval' ? `Approved by ${m.clientApprovedBy} (client)` : null, note].filter(Boolean).join('. ') || null);
    }
    case 'scheduled': {
      const when = m.scheduledAt;
      if (!when) throw new FlowError(400, 'scheduledAt must be a valid date and time');
      if (when.getTime() < Date.now() - 60_000) throw new FlowError(400, 'The scheduled time is in the past - confirm it as published instead');
      await patch(db, c, { stage: to, step: null, scheduled_at: when.toISOString() });
      return done('scheduled', note || `For ${when.toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true })} IST`);
    }
    case 'published': return publish(db, c, m, actor, from);
    case 'cancelled': {
      if (!note) throw new FlowError(400, 'Say why it is cancelled');
      const live = (await db.query('SELECT 1 FROM public.content_publications WHERE content_id = $1 AND published_at IS NOT NULL', [c.id])).rows.length;
      if (live) throw new FlowError(409, 'This post is already live on a platform, so it cannot be cancelled');
      for (const t of (await db.query(`SELECT * FROM public.tasks WHERE content_id = $1 AND status NOT IN ('done', 'cancelled') FOR UPDATE`, [c.id])).rows) await setTask(db, after, c, t, 'cancelled', actor, note);
      await patch(db, c, { stage: to, step: null, scheduled_at: null, blocked_reason: null, blocked_at: null });
      say([...people(c), c.publisher_id], `Cancelled: ${c.title}. ${note}`);
      return done('cancelled', note);
    }
    default: { // planned: reopen a cancelled post
      await patch(db, c, { stage: 'planned', step: c.brief ? 'brief' : 'idea', task_id: null });
      return done('reopened', note);
    }
  }
}

/** Records one platform as live. The item itself becomes published only when every platform it was planned for is confirmed. */
async function publish(db: PoolClient, c: any, m: Move, actor: User, from: string): Promise<string> {
  const rows = (await db.query('SELECT * FROM public.content_publications WHERE content_id = $1 ORDER BY (platform = $2) DESC, platform FOR UPDATE', [c.id, c.platform])).rows;
  const target = m.platform ? rows.find(r => r.platform === m.platform) : rows.find(r => !r.published_at);
  if (!target) throw new FlowError(400, 'This post is not planned for that platform');
  if (target.published_at) throw new FlowError(409, `Already confirmed live on ${target.platform.replace('_', ' ')}`);
  if (!m.url && !m.note) throw new FlowError(400, 'Confirm publication with the live link or a note saying how you verified it');
  const at = m.publishedAt ?? new Date();
  if (at.getTime() > Date.now() + 5 * 60_000) throw new FlowError(400, 'A post cannot be confirmed as published in the future');
  if (m.urlKey) {
    const dup = (await db.query('SELECT i.title FROM public.content_publications p JOIN public.content_items i ON i.id = p.content_id WHERE p.platform = $1 AND p.url_key = $2', [target.platform, m.urlKey])).rows[0];
    if (dup) throw new FlowError(409, 'This live link is already recorded for another post');
  }
  await db.query('UPDATE public.content_publications SET published_at = $2, url = $3, url_key = $4, confirmation = $5, confirmed_by = $6 WHERE id = $1', [target.id, at.toISOString(), m.url || null, m.urlKey || null, m.note || null, actor.id]);
  const all = rows.every(r => r.id === target.id || r.published_at);
  if (all) {
    const first = target.platform === c.platform ? { published_url: m.url || null, published_confirmation: m.note || null } : (({ url, confirmation }) => ({ published_url: url, published_confirmation: confirmation }))(rows.find(r => r.platform === c.platform) ?? { url: m.url, confirmation: m.note });
    await patch(db, c, { stage: 'published', step: null, published_at: at.toISOString(), ...first, published_confirmed_by: actor.id });
  } else await patch(db, c, { platform: c.platform });
  await event(db, c.id, 'published_confirmed', actor, { from, to: all ? 'published' : from, note: [rows.length > 1 ? target.platform.replace('_', ' ') : null, m.url, m.note].filter(Boolean).join(' - ') });
  return 'published_confirmed';
}

export async function blockContent(db: PoolClient, after: After, c: any, reason: string | null, actor: User, touchTask = true) {
  if (reason) {
    if (['published', 'cancelled'].includes(c.stage)) throw new FlowError(409, `A ${c.stage} post cannot be blocked`);
    if (c.blocked_reason) throw new FlowError(409, 'This post is already blocked');
  } else if (!c.blocked_reason) throw new FlowError(409, 'This post is not blocked');
  await patch(db, c, { blocked_reason: reason, blocked_at: reason ? new Date().toISOString() : null });
  await event(db, c.id, reason ? 'blocked' : 'unblocked', actor, { note: reason });
  if (touchTask && ['in_production', 'changes_requested', 'rejected'].includes(c.stage)) {
    const t = await stepTask(db, c.id, stepOf(c));
    if (reason && t && !['done', 'cancelled', 'in_review'].includes(t.status)) await setTask(db, after, c, t, 'blocked', actor, reason);
    if (!reason && t?.status === 'blocked') await setTask(db, after, c, t, c.stage === 'in_production' ? 'todo' : 'rework', actor);
  }
  after.add(pool => notify(pool, { to: [c.created_by, c.approver_id, ...people(c)], actorId: actor.id, type: 'status_change', taskId: c.task_id, message: reason ? `Blocked: ${c.title}. ${reason}` : `No longer blocked: ${c.title}` }));
}

/** Someone changed the task (My Day, Tasks). Moves the content item with it. The task row itself is saved by the caller. */
export async function followTask(db: PoolClient, after: After, c: any, task: any, to: string, reason: string, actor: User) {
  if (to === 'cancelled') throw new FlowError(409, 'This task belongs to a post in the content plan. Cancel the post there');
  if (['published', 'cancelled'].includes(c.stage)) throw new FlowError(409, `The post this task belongs to is ${c.stage}`);
  const type = c.content_type, main = mainStep(type), step = task.content_step as string, current = ['in_production', 'changes_requested', 'rejected'].includes(c.stage) && stepOf(c) === step;
  const reviewing = c.stage === 'awaiting_approval' && step === main;
  if (!current && !reviewing) { // an earlier step, or the post is already approved
    if (['paused', 'todo'].includes(to)) return;
    throw new FlowError(409, 'The post has moved on from this step. Open it in the content plan to change it');
  }
  if (c.blocked_reason && to !== 'blocked') await blockContent(db, after, c, null, actor, false);
  if (to === 'blocked') { if (!c.blocked_reason) await blockContent(db, after, c, reason || 'No reason was written', actor, false); return; }
  const set = async (stage: string, s: string, kind: string, note: string | null) => { const from = c.stage; await patch(db, c, { stage, step: s }); await event(db, c.id, kind, actor, { from, to: stage, note }); };
  if (to === 'in_progress') { if (c.stage !== 'in_production') await set('in_production', step, 'stage_changed', null); return; }
  if (to === 'in_review') {
    if (c.stage === 'awaiting_approval') return;
    if (c.stage !== 'in_production') await set('in_production', step, 'stage_changed', null);
    const links = (await db.query('SELECT file_name, file_url FROM public.task_assets WHERE task_id = $1 AND file_url IS NOT NULL', [task.id])).rows;
    await addLinks(db, c, links.map(l => ({ label: l.file_name, url: l.file_url })), actor);
    if (step === main) {
      await set('awaiting_approval', 'internal_review', 'stage_changed', reason || null);
      after.add(pool => notify(pool, { to: [c.approver_id || c.created_by], actorId: actor.id, type: 'status_change', taskId: task.id, message: `Waiting for your approval: ${c.title}` }));
    } else await event(db, c.id, 'submitted', actor, { note: [stepLabel(type, step), reason].filter(Boolean).join(': ') });
    return;
  }
  if (to === 'rework') {
    if (reviewing && !canReview(c, actor)) throw new FlowError(403, 'Only leadership or the named approver can approve or request changes');
    if (c.stage !== 'changes_requested') await set('changes_requested', step, 'revision_requested', reason || null);
    return;
  }
  if (to === 'done') {
    if (step !== main) { // accepting a script or a shoot starts the next step
      const order = productionSteps(type), next = order.slice(order.indexOf(step) + 1).find(s => s === main || c[ownerColumn(type, s)])!;
      await set('in_production', next, 'stage_changed', stepLabel(type, next));
      await ensureStepTask(db, after, c, next, actor);
      return;
    }
    if (!reviewing) throw new FlowError(409, 'Send it for review first');
    if (!canReview(c, actor)) throw new FlowError(403, 'Only leadership or the named approver can approve or request changes');
    if (c.needs_client_approval) throw new FlowError(409, stepOf(c) === 'client_approval' ? 'Record who approved it at the client on the post itself' : 'The client still has to approve this. Approve it on the post itself');
    await patch(db, c, { stage: 'approved', step: null });
    await event(db, c.id, 'approved', actor, { from: 'awaiting_approval', to: 'approved', note: reason || null });
  }
}

const versionOf = async (db: PoolClient, id: string) => 1 + (await db.query(`SELECT count(*)::int AS n FROM public.content_events WHERE content_id = $1 AND kind IN ('revision_requested', 'rejected')`, [id])).rows[0].n;
/** Links handed in with a task also appear on the post, marked with the round of work they belong to. Existing links are left alone. */
async function addLinks(db: PoolClient, c: any, links: { label: string; url: string }[], actor: User) {
  const version = await versionOf(db, c.id);
  for (const l of links) {
    if (!/^https?:\/\/\S+$/i.test(l.url)) continue;
    const r = await db.query(`INSERT INTO public.content_assets (content_id, kind, label, url, added_by, version) SELECT $1::uuid, 'creative', $2, $3, $4, $5
      WHERE NOT EXISTS (SELECT 1 FROM public.content_assets WHERE content_id = $1::uuid AND url = $3) RETURNING id`, [c.id, l.label.slice(0, 120), l.url, actor.id, version]);
    if (r.rows.length) await event(db, c.id, 'asset_added', actor, { note: `creative: ${l.label.slice(0, 120)}`, changes: { url: l.url, version } });
  }
}
export { versionOf };

/** The same live post is the same post with or without www, a trailing slash or sharing parameters. Identifiers keep their case. */
export function linkKey(url: string | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url), keep = [...u.searchParams].filter(([k]) => !/^(utm_|igsh|igshid|si$|fbclid|feature$|ref$)/i.test(k)).sort(([a], [b]) => a.localeCompare(b));
    return (u.hostname.replace(/^(www|m)\./i, '').toLowerCase() + u.pathname.replace(/\/+$/, '') + (keep.length ? `?${keep.map(([k, v]) => `${k}=${v}`).join('&')}` : '')).slice(0, 500);
  } catch { return null; }
}
