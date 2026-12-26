import type { Response } from 'express';
import type { Pool } from 'pg';
import { signAccessToken, generateRefreshToken, setAuthCookies } from './tokens';

// Issues the cookie session (short-lived access JWT + DB-backed refresh token) for an authenticated user row.
// Shared by POST /api/login and POST /api/demo/login so both produce identical sessions.
export async function startSession(
  pool: Pool,
  res: Response,
  user: { id: string; email: string; role: string; department?: string | null; name?: string | null; token_version?: number | null }
): Promise<void> {
  const accessToken = signAccessToken({
    id: user.id,
    email: user.email,
    role: user.role,
    department: user.department || '',
    name: user.name || '',
    tv: user.token_version ?? 0,
  });
  const { token: refreshToken, hash, expiresAt } = generateRefreshToken();
  await pool.query('INSERT INTO public.refresh_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)', [user.id, hash, expiresAt]);
  // Opportunistic housekeeping so this table doesn't grow unbounded with dead rows.
  pool.query(
    "DELETE FROM public.refresh_tokens WHERE user_id = $1 AND (revoked_at < NOW() - interval '1 hour' OR expires_at < NOW())",
    [user.id]
  ).catch(err => console.error('Failed to prune old refresh tokens:', err));
  setAuthCookies(res, accessToken, refreshToken);
}
