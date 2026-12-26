import { Router, Request, Response, NextFunction } from 'express';
import { Pool } from 'pg';
import { requireAuth } from '../middleware/auth';
import { logAudit } from '../lib/auditLog';
import { canAccessClient, assertAssignable, isStaffRole } from '../lib/clientAccess';
import { checkAssignScope } from '../lib/access';
import { businessDay } from '../lib/businessDate';
import { notify } from '../lib/notify';
import { requestSelfAssignApproval } from './tasks';

const router = Router();

const FREQUENCIES = ['daily', 'every_15_days', 'monthly'];
const PRIORITIES = ['critical', 'high', 'medium', 'low'];

function serializeTemplate(row: any) {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    clientId: row.client_id,
    category: row.category,
    priority: row.priority ?? 'medium',
    assignedTo: row.assigned_to || [],
    createdBy: row.created_by,
    frequency: row.frequency,
    isActive: row.is_active,
    startsOn: row.starts_on,
    lastGeneratedDate: row.last_generated_date,
    createdAt: row.created_at,
  };
}

// Creates the due occurrences (all templates, or one). Claiming the template and inserting its task happen in ONE statement:
// a concurrent request waits on the row lock, re-checks the date and finds nothing due, so an occurrence is never duplicated.
// Occurrence days come from the fixed start day (loop_latest_occurrence), so late generation or short months never shift the schedule.
// After a gap it creates a single catch-up task for today, not one per missed day. Archived / Completed clients take no new work,
// and employees who have been disabled since are left off the new task.
async function generateDue(pool: Pool, templateId: string | null = null): Promise<any[]> {
  const r = await pool.query(
    `WITH today AS (SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS d),
     due AS (
       UPDATE public.loop_task_templates t SET last_generated_date = today.d
       FROM today, public.clients c
       WHERE c.id = t.client_id AND c.archived_at IS NULL
         AND c.engagement_status IS DISTINCT FROM 'Completed / Historical'
         AND t.is_active AND ($1::uuid IS NULL OR t.id = $1::uuid)
         AND public.loop_latest_occurrence(t.starts_on, t.frequency, today.d) > COALESCE(t.last_generated_date, t.starts_on - 1)
       RETURNING t.*
     )
     INSERT INTO public.tasks (title, description, client_id, category, assigned_to, created_by, priority, status, deadline_date, recurrence_id, type)
     SELECT due.title, due.description, due.client_id, due.category,
            ARRAY(SELECT a FROM unnest(due.assigned_to) a JOIN public.users u ON u.id = a WHERE u.is_active)::varchar(20)[],
            due.created_by, due.priority, 'todo', due.last_generated_date, due.id, 'task'
     FROM due RETURNING *`,
    [templateId]
  );
  for (const t of r.rows) {
    await notify(pool, { to: t.assigned_to || [], actorId: t.created_by, type: 'assignment', taskId: t.id, message: `Your recurring task is due today: ${t.title}` });
  }
  return r.rows;
}

// Awaited by GET /api/tasks so a freshly due task is in that same response (no cron/worker at this scale).
// A failure here must never break the task list.
export async function generateDueLoopTaskOccurrences(pool: Pool): Promise<void> {
  try {
    await generateDue(pool);
  } catch (err) {
    console.error('Failed to generate due recurring tasks:', err);
  }
}

const audit = (pool: Pool, req: Request, action: string, t: any, meta?: string) => logAudit(pool, {
  actorId: req.user.id, actorName: req.user.name || req.user.email, action, entity: 'Recurring task',
  entityRef: t.title, entityId: t.id, clientName: '—', meta,
});

// Leadership manages every template; everyone else only the ones they created.
async function requireTemplateAccess(req: Request, res: Response, next: NextFunction) {
  const pool: Pool = req.app.locals.pool;
  if (!pool) return res.status(500).json({ error: 'Database not configured' });
  try {
    const r = await pool.query('SELECT created_by FROM public.loop_task_templates WHERE id = $1', [req.params.id]);
    if (r.rows.length === 0) return res.status(404).json({ error: 'Recurring task not found' });
    if (!isStaffRole(req.user.role) && r.rows[0].created_by !== req.user.id) return res.status(403).json({ error: 'Forbidden' });
    next();
  } catch {
    res.status(400).json({ error: 'Invalid recurring task id' });
  }
}

