import express, { Request, Response } from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import dotenv from 'dotenv';
import bcrypt from 'bcrypt';
import { Pool, types } from 'pg';

// node-postgres parses DATE columns into a JS Date at local midnight by default,
// which silently shifts the calendar date when re-serialized via toISOString() on
// a server whose local timezone is ahead of UTC (e.g. IST). Returning the raw
// 'YYYY-MM-DD' string instead avoids that entirely — callers do their own
// date/time composition (see tasks.ts's serializeTask).
types.setTypeParser(1082, (val) => val);

import userRoutes from './routes/users';
import taskRoutes from './routes/tasks';
import loopTaskRoutes from './routes/loopTasks';
import notificationRoutes from './routes/notifications';
import clientRoutes from './routes/clients';
import campaignRoutes from './routes/campaigns';
import analyticsRoutes from './routes/analytics';
import healthRoutes from './routes/health';
import timeLogsRoutes from './routes/time_logs';
import attendanceRoutes from './routes/attendance';
import leaveRoutes from './routes/leave';
import hrRoutes from './routes/hr';
import ownershipRoutes from './routes/ownership';
import accessRegisterRoutes from './routes/accessRegister';
import offboardingRoutes from './routes/offboarding';
import timesheetRoutes from './routes/timesheets';
import expenseRoutes from './routes/expenses';
import recruitmentRoutes from './routes/recruitment';
import githubWebhookRoutes from './routes/githubWebhook';
import githubDataRoutes from './routes/githubData';
import instagramAuthRoutes from './routes/instagramAuth';
import youtubeAuthRoutes from './routes/youtubeAuth';
import socialSyncRoutes from './routes/socialSync';
import agencyMetricsRoutes from './routes/agencyMetrics';
import pageAccessRoutes from './routes/pageAccess';
import architectureDocsRoutes from './routes/architectureDocs';
import auditLogRoutes from './routes/auditLog';
import meetingsRoutes from './routes/meetings';
import meetingInboxRoutes, { accept } from './routes/meetingInbox';
import googleAuthRoutes from './routes/googleAuth';
import appSecretsRoutes from './routes/appSecrets';
import commandCenterRoutes from './routes/commandCenter';
import cortexRoutes from './routes/cortex';
import deliveryRoutes from './routes/delivery';
import projectsRoutes from './routes/projects';
import projectStageRoutes from './routes/projectStages';
import contentRoutes from './routes/content';
import integrationsRoutes from './routes/integrations';
import connectionRoutes from './routes/connections';
import { interaction } from './lib/discordCommands';
import reportsRoutes from './routes/reports';
import demoAuthRoutes from './routes/demoAuth';
import invitationRoutes from './routes/invitations';
import loginHeroRoute, { heroCache, buildPrompt, fallbacks, resolveRoleKey } from './routes/loginHero.route';
import authRoutes from './routes/auth';
import approvalRoutes, { decide } from './routes/approvals';
import accessRequestRoutes from './routes/accessRequests';
import decisionRoutes from './routes/decisions';
import knowledgeRoutes from './routes/knowledge';
import adFundsRoutes from './routes/adFunds';
import salesRoutes from './routes/sales';
import financeRoutes from './routes/finance';
import vendorPaymentRoutes from './routes/vendorPayments';
import dailyReportRoutes from './routes/dailyReports';
import commitmentRoutes from './routes/commitments';
import { requireAuth, requirePageAccess, requireRole } from './middleware/auth';
import { logAudit } from './lib/auditLog';
import { startSession } from './lib/session';
import { BUSINESS_TZ } from './lib/businessDate';
import { getDestination } from './lib/destination';
import { dbSsl } from './lib/dbSsl';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 4000;

// Compared against when there is no usable password, so every failed sign-in costs the same time.
const DUMMY_HASH = bcrypt.hashSync('no-such-account', 12);

