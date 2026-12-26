import { Router, Request, Response } from 'express';
import { Pool } from 'pg';
import { requireAuth } from '../middleware/auth';
import { isMarketer, isStaffRole } from '../lib/access';
import { canAccessClient, involvedClientSql } from '../lib/clientAccess';
import { UUID_RE } from '../lib/projectAccess';

const router = Router();

// Campaign spend: admin and operations see every campaign; performance marketing sees only clients they work on; nobody else sees any.
router.get('/', requireAuth, async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  if (!pool) return res.status(500).json({ error: 'Database not configured' });
  if (!isStaffRole(req.user.role) && !isMarketer(req.user)) return res.status(403).json({ error: 'Forbidden' });

  try {
    const result = await pool.query(
      `SELECT k.* FROM public.campaigns k JOIN public.clients c ON c.id = k.client_id
       WHERE $2::boolean OR ${involvedClientSql('c', 1)} ORDER BY k.campaign_name ASC`, [req.user.id, isStaffRole(req.user.role)]);
    res.json(result.rows);
  } catch (error: any) {
    console.error('Error fetching campaigns:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

const amount = (v: unknown) => (v === undefined || v === null || v === '' ? null : typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : NaN);

router.post('/log', requireAuth, async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  if (!pool) return res.status(500).json({ error: 'Database not configured' });
  if (!isStaffRole(req.user.role) && !isMarketer(req.user)) return res.status(403).json({ error: 'Forbidden' });

  try {
    const { campaignId } = req.body || {};
    const [leads, spend, cpl] = [amount(req.body?.leads), amount(req.body?.spend), amount(req.body?.cpl)];
    if (typeof campaignId !== 'string' || !UUID_RE.test(campaignId)) return res.status(400).json({ error: 'campaignId is required' });
    if ([leads, spend, cpl].some(Number.isNaN)) return res.status(400).json({ error: 'leads, spend and cpl must be numbers of zero or more' });
    const c = await pool.query('SELECT client_id FROM public.campaigns WHERE id = $1', [campaignId]);
    if (!c.rows.length || !(await canAccessClient(pool, req.user, c.rows[0].client_id))) return res.status(404).json({ error: 'Campaign not found' });
    const result = await pool.query(
      `INSERT INTO public.campaign_weekly_logs ("campaignId", "userId", leads, spend, cpl, date) VALUES ($1, $2, $3, $4, $5, NOW()) RETURNING *`,
      [campaignId, req.user.id, leads, spend, cpl]);
    res.status(201).json(result.rows[0]);
  } catch (error: any) {
    console.error('Error logging campaign numbers:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