// POST /api/loop-tasks — create a template and its first occurrence (due today). Same rules as POST /api/tasks.
router.post('/', requireAuth, async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  if (!pool) return res.status(500).json({ error: 'Database not configured' });

  try {
    const { title, description, clientId, category, priority, assignedTo, frequency, startsOn } = req.body;
    if (!title || !clientId || !category) return res.status(400).json({ error: 'title, clientId, and category are required' });
    if (!FREQUENCIES.includes(frequency)) return res.status(400).json({ error: `frequency must be one of: ${FREQUENCIES.join(', ')}` });
    if (priority && !PRIORITIES.includes(priority)) return res.status(400).json({ error: `priority must be one of: ${PRIORITIES.join(', ')}` });

    if (startsOn !== undefined && (!/^\d{4}-\d{2}-\d{2}$/.test(startsOn) || startsOn < businessDay())) return res.status(400).json({ error: 'The start date must be today or later' });

    if (!(await canAccessClient(pool, req.user, clientId))) return res.status(403).json({ error: 'You are not assigned to this client' });
    const client = (await pool.query('SELECT archived_at, engagement_status FROM public.clients WHERE id = $1', [clientId])).rows[0];
    if (!client) return res.status(404).json({ error: 'Client not found' });
    if (client.archived_at || client.engagement_status === 'Completed / Historical') {
      return res.status(409).json({ error: 'This client is archived or completed: new tasks cannot be created.' });
    }
    const assignees = Array.isArray(assignedTo) ? assignedTo : [];
    const notAssignable = await assertAssignable(pool, assignees);
    if (notAssignable) return res.status(400).json({ error: notAssignable });
    const outOfScope = await checkAssignScope(pool, req.user, assignees);
    if (outOfScope) return res.status(403).json({ error: outOfScope });

    const template = (await pool.query(
      `INSERT INTO public.loop_task_templates (title, description, client_id, category, priority, assigned_to, created_by, frequency, starts_on)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
      [title, description || null, clientId, category, priority || 'medium', assignees, req.user.id, frequency, startsOn || businessDay()]
    )).rows[0];
    const [first] = await generateDue(pool, template.id);
    if (first) await requestSelfAssignApproval(pool, req.user, first, assignees);
    await audit(pool, req, 'recurring_task_create', template, `Repeats: ${frequency}`);
    res.status(201).json({ template: serializeTemplate(template), firstOccurrence: first ? { id: first.id } : null });
  } catch (error: any) {
    if (error?.code === '22P02') return res.status(400).json({ error: 'Invalid client or category' });
    console.error('Error creating recurring task:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// GET /api/loop-tasks — leadership sees all templates, everyone else their own.
router.get('/', requireAuth, async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  if (!pool) return res.status(500).json({ error: 'Database not configured' });

  try {
    const result = isStaffRole(req.user.role)
      ? await pool.query('SELECT * FROM public.loop_task_templates ORDER BY created_at DESC')
      : await pool.query('SELECT * FROM public.loop_task_templates WHERE created_by = $1 ORDER BY created_at DESC', [req.user.id]);
    res.json(result.rows.map(serializeTemplate));
  } catch (error: any) {
    console.error('Error fetching recurring tasks:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// PATCH /api/loop-tasks/:id — pause/resume (isActive) or edit. Tasks already generated are untouched. Resuming continues with the
// next scheduled day; occurrences missed while paused are not created afterwards.
router.patch('/:id', requireAuth, requireTemplateAccess, async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  try {
    const { isActive, title, priority, assignedTo } = req.body;
    if (isActive !== undefined && typeof isActive !== 'boolean') return res.status(400).json({ error: 'isActive must be true or false' });
    if (priority && !PRIORITIES.includes(priority)) return res.status(400).json({ error: `priority must be one of: ${PRIORITIES.join(', ')}` });
    if (assignedTo !== undefined) {
      const notAssignable = Array.isArray(assignedTo) ? await assertAssignable(pool, assignedTo) : 'assignedTo must be a list';
      if (notAssignable) return res.status(400).json({ error: notAssignable });
      const outOfScope = await checkAssignScope(pool, req.user, assignedTo);
      if (outOfScope) return res.status(403).json({ error: outOfScope });
    }
    const result = await pool.query(
      `UPDATE public.loop_task_templates SET
         last_generated_date = CASE WHEN $1::boolean AND NOT is_active THEN GREATEST(last_generated_date, (now() AT TIME ZONE 'Asia/Kolkata')::date - 1) ELSE last_generated_date END,
         is_active = COALESCE($1, is_active), title = COALESCE($2, title),
         priority = COALESCE($3, priority), assigned_to = COALESCE($4, assigned_to)
       WHERE id = $5 RETURNING *`,
      [isActive ?? null, title || null, priority || null, assignedTo ?? null, req.params.id]
    );
    await audit(pool, req, 'recurring_task_update', result.rows[0], isActive === undefined ? undefined : (isActive ? 'Resumed' : 'Paused'));
    res.json(serializeTemplate(result.rows[0]));
  } catch (error: any) {
    console.error('Error updating recurring task:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// DELETE /api/loop-tasks/:id — stops future occurrences; tasks already generated are kept.
router.delete('/:id', requireAuth, requireTemplateAccess, async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  try {
    const result = await pool.query('DELETE FROM public.loop_task_templates WHERE id = $1 RETURNING id, title', [req.params.id]);
    if (result.rows.length > 0) await audit(pool, req, 'recurring_task_delete', result.rows[0]);
    res.json({ ok: true });
  } catch (error: any) {
    console.error('Error deleting recurring task:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