// Coarse UA parsing for the audit log's Device column — good enough to distinguish
// "Chrome / Windows" from "Safari / iOS" without pulling in a UA-parsing dependency.
function parseDevice(userAgent: string | undefined): string {
  const ua = userAgent || '';
  let browser = 'Unknown';
  if (/edg\//i.test(ua)) browser = 'Edge';
  else if (/chrome\//i.test(ua)) browser = 'Chrome';
  else if (/firefox\//i.test(ua)) browser = 'Firefox';
  else if (/safari\//i.test(ua)) browser = 'Safari';

  let os = 'Unknown';
  if (/windows/i.test(ua)) os = 'Windows';
  else if (/mac os|macintosh/i.test(ua)) os = 'MacOS';
  else if (/android/i.test(ua)) os = 'Android';
  else if (/iphone|ipad|ios/i.test(ua)) os = 'iOS';
  else if (/linux/i.test(ua)) os = 'Linux';

  return `${browser} / ${os}`;
}

function getClientIp(req: Request): string {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.length > 0) return xff.split(',')[0].trim();
  return req.socket.remoteAddress || req.ip || 'Unknown';
}

// Every login attempt (success, wrong password, lockout, unknown email) writes one row
// here — previously only a running failed_login_attempts counter existed on the user row,
// with no timestamped history at all, so "Failed Logins" / "Recent Critical Events" on the
// audit dashboard had nothing real to show.
function logAuthEvent(pool: Pool, req: Request, params: { actorId: string | null; actorName: string; action: string; reason?: string }) {
  logAudit(pool, {
    actorId: params.actorId,
    actorName: params.actorName,
    action: params.action,
    entity: 'Auth',
    entityRef: params.actorName,
    entityId: params.actorId,
    meta: { ip: getClientIp(req), device: parseDevice(req.headers['user-agent'] as string), reason: params.reason },
  });
}

// Disable ETags and force fresh API responses without 304 stale caching
app.set('etag', false);
app.disable('x-powered-by');
// This server only answers with data: nothing it sends may be run, framed or guessed to be another type.
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (process.env.NODE_ENV === 'production') res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  next();
});
app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  next();
});

// Setup CORS and JSON parsing. `credentials: true` + an explicit origin (rather than '*')
// is required for the browser to accept and send the HttpOnly auth cookies cross-origin.
const allowedOrigins = (process.env.FRONTEND_URL || 'http://localhost:3000').split(',').map(o => o.trim());
app.use(cors({
  origin: allowedOrigins,
  credentials: true,
}));
app.use(cookieParser());
// Must be mounted BEFORE express.json() below — the webhook needs the raw request
// body (as Express received it) to verify GitHub's HMAC signature; once express.json()
// has parsed it, the original bytes are gone.
app.use('/api/webhooks/github', express.raw({ type: 'application/json' }), githubWebhookRoutes);
// Discord signs the raw bytes too, and has no session: the signature is the sign-in (lib/discordCommands.ts).
app.post('/api/discord/interactions', express.raw({ type: () => true, limit: '64kb' }), (req, res) => {
  if (!app.locals.pool || !Buffer.isBuffer(req.body)) return res.status(404).json({ error: 'Not found' });
  interaction(app.locals.pool, req.body, req.headers['x-signature-ed25519'], req.headers['x-signature-timestamp']).then(r => res.status(r.status).json(r.body)).catch(e => { console.error('discord request failed:', e?.message); res.status(500).json({ error: 'Internal server error' }); });
});
// CSRF defence for cookie auth (cookies are SameSite=None in production, so a hostile site could otherwise fire
// body-less state-changing requests such as timer/start or logout with the victim's session). Browsers always send
// Origin on cross-origin unsafe requests: anything from an origin that is not our frontend is refused. Requests with no
// Origin (server-to-server, curl, tests) are not browser-borne CSRF and pass.
app.use('/api', (req, res, next) => {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    const origin = req.headers.origin;
    const fetchSite = req.headers['sec-fetch-site'];
    if ((origin && !allowedOrigins.includes(origin)) || (!origin && fetchSite === 'cross-site')) {
      return res.status(403).json({ error: 'Cross-site request blocked' });
    }
  }
  next();
});

// Default 100kb is too small for a pasted-in markdown architecture doc.
app.use(express.json({ limit: '2mb' }));

