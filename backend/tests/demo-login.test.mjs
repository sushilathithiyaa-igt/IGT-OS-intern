// Demo one-click login: works ONLY in verified local demo mode, establishes a real cookie session, and is
// rejected server-side in every other configuration. Run with the backend started in demo mode (see docs/igt-os/DEMO_MODE.md).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import pg from 'pg';

const API = process.env.API_URL || 'http://localhost:4000';
if (/railway|prod/i.test(API)) throw new Error('Refusing to run against a non-local API');
const ORIGIN = { Origin: process.env.FRONTEND_ORIGIN || 'http://localhost:3000' };

const j = async (res) => { try { return await res.json(); } catch { return null; } };
const cookiesOf = (res) => res.headers.getSetCookie().map((c) => c.split(';')[0]).filter((c) => !/=$/.test(c));
const jar = (cookies) => cookies.join('; ');

async function demoLogin(accountId, cookie = '') {
  const res = await fetch(`${API}/api/demo/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...ORIGIN, ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify({ accountId }) });
  return { res, body: await j(res), cookies: cookiesOf(res) };
}

let accounts = [];
before(async () => {
  const res = await fetch(`${API}/api/demo/accounts?group=fixture`);
  assert.equal(res.status, 200, 'backend must be running in local demo mode for these tests');
  accounts = (await res.json()).accounts;
});

test('status reports enabled in verified local demo mode', async () => {
  const body = await j(await fetch(`${API}/api/demo/status`));
  assert.deepEqual(body, { enabled: true });
});

test('accounts: 16+ seeded demo accounts, no secrets, each with a destination', () => {
  assert.ok(accounts.length >= 16, `only ${accounts.length} demo accounts`);
  for (const a of accounts) {
    assert.deepEqual(Object.keys(a).sort(), ['core', 'department', 'destination', 'group', 'id', 'isHead', 'name', 'role', 'title']);
    assert.equal(a.group, 'fixture');
    assert.equal(typeof a.core, 'boolean'); // one of the fourteen role accounts shown first
    assert.match(a.destination, /^\/[a-z]/);
  }
  const roles = new Set(accounts.map((a) => a.role));
  assert.ok(['admin', 'ops', 'team'].every((r) => roles.has(r)), 'admin, ops and team roles all represented');
});

test('every demo account signs in once, gets a real session, and lands on its own workspace', async () => {
  for (const a of accounts) {
    const { res, body, cookies } = await demoLogin(a.id);
    assert.equal(res.status, 200, a.name);
    assert.equal(body.user.id, a.id);
    assert.equal(body.user.destination, a.destination);
    assert.ok(!JSON.stringify(body).match(/hash|token|"password"/i), 'no credential material in response');
    assert.ok(cookies.length === 2, 'access + refresh cookies');
    const me = await j(await fetch(`${API}/api/users/me`, { headers: { Cookie: jar(cookies) } }));
    assert.equal(me.id, a.id, 'session resolves to the selected account');
    assert.equal(me.role, a.role);
  }
});

test('switching accounts revokes the previous session (no cross-account leakage)', async () => {
  const [a, b] = [accounts.find((x) => x.role === 'admin'), accounts.find((x) => x.role === 'team')];
  const first = await demoLogin(a.id);
  const second = await demoLogin(b.id, jar(first.cookies));
  const meB = await j(await fetch(`${API}/api/users/me`, { headers: { Cookie: jar(second.cookies) } }));
  assert.equal(meB.id, b.id);
  // The first account's refresh token must no longer mint a session.
  const refresh = await fetch(`${API}/api/auth/refresh`, { method: 'POST', headers: { ...ORIGIN, Cookie: jar(first.cookies) } });
  assert.equal(refresh.status, 401);
  // A team member must not reach admin-only data.
  const audit = await fetch(`${API}/api/audit-log`, { headers: { Cookie: jar(second.cookies) } });
  assert.ok([401, 403].includes(audit.status));
});

test('only controlled demo accounts can be selected', async () => {
  for (const id of ['101', '102', 'nope', '', null, { $ne: 1 }]) {
    const { res, cookies } = await demoLogin(id);
    assert.ok([400, 404].includes(res.status), `id ${JSON.stringify(id)} -> ${res.status}`);
    assert.equal(cookies.length, 0, 'no cookies for a rejected selection');
  }
});

test('demo accounts cannot use the normal password form (no usable password exists)', async (t) => {
  if (!process.env.DATABASE_URL) return t.skip('DATABASE_URL not set');
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const { rows } = await pool.query('SELECT email, password_hash FROM public.users WHERE id = $1', [accounts[0].id]);
    assert.ok(!rows[0].password_hash.startsWith('$2'), 'demo accounts must not carry a bcrypt hash');
    for (const pw of ['password', 'demo', 'Demo1234567', rows[0].email]) {
      const res = await fetch(`${API}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...ORIGIN }, body: JSON.stringify({ email: rows[0].email, password: pw }) });
      assert.ok([401, 423].includes(res.status), `status ${res.status}`); // 423 = normal lockout after repeated failures
    }
  } finally {
    await pool.query('UPDATE public.users SET failed_login_attempts = 0, locked_until = NULL WHERE id = $1', [accounts[0].id]);
    await pool.end();
  }
});

