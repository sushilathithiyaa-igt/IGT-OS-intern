import { Router, Request, Response } from 'express';
import { Pool } from 'pg';
import { requireAuth } from '../middleware/auth';
import { isStaffRole } from '../lib/access';

const router = Router();

router.get('/', requireAuth, async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  if (!pool) return res.status(500).json({ error: 'Database not configured' });

  try {
    // Your own sessions; a department head also sees their department's; admin and operations see everyone's.
    const { id, role, isHead, department } = req.user;
    const result = await pool.query(
      `SELECT tl.* FROM public.time_logs tl JOIN public.users u ON u.id = tl.user_id
       WHERE ($1::boolean IS FALSE OR tl.ended_at IS NULL)
         AND ($2::boolean OR tl.user_id = $3 OR ($4::boolean AND u.department::text = $5))
       ORDER BY tl.started_at DESC LIMIT 5000`,
      [req.query.active === 'true', isStaffRole(role), id, !!isHead && !!department && role !== 'viewer', department || '']);
    res.json(result.rows);
  } catch (error: any) {
    console.error('Error fetching time logs:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
