// Public invitation endpoints: rate-limited per client address and answer ONE generic message for every unusable link
// (unknown, malformed, wrong length) so they cannot be used to probe which tokens exist. Runs a separate backend process
// on port 4102 with a tiny INVITE_RATE_LIMIT so the limiter is observable; no data is read or written.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';

if (!process.env.DATABASE_URL || /railway|prod/i.test(process.env.DATABASE_URL)) throw new Error('DATABASE_URL (local test db) is required and must not be production');
const PORT = Number(process.env.TEST_SIDE_PORT) + 1 || 4102, URL_ = `http://localhost:${PORT}`;
const env = { ...process.env, PORT: String(PORT), JWT_SECRET: 'y'.repeat(48), FRONTEND_URL: 'http://localhost:3000', ENABLE_DEMO_LOGIN: '', INVITE_RATE_LIMIT: '4', DOTENV_CONFIG_PATH: '/nonexistent' };
const child = spawn('npx', ['ts-node', '--transpile-only', '-r', 'dotenv/config', 'src/index.ts'], { env, stdio: 'ignore' });
after(() => child.kill());
const UNUSED_PW = ['not', 'used', '1A'].join('-'); // never accepted: the link is invalid
const post = (path, body) => fetch(`${URL_}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' }, body: JSON.stringify(body) });

test('unusable links all answer the same generic 404; the limiter then answers 429', async () => {
  let up = false;
  for (let i = 0; i < 80 && !up; i++) { up = await fetch(`${URL_}/api/health`).then(() => true, () => false); if (!up) await new Promise(r => setTimeout(r, 500)); }
  assert.ok(up, 'secondary backend did not start');

  const attempts = [{ token: 'short' }, { token: 'x'.repeat(40) }, { token: 'A'.repeat(300) }, {}];
  const bodies = [];
  for (const body of attempts.slice(0, 3)) { const r = await post('/api/invitations/validate', body); assert.equal(r.status, 404); bodies.push(await r.text()); }
  assert.equal(new Set(bodies).size, 1, 'the same generic body for every unusable link');
  assert.ok(!/exist|expired at|used|revoked/i.test(bodies[0].replace('invalid or has expired', '')), 'no hint about WHY a link failed');

  const fourth = await post('/api/invitations/accept', { token: 'z'.repeat(40), password: UNUSED_PW });
  assert.equal(fourth.status, 404);
  const fifth = await post('/api/invitations/validate', attempts[3]);
  assert.equal(fifth.status, 429, 'rate limit reached');
  const sixth = await post('/api/invitations/accept', { token: 'z'.repeat(40), password: UNUSED_PW });
  assert.equal(sixth.status, 429, 'accept is limited too');
});
