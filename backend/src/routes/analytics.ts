import { activeEngagementSql } from '../lib/clientEngagement';
import { Router, Request, Response, NextFunction } from 'express';
import { Pool } from 'pg';
import { requireAuth, requireRole, requireAccess } from '../middleware/auth';
import { canSeeFinance, isMarketer, isStaffRole } from '../lib/access';
import { loadFinSettings, loadInvoices } from '../lib/finance';
import { involvedClientSql } from '../lib/clientAccess';
import { TODAY_SQL, businessDay, deadlineDay, deadlineDaySql } from '../lib/businessDate';

const router = Router();

// A member's time analytics are visible to that member and to staff only.
const selfOrStaff = (req: Request, res: Response, next: NextFunction) => {
  if (req.user.id === req.params.userId || ['admin', 'ops', 'super_admin'].includes(req.user.role)) return next();
  res.status(403).json({ error: 'Forbidden' });
};

router.get('/team/:userId/week', requireAuth, selfOrStaff, async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  if (!pool) return res.status(500).json({ error: 'Database not configured' });

  try {
    const { userId } = req.params;
    
    // Aggregates real timer sessions (time_logs); the legacy time_entries table is no longer read
    const query = `
      SELECT 
        COALESCE(SUM(tl.duration_minutes), 0)::int as "totalMinutes",
        COUNT(DISTINCT tl.task_id)::int as "tasksWorkedOn"
      FROM public.time_logs tl
      WHERE tl.user_id = $1 AND tl.ended_at IS NOT NULL
      AND tl.started_at >= date_trunc('week', NOW())
    `;
    const result = await pool.query(query, [userId]);
    res.json(result.rows[0]);
  } catch (error: any) {
    console.error('Error fetching weekly analytics:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.get('/team/:userId/month', requireAuth, selfOrStaff, async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  if (!pool) return res.status(500).json({ error: 'Database not configured' });

  try {
    const { userId } = req.params;
    const query = `
      SELECT 
        COALESCE(SUM(tl.duration_minutes), 0)::int as "totalMinutes",
        COUNT(DISTINCT tl.task_id)::int as "tasksWorkedOn"
      FROM public.time_logs tl
      WHERE tl.user_id = $1 AND tl.ended_at IS NOT NULL
      AND tl.started_at >= date_trunc('month', NOW())
    `;
    const result = await pool.query(query, [userId]);
    res.json(result.rows[0]);
  } catch (error: any) {
    console.error('Error fetching monthly analytics:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// GET /me/performance — self-service performance score for the logged-in user.
// Score is a weighted composite of on-time completion rate (50%), task throughput (30%),
// and logged-hours consistency (20%), derived entirely from tasks/time_logs — no separate
// "performance" table exists, and audit_logs (which would give an exact completion
// timestamp) is never written to anywhere in this backend, so `tasks.updated_at` is used
// as an approximate stand-in for "when a task was marked done".
router.get('/me/performance', requireAuth, async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  if (!pool) return res.status(500).json({ error: 'Database not configured' });

  const WEEKLY_HOUR_TARGET_MINUTES = 40 * 60;
  const WEEKLY_TASK_TARGET = 5;

  try {
    const userId = req.user.id;

    const [weekResult, monthResult, taskResult] = await Promise.all([
      pool.query(
        `SELECT COALESCE(SUM(duration_minutes), 0) AS minutes
         FROM public.time_logs
         WHERE user_id = $1 AND started_at >= date_trunc('week', NOW()) AND ended_at IS NOT NULL`,
        [userId]
      ),
      pool.query(
        `SELECT COALESCE(SUM(duration_minutes), 0) AS total_minutes,
                COUNT(DISTINCT DATE(started_at)) AS active_days
         FROM public.time_logs
         WHERE user_id = $1 AND started_at >= NOW() - INTERVAL '30 days' AND ended_at IS NOT NULL`,
        [userId]
      ),
      pool.query(
        `SELECT
           COUNT(*) FILTER (
             WHERE status = 'done' AND deadline_date IS NOT NULL AND updated_at >= NOW() - INTERVAL '60 days'
           ) AS completed_with_deadline,
           COUNT(*) FILTER (
             WHERE status = 'done' AND deadline_date IS NOT NULL AND updated_at >= NOW() - INTERVAL '60 days'
             AND COALESCE(completed_at, updated_at)::date <= ${deadlineDaySql('t')}
           ) AS on_time,
           COUNT(*) FILTER (
             WHERE status = 'done' AND updated_at >= NOW() - INTERVAL '7 days'
           ) AS completed_this_week
         FROM public.tasks t
         WHERE $1 = ANY(assigned_to)`,
        [userId]
      ),
    ]);

    const hoursThisWeekMinutes = Number(weekResult.rows[0].minutes);

    const totalMinutes30d = Number(monthResult.rows[0].total_minutes);
    const activeDays30d = Number(monthResult.rows[0].active_days);
    const avgWorkMinutesPerActiveDay = activeDays30d > 0 ? Math.round(totalMinutes30d / activeDays30d) : 0;

    const completedWithDeadline = Number(taskResult.rows[0].completed_with_deadline);
    const onTime = Number(taskResult.rows[0].on_time);
    const completedThisWeek = Number(taskResult.rows[0].completed_this_week);

    const onTimeRate = completedWithDeadline > 0 ? onTime / completedWithDeadline : null; // no finished deadlines yet: unknown, not a guess
    const throughputRatio = Math.min(completedThisWeek / WEEKLY_TASK_TARGET, 1);
    const hoursConsistency = Math.min(hoursThisWeekMinutes / WEEKLY_HOUR_TARGET_MINUTES, 1);

    const score = onTimeRate === null ? null : Math.round((onTimeRate * 0.5 + throughputRatio * 0.3 + hoursConsistency * 0.2) * 10 * 10) / 10;

    res.json({
      score,
      hoursThisWeekMinutes,
      hoursThisWeekTargetMinutes: WEEKLY_HOUR_TARGET_MINUTES,
      avgWorkMinutesPerActiveDay,
      breakdown: { onTimeRate, throughputRatio, hoursConsistency },
    });
  } catch (error: any) {
    console.error('Error fetching performance analytics:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Every invoice with its client, for Finance and administrators. What is owed and whether an entry was checked comes from lib/finance.ts, as on the Finance page.
router.get('/agency/invoices', requireAuth, requireAccess(canSeeFinance), async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  try {
    const rows = await loadInvoices(pool, await loadFinSettings(pool), true);
    res.json(rows.map(i => ({ id: i.id, invoice_number: i.number, client_id: i.clientId, client_name: i.clientName, amount_inr: i.total, paid: i.paid, credited: i.credited, balance: i.balance, status: i.status, issue_date: i.issuedOn, due_date: i.dueOn, trust: i.trust, late: i.state === 'late' && i.trust === 'checked' })));
  } catch (error) { console.error('Error fetching invoices:', error); res.status(500).json({ error: 'Internal server error' }); }
});

router.get('/agency/finance', requireAuth, requireAccess(canSeeFinance), async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  if (!pool) return res.status(500).json({ error: 'Database not configured' });

  try {
    // Admin and Finance only: SUM retainers, SUM salaries, P&L
    const retainersResult = await pool.query(`SELECT COALESCE(SUM(c.monthly_retainer_inr), 0) as "totalRetainers" FROM public.clients c WHERE ${activeEngagementSql('c')}`);
    
    // Payroll/compensation is NOT modelled in IGT OS yet (see RISK_REGISTER P1-3), so salaries and profit cannot be
    // computed. Report that explicitly instead of a silent 0 (which made profit look equal to the full retainer).
    const totalRetainers = Number(retainersResult.rows[0].totalRetainers);
    res.json({
      totalRetainers,
      totalSalaries: null,
      profitAndLoss: null,
      provenance: {
        totalRetainers: 'DATABASE - contracted monthly retainer value of active clients (not invoiced or collected revenue)',
        totalSalaries: 'UNKNOWN - compensation is not modelled',
        profitAndLoss: 'UNKNOWN - needs payroll, expenses and collections data',
      },
    });
  } catch (error: any) {
    console.error('Error fetching finance analytics:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

const marketing = requireAccess(u => isStaffRole(u.role) || isMarketer(u));

// Only figures the database can prove. Pipeline, expenses, utilisation and revenue history are not recorded in IGT OS, so they are not reported.
router.get('/ceo', requireAuth, requireRole('admin'), async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  if (!pool) return res.status(500).json({ error: 'Database not configured' });

  try {
    const r = await pool.query(`SELECT COUNT(*) as "activeClients", COALESCE(SUM(c.monthly_retainer_inr), 0) as "mrr" FROM public.clients c WHERE ${activeEngagementSql('c')}`);
    res.json({ mrr: Number(r.rows[0].mrr), activeClients: Number(r.rows[0].activeClients) });
  } catch (error: any) {
    console.error('Error fetching CEO analytics:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.get('/coo', requireAuth, requireRole('ops', 'admin'), async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  if (!pool) return res.status(500).json({ error: 'Database not configured' });

  try {
    // Shared definition (docs/igt-os/OVERDUE_DEFINITION.md): open work whose deadline day has passed, active clients only.
    const tasksResult = await pool.query(`SELECT t.deadline_date, t.deadline_time FROM public.tasks t LEFT JOIN public.clients c ON c.id = t.client_id
       WHERE t.status NOT IN ('done', 'cancelled') AND (c.id IS NULL OR ${activeEngagementSql('c')})`);
    const today = businessDay();
    res.json({
      activeTasks: tasksResult.rows.length,
      overdueCount: tasksResult.rows.filter((t: any) => { const d = deadlineDay(t.deadline_date, t.deadline_time); return d !== null && d < today; }).length,
    });
  } catch (error: any) {
    console.error('Error fetching COO analytics:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Recorded campaign results. Qualified leads, proposals and closed deals are not stored anywhere, so no funnel is invented for them.
router.get('/sales', requireAuth, marketing, async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  if (!pool) return res.status(500).json({ error: 'Database not configured' });

  try {
    const result = await pool.query(
      `SELECT k.campaign_name AS name, k.spend_inr AS spend, k.leads, k.cpl_inr AS cpl FROM public.campaigns k JOIN public.clients c ON c.id = k.client_id
       WHERE k.status = 'running' AND ($2::boolean OR ${involvedClientSql('c', 1)})`, [req.user.id, isStaffRole(req.user.role)]);
    const totalSpend = result.rows.reduce((s, r) => s + Number(r.spend || 0), 0);
    const totalLeads = result.rows.reduce((s, r) => s + Number(r.leads || 0), 0);
    res.json({ campaignPerformance: result.rows, totalSpend, totalLeads, avgCpl: totalLeads > 0 ? Math.round(totalSpend / totalLeads) : null });
  } catch (error: any) {
    console.error('Error fetching Sales analytics:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});
export default router;
