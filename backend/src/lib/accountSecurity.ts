// Account security primitives shared by the admin routes, the invitation routes and the auth middleware.
//  - invitation tokens: 256-bit random, stored as SHA-256 only, expiring, single use, superseded on resend
//  - session revocation: bump users.token_version (kills every access token on the next request) + revoke refresh tokens
import crypto from 'crypto';
import type { Pool, PoolClient } from 'pg';

type Db = Pool | PoolClient;
export type InvitePurpose = 'invite' | 'reset';
export const INVITE_TTL_HOURS: Record<InvitePurpose, number> = { invite: 72, reset: 24 };

export const hashInviteToken = (raw: string) => crypto.createHash('sha256').update(raw).digest('hex');

// The link carries the token in the URL FRAGMENT: fragments are never sent to servers, proxies or logs, and not in Referer headers.
export function setupUrl(rawToken: string): string {
  const base = (process.env.INVITE_BASE_URL || (process.env.FRONTEND_URL || 'http://localhost:3000').split(',')[0]).trim().replace(/\/$/, '');
  return `${base}/accept-invite#token=${encodeURIComponent(rawToken)}`;
}

// Supersedes every unused link for the user, then issues a new one. Returns the raw token ONCE (only the hash is stored).
export async function issueInvitation(db: Db, userId: string, purpose: InvitePurpose, createdBy: string | null) {
  await db.query('UPDATE public.user_invitations SET revoked_at = now() WHERE user_id = $1 AND used_at IS NULL AND revoked_at IS NULL', [userId]);
  const raw = crypto.randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + INVITE_TTL_HOURS[purpose] * 3600e3);
  await db.query(
    'INSERT INTO public.user_invitations (user_id, token_hash, purpose, expires_at, created_by) VALUES ($1, $2, $3, $4, $5)',
    [userId, hashInviteToken(raw), purpose, expiresAt, createdBy]
  );
  return { setupUrl: setupUrl(raw), expiresAt: expiresAt.toISOString(), purpose };
}

// Immediate revocation: access tokens carry the version they were minted with and are rejected as soon as it moves.
export async function revokeUserSessions(db: Db, userId: string): Promise<void> {
  await db.query('UPDATE public.users SET token_version = token_version + 1 WHERE id = $1', [userId]);
  await db.query('UPDATE public.refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [userId]);
}

// A password hash value that bcrypt can never match: the account has no usable credential until a setup link is used.
export const NO_CREDENTIAL = 'NO-CREDENTIAL-SETUP-LINK-REQUIRED';
