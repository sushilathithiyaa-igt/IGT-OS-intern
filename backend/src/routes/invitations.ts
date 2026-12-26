import { Router, Request, Response } from 'express';
import { Pool } from 'pg';
import bcrypt from 'bcrypt';
import { validatePassword } from '../lib/passwordPolicy';
import { hashInviteToken, revokeUserSessions } from '../lib/accountSecurity';
import { logAudit } from '../lib/auditLog';

// PUBLIC routes (no session exists yet): the unguessable single-use link IS the credential. They answer one generic 404 for any
// unknown, used, revoked or expired link, and are rate-limited per client address.
const router = Router();
const attempts = new Map<string, { n: number; reset: number }>();
const LIMIT = Number(process.env.INVITE_RATE_LIMIT) || 30, WINDOW_MS = 10 * 60 * 1000; // per client address; INVITE_RATE_LIMIT overrides (local test runs)
const limited = (req: Request) => {
  const k = req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const a = attempts.get(k);
  if (!a || a.reset < now) { attempts.set(k, { n: 1, reset: now + WINDOW_MS }); return false; }
  return ++a.n > LIMIT;
};
const INVALID = { valid: false, error: 'This link is invalid or has expired. Ask an administrator for a new one.' };
const maskEmail = (e: string) => e.replace(/^(.).*(@.*)$/, '$1***$2');

const FIND = `SELECT i.id, i.user_id, i.purpose, i.expires_at, u.name, u.email, u.account_status
              FROM public.user_invitations i JOIN public.users u ON u.id = i.user_id
              WHERE i.token_hash = $1 AND i.used_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()`;

router.post('/validate', async (req: Request, res: Response) => {
  if (limited(req)) return res.status(429).json({ error: 'Too many attempts. Try again later.' });
  const pool: Pool = req.app.locals.pool;
  const token = req.body?.token;
  if (typeof token !== 'string' || token.length < 20 || token.length > 200) return res.status(404).json(INVALID);
  try {
    const r = (await pool.query(FIND, [hashInviteToken(token)])).rows[0];
    if (!r) return res.status(404).json(INVALID);
    res.json({ valid: true, purpose: r.purpose, name: r.name, email: maskEmail(r.email), expiresAt: r.expires_at });
  } catch (e) { console.error('invitation validate error:', e); res.status(500).json({ error: 'Internal server error' }); }
});

router.post('/accept', async (req: Request, res: Response) => {
  if (limited(req)) return res.status(429).json({ error: 'Too many attempts. Try again later.' });
  const pool: Pool = req.app.locals.pool;
  const { token, password } = req.body || {};
  if (typeof token !== 'string' || token.length < 20 || token.length > 200) return res.status(404).json(INVALID);
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    // Lock the link row so two simultaneous requests cannot both consume it.
    const inv = (await db.query(`${FIND} FOR UPDATE OF i`, [hashInviteToken(token)])).rows[0];
    if (!inv) { await db.query('ROLLBACK'); return res.status(404).json(INVALID); }
    const policy = validatePassword(password, inv.email);
    if (policy) { await db.query('ROLLBACK'); return res.status(400).json({ error: policy }); }
    const hash = await bcrypt.hash(password, 12);
    await db.query(
      `UPDATE public.users SET password_hash = $1, must_change_password = false, is_active = true, account_status = 'active', failed_login_attempts = 0, locked_until = NULL WHERE id = $2`,
      [hash, inv.user_id]
    );
    await db.query('UPDATE public.user_invitations SET used_at = now() WHERE id = $1', [inv.id]);
    await db.query('UPDATE public.user_invitations SET revoked_at = now() WHERE user_id = $1 AND used_at IS NULL AND revoked_at IS NULL', [inv.user_id]);
    await revokeUserSessions(db, inv.user_id);
    await db.query('COMMIT');
    logAudit(pool, { actorId: inv.user_id, actorName: inv.name, action: 'invitation_accepted', entity: 'Employee', entityRef: inv.name, entityId: inv.user_id, meta: { purpose: inv.purpose } });
    res.json({ ok: true });
  } catch (e) {
    await db.query('ROLLBACK').catch(() => {});
    console.error('invitation accept error:', e);
    res.status(500).json({ error: 'Internal server error' });
  } finally { db.release(); }
});

export default router;