// Initialize PG Pool if DATABASE_URL is available
let pool: Pool | null = null;
if (process.env.DATABASE_URL) {
  pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: dbSsl(),
  });
  app.locals.pool = pool;
  // Every "today", week and month in SQL means the Indian business day, whatever clock the server runs on.
  pool.on('connect', c => { c.query(`SET TIME ZONE '${BUSINESS_TZ}'`).catch(err => console.error('Could not set the session time zone:', err)); });

  app.post('/api/login', async (req: Request, res: Response) => {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    if (!pool) {
      return res.status(500).json({ error: 'Database is not configured.' });
    }

    try {
      // 1. Fetch user from PostgreSQL
      const result = await pool.query('SELECT * FROM public.users WHERE email = $1', [String(email).toLowerCase()]);
      const user = result.rows[0];

      // 2. Always compare a password, even for an unknown address: the answer and its timing must not reveal who has an account.
      // An invited account holds a placeholder that no password matches, so it answers exactly like a wrong password.
      const hash = user && String(user.password_hash).startsWith('$2') ? user.password_hash : DUMMY_HASH;
      const isMatch = (await bcrypt.compare(String(password), hash)) && hash !== DUMMY_HASH;
      const locked = !!user?.locked_until && new Date(user.locked_until) > new Date();

      if (!isMatch) {
        if (user && !locked && user.is_active) {
          const attempts = (user.failed_login_attempts || 0) + 1;
          await pool.query(
            `UPDATE public.users SET failed_login_attempts = $1, locked_until = CASE WHEN $1 >= 5 THEN NOW() + INTERVAL '30 minutes' ELSE locked_until END WHERE id = $2`,
            [attempts, user.id]);
        }
        const reason = !user ? 'unknown_email' : locked ? 'locked_out' : user.account_status === 'invited' ? 'setup_pending' : !user.is_active ? 'account_disabled' : 'wrong_password';
        logAuthEvent(pool, req, { actorId: user?.id ?? null, actorName: user?.name ?? String(email).slice(0, 200), action: locked ? 'login_blocked' : 'login_failed', reason });
        return res.status(401).json({ error: 'Invalid email or password. Sign-in pauses for 30 minutes after 5 failed attempts.' });
      }

      // The right password was given, so the account's own state can be explained.
      if (!user.is_active) {
        logAuthEvent(pool, req, { actorId: user.id, actorName: user.name, action: 'login_blocked', reason: 'account_disabled' });
        return res.status(403).json({ error: 'Account is disabled. Please contact admin.' });
      }
      if (locked) {
        logAuthEvent(pool, req, { actorId: user.id, actorName: user.name, action: 'login_blocked', reason: 'locked_out' });
        return res.status(423).json({ error: 'Account locked due to multiple failed attempts. Try again later.' });
      }

      // 3. Password is correct, reset lockout counters
      await pool.query(
        "UPDATE public.users SET failed_login_attempts = 0, locked_until = NULL WHERE id = $1",
        [user.id]
      );
      logAuthEvent(pool, req, { actorId: user.id, actorName: user.name, action: 'login_success' });

      // 4. Issue the cookie session (HttpOnly access JWT + DB-backed refresh token) - see lib/session.ts.
      await startSession(pool, res, user);

      // 5. Determine canonical destination (shared with GET /api/users/me so a page
      // refresh mid-session redirects the same way a fresh login would).
      const destination = getDestination(user);

      // 6. Return user info only — the session itself now lives in the cookies set above.
      res.json({
        user: {
          id:                user.id,
          name:              user.name,
          email:             user.email,
          role:              user.role,
          department:        user.department || '',
          mustChangePassword: user.must_change_password,
          destination,
        }
      });

    } catch (err: any) {
      console.error(err);
      res.status(500).json({ error: 'Internal server error.' });
    }
  });

  // Test connection
  pool.query('SELECT NOW()', (err, res) => {
    if (err) {
      console.error('Error connecting to database:', err);
    } else {
      console.log('Database connected successfully at:', res.rows[0].now);
    }
  });
} else {
  console.log('Warning: DATABASE_URL not set in env variables. Database queries will not function.');
}

// Health check: actually round-trips to the database (a null-pool check proves nothing).
app.get('/api/health', async (req: Request, res: Response) => {
  let dbCheck: 'ok' | 'error' | 'not_configured' = 'not_configured';
  if (pool) {
    try { await pool.query('SELECT 1'); dbCheck = 'ok'; } catch { dbCheck = 'error'; }
  }
  res.status(dbCheck === 'error' ? 503 : 200).json({
    status: dbCheck === 'error' ? 'degraded' : 'ok',
    timestamp: new Date(),
    databaseConnected: dbCheck === 'ok',
    dbCheck,
  });
});

