import { randomUUID } from 'crypto';
import { Router, Request, Response } from 'express';
import { Pool } from 'pg';
import { logAudit } from '../lib/auditLog';
import { requireAuth } from '../middleware/auth';
import { AI_TICKET_TTL_SEC, signAiTicket } from '../lib/tokens';
import { authenticateAiCaller, AiAuthError } from '../lib/aiTicket';
import {
  REFRESH_COOKIE,
  clearAuthCookies,
  generateRefreshToken,
  hashRefreshToken,
  setAccessCookie,
  setAuthCookies,
  signAccessToken,
} from '../lib/tokens';

const router = Router();

// A just-rotated refresh token may still obtain an access token for this long, so two tabs refreshing with the
// same cookie do not log each other out. Only a token that was ROTATED (replaced_by set) qualifies.
const ROTATION_GRACE_MS = 15 * 1000;
const MAX_CHAIN_HOPS = 5;

// POST /api/auth/refresh — reads the HttpOnly refresh cookie, checks it against
// public.refresh_tokens, and rotates it: the old row is revoked and a brand new
// access + refresh cookie pair is issued. Rotation means a stolen refresh token is
// only ever usable once before the legitimate client's next refresh invalidates it.
router.post('/refresh', async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  if (!pool) return res.status(500).json({ error: 'Database not configured' });

  const presented = req.cookies?.[REFRESH_COOKIE];
  if (!presented) return res.status(401).json({ error: 'No refresh token' });

  try {
    const select = `SELECT rt.id, rt.user_id, rt.revoked_at, rt.replaced_by, u.email, u.role, u.department, u.name, u.is_active, u.token_version
       FROM public.refresh_tokens rt
       JOIN public.users u ON u.id = rt.user_id`;
    let row = (await pool.query(`${select} WHERE rt.token_hash = $1 AND rt.expires_at > NOW()`, [hashRefreshToken(presented)])).rows[0];
    const reject = () => {
      clearAuthCookies(res);
      return res.status(401).json({ error: 'Invalid or expired refresh token' });
    };
    if (!row) return reject();

    const issueAccess = (r: any) => signAccessToken({
      id: r.user_id,
      email: r.email,
      role: r.role,
      department: r.department || '',
      name: r.name || '',
      tv: r.token_version ?? 0,
    });

    if (!row.revoked_at && !row.is_active) {
      clearAuthCookies(res);
      return res.status(403).json({ error: 'Account is disabled' });
    }

    if (!row.revoked_at) {
      // Rotate in one statement: only the request that actually revokes the live row creates its successor.
      const { token: newRefreshToken, hash: newHash, expiresAt } = generateRefreshToken();
      const newId = randomUUID();
      const rotated = await pool.query(
        `WITH fresh AS (
           INSERT INTO public.refresh_tokens (id, user_id, token_hash, expires_at)
           SELECT $1::uuid, rt.user_id, $2, $3 FROM public.refresh_tokens rt WHERE rt.id = $4 AND rt.revoked_at IS NULL FOR UPDATE
           RETURNING id
         )
         UPDATE public.refresh_tokens SET revoked_at = NOW(), replaced_by = fresh.id FROM fresh
         WHERE refresh_tokens.id = $4 RETURNING refresh_tokens.id`,
        [newId, newHash, expiresAt, row.id]
      );
      if (rotated.rows.length > 0) {
        setAuthCookies(res, issueAccess(row), newRefreshToken);
        return res.json({ success: true });
      }
      // Another request rotated it first: fall through to the grace path with the current row.
      row = (await pool.query(`${select} WHERE rt.id = $1`, [row.id])).rows[0];
      if (!row) return reject();
    }

    // Grace path. Follow the chain to a live successor; anything revoked by logout/disable has none.
    // Only a new ACCESS cookie is set: the winning request already stored the new refresh cookie, and
    // overwriting it here could leave the browser holding a dead one.
    if (!row.replaced_by || Date.now() - new Date(row.revoked_at).getTime() > ROTATION_GRACE_MS) return reject();
    for (let hops = 0; row?.revoked_at && row.replaced_by && hops < MAX_CHAIN_HOPS; hops++) {
      row = (await pool.query(`${select} WHERE rt.id = $1 AND rt.expires_at > NOW()`, [row.replaced_by])).rows[0];
    }
    if (!row || row.revoked_at || !row.is_active) return reject();
    setAccessCookie(res, issueAccess(row));
    res.json({ success: true });
  } catch (err) {
    console.error('/api/auth/refresh error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// POST /api/auth/logout — revokes the current refresh token (if any) so it can't be
// replayed, then clears both cookies. Best-effort: a missing/already-invalid cookie
// still results in a clean logout from the browser's point of view.
router.post('/logout', async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  const presented = req.cookies?.[REFRESH_COOKIE];

  try {
    if (pool && presented) {
      const presentedHash = hashRefreshToken(presented);
      const result = await pool.query(
        `UPDATE public.refresh_tokens SET revoked_at = NOW()
         WHERE token_hash = $1 AND revoked_at IS NULL
         RETURNING user_id`,
        [presentedHash]
      );
      if (result.rows.length > 0) {
        const userRow = await pool.query('SELECT name FROM public.users WHERE id = $1', [result.rows[0].user_id]);
        logAudit(pool, {
          actorId: result.rows[0].user_id,
          actorName: userRow.rows[0]?.name || result.rows[0].user_id,
          action: 'logout',
          entity: 'Auth',
          entityRef: userRow.rows[0]?.name || result.rows[0].user_id,
        });
      }
    }
  } catch (err) {
    console.error('/api/auth/logout error:', err);
  }

  clearAuthCookies(res);
  res.json({ success: true });
});

// POST /api/auth/ai-ticket - cookie-authenticated; mints a 5-minute ticket for the Next.js AI routes.
router.post('/ai-ticket', requireAuth, (req: Request, res: Response) => {
  res.json({ ticket: signAiTicket(req.user.id), expiresInSec: AI_TICKET_TTL_SEC });
});

// GET /api/auth/ai-ticket/verify - called server-to-server by the Next.js AI routes with the ticket as Bearer.
// Confirms the ticket, that the account is still active, and applies the per-user rate limit.
router.get('/ai-ticket/verify', async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  try {
    const caller = await authenticateAiCaller(pool, req.headers.authorization);
    res.json({ ok: true, userId: caller.id, role: caller.role });
  } catch (err) {
    if (err instanceof AiAuthError) return res.status(err.status).json({ error: err.message });
    console.error('/api/auth/ai-ticket/verify error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
