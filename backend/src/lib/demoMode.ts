// Local demo mode gate. Demo login is a developer convenience (one-click sign-in as a seeded fictional account),
// so it must be impossible to switch on by accident in a real deployment. It is enabled ONLY when ALL hold:
//   1. ENABLE_DEMO_LOGIN is exactly 'yes-local-demo'  (an explicit, unguessable-by-accident flag)
//   2. NODE_ENV is not 'production'
//   3. DATABASE_URL points at a loopback host
//   4. the database name ends in _local or _demo      (a dedicated database, never igt_os / a shared one)
// and, per request, the caller is on loopback with a loopback Host header and no proxy headers.
// Never rely on NODE_ENV alone, and never trust anything the client sends.
import type { Request } from 'express';

export const DEMO_FLAG_VALUE = 'yes-local-demo';
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const LOOPBACK_ADDRS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const DEMO_DB_NAME = /(_local|_demo)$/;

export function demoModeProblems(env: NodeJS.ProcessEnv = process.env): string[] {
  const problems: string[] = [];
  if (env.ENABLE_DEMO_LOGIN !== DEMO_FLAG_VALUE) problems.push(`ENABLE_DEMO_LOGIN must be '${DEMO_FLAG_VALUE}'`);
  if (env.NODE_ENV === 'production') problems.push('NODE_ENV is production');
  let url: URL | null = null;
  try { url = new URL(env.DATABASE_URL || ''); } catch { /* handled below */ }
  if (!url) problems.push('DATABASE_URL is missing or unparsable');
  else {
    if (!LOOPBACK_HOSTS.has(url.hostname)) problems.push('DATABASE_URL host is not loopback');
    if (!DEMO_DB_NAME.test(decodeURIComponent(url.pathname.replace(/^\//, '')))) problems.push('database name must end in _local or _demo');
  }
  return problems;
}

export const demoModeEnabled = (env: NodeJS.ProcessEnv = process.env) => demoModeProblems(env).length === 0;

export function isLoopbackRequest(req: Request): boolean {
  if (req.headers['x-forwarded-for'] || req.headers['x-forwarded-host'] || req.headers['forwarded']) return false;
  if (!LOOPBACK_ADDRS.has(req.socket.remoteAddress || '')) return false;
  const host = (req.headers.host || '').replace(/:\d+$/, '');
  return LOOPBACK_HOSTS.has(host);
}

export const demoAllowedFor = (req: Request) => demoModeEnabled() && isLoopbackRequest(req);

// The accounts offered first in the demo selector: one clear example per job. All are fictional seeded people (demo-seed.ts).
export const CORE_DEMO_ACCOUNTS = ['demo-01', 'demo-20', 'demo-02', 'demo-17', 'demo-21', 'demo-09', 'demo-10', 'demo-05', 'demo-07', 'demo-11', 'demo-12', 'demo-14', 'demo-18', 'demo-19'];