// Decisions made in the approvals inbox continue below in the route that owns the item, so this comes before all of them
app.post('/api/approvals/:kind/:id/decision', ...decide);
app.post('/api/meetings/:id/proposals/:pid/accept', ...accept); // goes on to the route that owns tasks, decisions or commitments
// Mount Loop 1 API routes
app.use('/api/users', userRoutes);
app.use('/api/tasks', taskRoutes);
app.use('/api/loop-tasks', loopTaskRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/clients', clientRoutes);
app.use('/api/campaigns', campaignRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/health', healthRoutes);
app.use('/api/time-logs', timeLogsRoutes);
app.use('/api/attendance', attendanceRoutes);
app.use('/api/leave-requests', leaveRoutes);
app.use('/api/hr', hrRoutes);
app.use('/api/ownership', ownershipRoutes);
app.use('/api/access-register', accessRegisterRoutes);
app.use('/api/offboarding', offboardingRoutes);
app.use('/api/approvals', approvalRoutes);
app.use('/api/access-requests', accessRequestRoutes);
app.use('/api/decisions', decisionRoutes);
app.use('/api/knowledge', knowledgeRoutes);
app.use('/api/ad-funds', adFundsRoutes);
app.use('/api/sales', salesRoutes);
app.use('/api/finance', financeRoutes);
app.use('/api/vendor-payments', vendorPaymentRoutes);
app.use('/api/daily-reports', dailyReportRoutes);
app.use('/api/commitments', commitmentRoutes);
app.use('/api/timesheets', timesheetRoutes);
app.use('/api/expenses', expenseRoutes);
app.use('/api/recruitment', recruitmentRoutes);
app.use('/api/github', requireAuth, requirePageAccess('/development', ['admin', 'ops'], ['development']), githubDataRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/auth/instagram', instagramAuthRoutes);
app.use('/api/auth/youtube', youtubeAuthRoutes);
app.use('/api/social', requireAuth, requirePageAccess('/social', ['admin', 'ops']), socialSyncRoutes);
app.use('/api/agency-metrics', agencyMetricsRoutes);
app.use('/api/page-access', pageAccessRoutes);
app.use('/api/architecture-docs', architectureDocsRoutes);
app.use('/api/audit-log', auditLogRoutes);
app.use('/api/meetings', meetingInboxRoutes);
app.use('/api/meetings', meetingsRoutes);
app.use('/api/google', googleAuthRoutes);
app.use('/api/app-secrets', appSecretsRoutes);
app.use('/api/command-center', commandCenterRoutes);
app.use('/api/cortex', cortexRoutes);
app.use('/api/delivery', deliveryRoutes);
app.use('/api/projects', projectStageRoutes); // before projects: /stages/open must not be read as a project id
app.use('/api/projects', projectsRoutes);
app.use('/api/content', contentRoutes);
app.use('/api/integrations', integrationsRoutes);
app.use('/api/connections', connectionRoutes);
app.use('/api/reports', reportsRoutes);
app.use('/api/invitations', invitationRoutes); // PUBLIC: the single-use link is the credential (generic 404, rate-limited)
app.use('/api/demo', demoAuthRoutes); // 404 unless verified local demo mode (lib/demoMode.ts)

// Public — no auth required (login page hero). At most 20 paid provider calls/day in total.
const publicHeroCalls = { day: '', n: 0 };
app.get('/api/ai/login-hero-public', async (req: Request, res: Response) => {
  // roleKey is attacker-controlled on this unauthenticated route: allow-list it so it cannot
  // fan out into unbounded cache keys / paid OpenAI calls, and cap provider calls per day.
  const requested = String(req.query.roleKey || 'leadership');
  const roleKey = Object.prototype.hasOwnProperty.call(fallbacks, requested) ? requested : 'leadership';
  const today = new Date();
  const dateKey = today.toISOString().split('T')[0];
  const cacheKey = `${dateKey}_${roleKey}`;

  if (heroCache.has(cacheKey)) {
    return res.json({ success: true, data: heroCache.get(cacheKey)!, error: null });
  }

  const day = today.toLocaleDateString('en-IN', { weekday: 'long' });
  const date = today.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });

  if (publicHeroCalls.day !== dateKey) { publicHeroCalls.day = dateKey; publicHeroCalls.n = 0; }
  if (!process.env.OPENAI_API_KEY || publicHeroCalls.n >= 20) {
    return res.json({ success: true, data: fallbacks[roleKey], error: null });
  }
  publicHeroCalls.n++;

  try {
    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${process.env.OPENAI_API_KEY}`,
      },
      body: JSON.stringify({
        model: 'gpt-4o',
        max_tokens: 380,
        temperature: 0.85,
        messages: [
          { role: 'system', content: 'Generate role-specific daily content for IGT OS. Return only valid JSON.' },
          { role: 'user', content: buildPrompt(roleKey, day, date) },
        ],
      }),
    });

    const data: any = await response.json();
    const raw = data.choices?.[0]?.message?.content || '';
    const parsed = JSON.parse(raw.replace(/```json|```/g, '').trim());

    heroCache.set(cacheKey, parsed);
    return res.json({ success: true, data: parsed, error: null });
  } catch (err) {
    return res.json({ success: true, data: fallbacks[roleKey] || fallbacks.leadership, error: null });
  }
});

// Private - auth required
app.use('/api/ai/login-hero', requireAuth, loginHeroRoute);


app.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
});
