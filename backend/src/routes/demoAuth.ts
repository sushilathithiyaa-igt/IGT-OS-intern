import { Router, Request, Response } from 'express';
import { Pool } from 'pg';
import { CORE_DEMO_ACCOUNTS, demoAllowedFor } from '../lib/demoMode';
import { startSession } from '../lib/session';
import { clearAuthCookies, hashRefreshToken, REFRESH_COOKIE } from '../lib/tokens';
import { getDestination } from '../lib/destination';
import { logAudit } from '../lib/auditLog';

// One-click LOCAL demo login. Every handler is a 404 unless demoAllowedFor(req) (see lib/demoMode.ts), and the only
// accounts that can be selected are rows the controlled demo seed flagged is_demo = true. No password is involved
// (demo accounts carry no usable credential), and nothing here can impersonate a normal account.
const router = Router();

// GET /api/demo/status - lets the login page decide whether to render the selector. Reveals only a boolean.
router.get('/status', (req: Request, res: Response) => {
  res.json({ enabled: demoAllowedFor(req) });
});

router.get('/accounts', async (req: Request, res: Response) => {
  if (!demoAllowedFor(req)) return res.status(404).json({ error: 'Not found' });
  const pool: Pool = req.app.locals.pool;
  try {
    // group=team (default): the actual-team developer demo; group=fixture: fictional accounts used by automated tests; group=all: both;
    // group=core: the fictional accounts the selector shows first, one per job.
    const group = ['team', 'fixture', 'all', 'core'].includes(String(req.query.group)) ? String(req.query.group) : 'team';
    const { rows } = await pool.query(
      `SELECT id, name, email, role, department, title, is_head_of_department, demo_group
         FROM public.users WHERE is_demo = true AND is_active = true AND ($1 = 'all' OR demo_group = $1 OR ($1 = 'core' AND demo_group = 'fixture' AND id = ANY($2)))
        ORDER BY demo_group, array_position($2::text[], id::text), id`,
      [group, CORE_DEMO_ACCOUNTS]
    );
    res.json({
      accounts: rows.map(r => ({
        id: r.id,
        name: r.name,
        role: r.role,
        department: r.department || '',
        title: r.title || '',
        isHead: r.is_head_of_department,
        group: r.demo_group || 'fixture',
        core: CORE_DEMO_ACCOUNTS.includes(r.id),
        destination: getDestination(r),
      })),
    });
  } catch (err) {
    console.error('/api/demo/accounts error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/login', async (req: Request, res: Response) => {
  if (!demoAllowedFor(req)) return res.status(404).json({ error: 'Not found' });
  const pool: Pool = req.app.locals.pool;
  const accountId = req.body?.accountId;
  if (typeof accountId !== 'string' || !accountId) return res.status(400).json({ error: 'accountId is required' });

  try {
    const { rows } = await pool.query(
      'SELECT * FROM public.users WHERE id = $1 AND is_demo = true AND is_active = true',
      [accountId]
    );
    const user = rows[0];
    if (!user) return res.status(404).json({ error: 'Demo account not found' });

    // Switching accounts: end the previous session first so its refresh token can never be replayed.
    const previous = req.cookies?.[REFRESH_COOKIE];
    if (previous) {
      await pool.query('UPDATE public.refresh_tokens SET revoked_at = NOW() WHERE token_hash = $1 AND revoked_at IS NULL', [hashRefreshToken(previous)]);
    }
    clearAuthCookies(res);
    await startSession(pool, res, user);
    logAudit(pool, { actorId: user.id, actorName: user.name, action: 'demo_login_success', entity: 'Auth', entityRef: user.name, entityId: user.id });

    res.json({
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        department: user.department || '',
        mustChangePassword: false,
        destination: getDestination(user),
      },
    });
  } catch (err) {
    console.error('/api/demo/login error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
