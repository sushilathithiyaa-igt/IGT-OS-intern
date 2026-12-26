import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { Pool } from 'pg';
import { ACCESS_COOKIE, verifyAccessToken } from '../lib/tokens';

// Extend Express Request to include user
declare global {
  namespace Express {
    interface Request {
      user?: any;
    }
  }
}

// Cookie is the primary transport now; the Authorization header fallback stays only for
// non-browser callers (scripts/tools hitting the API directly) that can't hold cookies.
// Every request re-checks the account in the database: a disabled account, or a token minted before the user's
// token_version was bumped (disable, password reset, role/department change), is rejected IMMEDIATELY rather than
// after the 15-minute access-token lifetime. Role and department come from the database row, not from the token.
export const requireAuth = async (req: Request, res: Response, next: NextFunction) => {
  const token = req.cookies?.[ACCESS_COOKIE] || req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Unauthorized' });

  let payload;
  try {
    payload = verifyAccessToken(token);
  } catch (err) {
    if (err instanceof jwt.TokenExpiredError) {
      return res.status(401).json({ error: 'Invalid token', code: 'TOKEN_EXPIRED' });
    }
    return res.status(401).json({ error: 'Invalid token' });
  }

  const pool: Pool | undefined = req.app.locals.pool;
  if (!pool) return res.status(500).json({ error: 'Database not configured' });
  try {
    const r = await pool.query('SELECT id, email, name, role, department, is_active, token_version, is_head_of_department, demo_group FROM public.users WHERE id = $1', [payload.id]);
    const u = r.rows[0];
    if (!u || !u.is_active) return res.status(401).json({ error: 'Account is not active', code: 'ACCOUNT_DISABLED' });
    if ((payload.tv ?? 0) !== u.token_version) return res.status(401).json({ error: 'Session was revoked. Please sign in again.', code: 'SESSION_REVOKED' });
    req.user = { ...payload, role: u.role, department: u.department || '', name: u.name || '', email: u.email, isHead: u.is_head_of_department, demoGroup: u.demo_group };
    next();
  } catch (err) {
    console.error('requireAuth lookup failed:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
};

export const requireRole = (...roles: string[]) => {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) return res.status(403).json({ error: 'Forbidden' });
    // super_admin is a strict superset of admin — any route open to 'admin' is open to
    // super_admin too, without needing every call site updated to list both roles.
    const allowed = roles.includes(req.user.role) || (req.user.role === 'super_admin' && roles.includes('admin'));
    if (!allowed) return res.status(403).json({ error: 'Forbidden' });
    next();
  };
};

// For rules that are not a plain role list (Finance and HR are departments): see lib/access.ts.
export const requireAccess = (allowed: (user: any) => boolean) => (req: Request, res: Response, next: NextFunction) =>
  req.user && allowed(req.user) ? next() : res.status(403).json({ error: 'Forbidden' });

// Gates a route behind a specific frontend page: roles in defaultRoles already have
// access to that page by default (matches the client-side guard in (app)/layout.tsx),
// as does everyone in defaultDepartments; everyone else needs an explicit admin-granted row in public.page_access.
export const requirePageAccess = (pagePath: string, defaultRoles: string[], defaultDepartments: string[] = []) => {
  return async (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
    if (defaultRoles.includes(req.user.role)) return next();
    if (req.user.role === 'super_admin' && defaultRoles.includes('admin')) return next();
    if (req.user.role !== 'viewer' && defaultDepartments.includes(req.user.department)) return next();

    const pool: Pool = req.app.locals.pool;
    if (!pool) return res.status(500).json({ error: 'Database not configured' });

    try {
      const result = await pool.query(
        'SELECT 1 FROM public.page_access WHERE user_id = $1 AND page_path = $2',
        [req.user.id, pagePath]
      );
      if (result.rows.length === 0) {
        return res.status(403).json({ error: 'You do not have access to this page' });
      }
      next();
    } catch (error) {
      console.error('Error checking page access:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  };
};