test('proxied / non-loopback host requests are refused even in demo mode', async () => {
  const res = await fetch(`${API}/api/demo/accounts?group=fixture`, { headers: { 'X-Forwarded-For': '203.0.113.9' } });
  assert.equal(res.status, 404);
  // fetch cannot override Host, so use a raw request with a non-loopback Host header.
  const u = new URL(API);
  const status = await new Promise((resolve, reject) => {
    const r = http.request({ host: u.hostname, port: u.port, path: '/api/demo/accounts?group=fixture', headers: { Host: 'igt.example.com' } }, (res) => { res.resume(); resolve(res.statusCode); });
    r.on('error', reject); r.end();
  });
  assert.equal(status, 404);
});

// ---- configurations that must NOT enable demo login (separate backend processes on port 4101) ----
const PORT = Number(process.env.TEST_SIDE_PORT) || 4101; // TEST_SIDE_PORT lets two runs share a machine
const base = { ...process.env, PORT: String(PORT), JWT_SECRET: 'x'.repeat(48), FRONTEND_URL: 'http://localhost:3000' };
base.ENABLE_DEMO_LOGIN = ''; // present-but-empty so the child's own dotenv.config() cannot re-enable it from backend/.env
const GOOD_DB = 'postgres://localhost:5432/igt_os_local';
const cases = {
  'flag not set': { DATABASE_URL: GOOD_DB },
  'flag set but NODE_ENV=production': { DATABASE_URL: GOOD_DB, ENABLE_DEMO_LOGIN: 'yes-local-demo', NODE_ENV: 'production' },
  'flag set but database is not a dedicated local/demo database': { DATABASE_URL: 'postgres://localhost:5432/igt_os', ENABLE_DEMO_LOGIN: 'yes-local-demo' },
  'flag set but database host is remote': { DATABASE_URL: 'postgres://user:pw@db.internal.example.com:5432/igt_os_local', ENABLE_DEMO_LOGIN: 'yes-local-demo' },
  'wrong flag value': { DATABASE_URL: GOOD_DB, ENABLE_DEMO_LOGIN: 'true' },
};
let child;
after(() => child?.kill());
for (const [name, env] of Object.entries(cases)) {
  test(`rejected server-side: ${name}`, async () => {
    child?.kill();
    child = spawn('npx', ['ts-node', '--transpile-only', '-r', 'dotenv/config', 'src/index.ts'], { env: { ...base, ...env, DOTENV_CONFIG_PATH: '/nonexistent' }, stdio: 'ignore' });
    const url = `http://localhost:${PORT}`;
    let up = false;
    for (let i = 0; i < 60 && !up; i++) { up = await fetch(`${url}/api/demo/status`).then(() => true, () => false); if (!up) await new Promise((r) => setTimeout(r, 500)); }
    assert.ok(up, 'secondary backend did not start');
    assert.deepEqual(await j(await fetch(`${url}/api/demo/status`)), { enabled: false });
    assert.equal((await fetch(`${url}/api/demo/accounts?group=fixture`)).status, 404);
    const login = await fetch(`${url}/api/demo/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...ORIGIN }, body: JSON.stringify({ accountId: accounts[0].id }) });
    assert.equal(login.status, 404);
    assert.equal(cookiesOf(login).length, 0);
    child.kill();
  });
}
