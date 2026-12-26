// M8A: advertising accounts, estimates, budgets and recharge requests. Uses its own temporary people and clients (fixtures). Needs DATABASE_URL (same local test DB as the API). No payment is ever made.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import pg from 'pg';

const API = process.env.API_URL || 'http://localhost:4000';
if (!process.env.DATABASE_URL || /railway|prod/i.test(API)) throw new Error('A local API and DATABASE_URL (local test db) are required');
const ORIGIN = { Origin: process.env.WEB_URL || 'http://localhost:3000' };
pg.types.setTypeParser(1082, v => v);
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL }), q = (sql, p) => pool.query(sql, p).then(r => r.rows);
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }), add = (d, n) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10), agoAt = (days, h = 0) => new Date(Date.now() - days * 864e5 - h * 36e5).toISOString();
const CODE = () => Array.from(crypto.randomBytes(3), b => String.fromCharCode(65 + b % 26)).join(''), TAG = `ad${process.pid}`, PW = `T!${crypto.randomBytes(12).toString('hex')}a`, sessions = {};
const PEOPLE = { ceo: ['super_admin', 'bd'], boss: ['admin', 'bd'], ops: ['ops', 'operations'], fin: ['team', 'finance'], mia: ['team', 'performance_marketing'], max: ['team', 'performance_marketing'], dan: ['team', 'design'], view: ['viewer', 'performance_marketing'], real: ['admin', 'bd'] };
const U = Object.fromEntries(Object.keys(PEOPLE).map(k => [k, `${TAG}-${k}`])), C = {}; let kept, n = 0;
const call = async (who, method, path, body) => {
  const form = body instanceof FormData, r = await fetch(`${API}/api${path}`, { method, headers: { ...(form ? {} : { 'Content-Type': 'application/json' }), ...ORIGIN, ...(who ? { Cookie: sessions[who] } : {}) }, body: form ? body : body ? JSON.stringify(body) : undefined }), text = await r.text();
  let json; try { json = JSON.parse(text); } catch { json = text; } return { status: r.status, body: json, text };
};
const get = (w, p) => call(w, 'GET', p), post = (w, p, b = {}) => call(w, 'POST', p, b), put = (w, p, b) => call(w, 'PUT', p, b), patch = (w, p, b) => call(w, 'PATCH', p, b);
const ok = (r, code = 200) => { assert.equal(r.status, code, r.text.slice(0, 300)); return r.body; }, no = (r, code) => { assert.equal(r.status, code, r.text.slice(0, 300)); assert.ok(r.body.error, 'says why'); return r.body.error; };
const told = async (who, text) => { await new Promise(r => setTimeout(r, 150)); return (await q('SELECT 1 FROM public.notifications WHERE user_id = $1 AND message ILIKE $2', [U[who], `%${text}%`])).length; };
const F = '/ad-funds', account = async (more = {}, client = C.a) => ok(await post('ops', `${F}/accounts`, { clientId: client, platform: 'google_ads', label: `${TAG} acc ${++n}`, billingMode: 'prepaid', payer: 'client', currency: 'INR', ...more }), 201);
const see = async (a, amount, more = {}) => ok(await post('ops', `${F}/accounts/${a.id}/balance`, { amount, source: 'platform', ...more }), 201);
/** Spend of the last days before today, day by day; it skips a month boundary by entering single days. */
const burn = async (a, perDay, days = 4) => { for (let i = 1; i <= days; i++) ok(await post('ops', `${F}/accounts/${a.id}/spend`, { from: add(today, -i), amount: perDay, source: 'platform' }), 201); };
const ask = async (a, amount = 5000, who = 'mia', more = {}) => ok(await post(who, `${F}/recharges`, { accountId: a.id, amount, reason: 'Campaign goes on', ...more }), 201);
const step = (who, r, what, body = {}) => post(who, `${F}/recharges/${r.id}/${what}`, { version: r.version, ...body });
const sent = async (a, amount, who) => { const r = await ask(a, amount, who); return ok(await step(who ?? 'mia', r, 'submit')); };
const approved = async (a, amount) => ok(await step('ceo', await sent(a, amount), 'decision', { action: 'approve' }));
const pay = (r, body = {}, who = 'fin') => step(who, r, 'pay', { amount: r.amount, paidOn: today, reference: `${TAG}-UTR-${++n}`, ...body });

before(async () => {
  const bcrypt = (await import('bcrypt')).default, hash = await bcrypt.hash(PW, 6);
  for (const [k, [role, dep]] of Object.entries(PEOPLE)) await q(`INSERT INTO public.users (id, name, email, role, department, password_hash, must_change_password, is_active, account_status, demo_group) VALUES ($1, $2, $3, $4, $5, $6, false, true, 'active', $7)`, [U[k], `${TAG} ${k}`, `${U[k]}@test.local`, role, dep, hash, k === 'real' ? null : 'fixture']);
  for (const k of ['a', 'b']) C[k] = (await q(`INSERT INTO public.clients (name, short_code, category, contract_status, engagement_status, is_test_fixture, monthly_retainer_inr) VALUES ($1, $2, 'other', 'active', 'Active Retainer', true, 987654) RETURNING id`, [`${TAG} client ${k}`, CODE()]))[0].id;
  C.branch = (await q('INSERT INTO public.client_branches (client_id, name) VALUES ($1, $2) RETURNING id', [C.b, 'North']))[0].id;
  await q(`INSERT INTO public.client_assignments (client_id, user_id, function) VALUES ($1, $2, 'performance_marketing'), ($3, $4, 'performance_marketing')`, [C.a, U.mia, C.b, U.max]);
  for (const k of Object.keys(PEOPLE)) {
    const r = await fetch(`${API}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...ORIGIN }, body: JSON.stringify({ email: `${U[k]}@test.local`, password: PW }) });
    assert.equal(r.status, 200, await r.clone().text()); sessions[k] = r.headers.getSetCookie().map(c => c.split(';')[0]).filter(c => !/=$/.test(c)).join('; ');
  }
  kept = (await q('SELECT * FROM public.ad_fund_settings'))[0];
  await q(`UPDATE public.ad_fund_settings SET low_days = 5, critical_days = 2, stale_days = 3, approvers = 'leadership', confirmed_by = NULL, confirmed_at = NULL`);
});
after(async () => {
  const all = Object.values(U);
  await q('UPDATE public.ad_fund_settings SET low_days = $1, critical_days = $2, stale_days = $3, approvers = $4, confirmed_by = $5, confirmed_at = $6', [kept.low_days, kept.critical_days, kept.stale_days, kept.approvers, kept.confirmed_by, kept.confirmed_at]);
  await q('DELETE FROM public.ad_recharges WHERE account_id IN (SELECT id FROM public.ad_accounts WHERE client_id = ANY($1::uuid[]))', [[C.a, C.b]]);
  await q('DELETE FROM public.audit_log WHERE actor_id = ANY($1)', [all]); await q('DELETE FROM public.approval_reminders WHERE user_id = ANY($1)', [all]);
  await q('DELETE FROM public.notifications WHERE user_id = ANY($1) OR actor_id = ANY($1)', [all]);
  await q('DELETE FROM public.clients WHERE id = ANY($1::uuid[])', [[C.a, C.b]]); await q('DELETE FROM public.users WHERE id = ANY($1)', [all]); await pool.end();
});

describe('ad accounts: who sees what', () => {
  test('marketers see only their clients; Finance and staff see all; everybody else nothing', async () => {
    const a = await account(), b = await account({ platform: 'meta_ads', branchId: C.branch }, C.b), has = async (w, x) => ok(await get(w, F)).accounts.some(y => y.id === x.id);
    assert.deepEqual([await has('mia', a), await has('mia', b), await has('max', b), await has('fin', a), await has('ops', b), await has('ceo', a)], [true, false, true, true, true, true]);
    for (const w of ['dan', 'view']) { no(await get(w, F), 403); no(await get(w, `${F}/accounts/${a.id}`), 403); }
    no(await get('mia', `${F}/accounts/${b.id}`), 404); no(await post('mia', `${F}/accounts/${b.id}/balance`, { amount: 5, source: 'platform' }), 404); no(await post('mia', `${F}/recharges`, { accountId: b.id, amount: 5, reason: 'x' }), 404); assert.equal((await get(null, F)).status, 401);
  });
  test('nothing here shows a retainer, and real staff never see test clients', async () => {
    const a = await account(); for (const w of ['ceo', 'fin', 'mia', 'ops']) assert.ok(!/987654|retainer/i.test((await get(w, F)).text), w);
    assert.ok(!(await get('real', F)).text.includes(a.id)); no(await get('real', `${F}/accounts/${a.id}`), 404); no(await post('real', `${F}/accounts`, { clientId: C.a, platform: 'other', label: 'x' }), 400);
    const r = await sent(a, 50); assert.ok(!(await get('real', '/approvals')).text.includes(r.id)); no(await step('real', r, 'decision', { action: 'approve' }), 404);
  });
  test('only operations and leadership add, change and close accounts, once each', async () => {
    const body = { clientId: C.a, platform: 'google_ads', label: `${TAG} twice`, billingMode: 'prepaid' };
    no(await post('mia', `${F}/accounts`, body), 403); no(await post('fin', `${F}/accounts`, body), 403); const r = await Promise.all([post('ops', `${F}/accounts`, body), post('ops', `${F}/accounts`, body)]); assert.deepEqual(r.map(x => x.status).sort(), [201, 409]);
    const a = r.find(x => x.status === 201).body; no(await post('ops', `${F}/accounts`, { ...body, label: 'y', branchId: C.branch }), 400); no(await post('ops', `${F}/accounts`, { ...body, label: 'Password: hunter22' }), 400); no(await post('ops', `${F}/accounts`, { ...body, label: 'Card 4111 1111 1111 1111' }), 400);
    const b = ok(await patch('ops', `${F}/accounts/${a.id}`, { ...body, label: `${TAG} renamed`, version: a.version })); assert.equal(b.label, `${TAG} renamed`); no(await patch('ops', `${F}/accounts/${a.id}`, { ...body, version: a.version }), 409);
    await see(b, 100); no(await patch('ops', `${F}/accounts/${a.id}`, { ...body, currency: 'USD', version: b.version }), 409); no(await patch('ops', `${F}/accounts/${a.id}`, { ...body, billingMode: 'postpaid', version: b.version }), 409);
    const c = ok(await patch('ops', `${F}/accounts/${a.id}`, { ...body, closed: true, version: b.version })); assert.ok(c.closedAt); no(await post('mia', `${F}/accounts/${a.id}/balance`, { amount: 5, source: 'platform' }), 409);
  });
});

describe('how long the money lasts', () => {
  const est = async a => ok(await get('ops', `${F}/accounts/${a.id}`)).estimate;
  test('no answer without comparable figures, and it says what is missing', async () => {
    const a = await account(); let e = await est(a); assert.deepEqual([e.level, e.days, e.left], ['unknown', null, null]); assert.match(e.why, /No balance/);
    await see(a, 9000); e = await est(a); assert.equal(e.level, 'unknown'); assert.match(e.why, /No recent spend/);
    await burn(a, 1000, 2); e = await est(a); assert.match(e.why, /only 2 days/); ok(await post('mia', `${F}/accounts/${a.id}/spend`, { from: add(today, -3), amount: 1000, source: 'platform' }), 201);
    e = await est(a); assert.deepEqual([e.level, e.days, e.perDay], ['ok', 9, 1000]);
  });
  test('low, almost empty and used up follow the limits', async () => {
    const a = await account(); await burn(a, 1000); await see(a, 5900); assert.deepEqual((({ level, days }) => [level, days])(await est(a)), ['low', 5]);
    await see(a, 2100); assert.deepEqual((({ level, days }) => [level, days])(await est(a)), ['critical', 2]); await see(a, 0); assert.deepEqual((({ level, days }) => [level, days])(await est(a)), ['critical', 0]); await see(a, -50); assert.equal((await est(a)).level, 'critical');
  });
  test('an old balance is not calculated with, and days that passed are taken off', async () => {
    const a = await account(); for (let i = 5; i <= 8; i++) ok(await post('ops', `${F}/accounts/${a.id}/spend`, { from: add(today, -i), amount: 100, source: 'platform' }), 201);
    await see(a, 1000, { seenAt: agoAt(5) }); let e = await est(a); assert.deepEqual([e.level, e.days, e.stale], ['unknown', null, true]); await see(a, 1000, { seenAt: agoAt(2) }); e = await est(a); assert.deepEqual([e.days, e.stale], [8, false]);
    no(await post('ops', `${F}/accounts/${a.id}/balance`, { amount: 5, source: 'platform', seenAt: agoAt(4) }), 409); no(await post('ops', `${F}/accounts/${a.id}/balance`, { amount: 5, source: 'platform', seenAt: agoAt(-1) }), 400);
  });
  test('paid afterwards: what is owed is not a balance; only a limit gives an answer', async () => {
    const a = await account({ billingMode: 'postpaid' }); await burn(a, 1000); await see(a, 8000); assert.match((await est(a)).why, /no limit/i);
    const b = await account({ billingMode: 'postpaid', creditLimit: 10000 }); await burn(b, 1000); await see(b, 8000); const e = await est(b); assert.deepEqual([e.left, e.days, e.level], [2000, 2, 'critical']);
    const c = await account({ billingMode: null }); await burn(c, 1000); await see(c, 8000); assert.equal((await est(c)).level, 'unknown');
  });
  test('an imported figure stays unverified', async () => {
    const a = await account(); await burn(a, 1000); await q(`INSERT INTO public.ad_balance_checks (account_id, amount, seen_at, source) VALUES ($1, 50000, now(), 'imported')`, [a.id]);
    const e = await est(a); assert.deepEqual([e.level, e.verified, e.days], ['unknown', false, null]); no(await post('ops', `${F}/accounts/${a.id}/balance`, { amount: 5, source: 'imported' }), 400);
  });
  test('spend never overlaps, is withdrawn with a reason, and figures cannot be changed in the database', async () => {
    const a = await account(), at = `${F}/accounts/${a.id}/spend`, r = await Promise.all([1, 2].map(() => post('mia', at, { from: add(today, -1), amount: 700, source: 'platform' }))); assert.deepEqual(r.map(x => x.status).sort(), [201, 409]);
    for (const b of [{ from: add(today, 1), amount: 1 }, { from: today, amount: -1 }, { from: today, amount: 'x' }, { from: add(today, -90), amount: 1 }, { from: today, amount: 1.234 }]) no(await post('mia', at, { source: 'platform', ...b }), 400);
    const s = r.find(x => x.status === 201).body.spend[0]; no(await post('max', `${F}/spend/${s.id}/withdraw`, { note: 'x' }), 404); no(await post('mia', `${F}/spend/${s.id}/withdraw`), 400); ok(await post('mia', `${F}/spend/${s.id}/withdraw`, { note: 'Wrong day' })); no(await post('mia', `${F}/spend/${s.id}/withdraw`, { note: 'Again' }), 409);
    ok(await post('mia', at, { from: add(today, -1), amount: 800, source: 'platform' }), 201); await see(a, 10); await assert.rejects(q('UPDATE public.ad_balance_checks SET amount = 99 WHERE account_id = $1', [a.id]), /never changed/);
  });
  test('the approved budget names who agreed; the newest of the month counts and the older one stays', async () => {
    const a = await account(), at = `${F}/accounts/${a.id}/budget`, b = { month: today.slice(0, 7), amount: 50000, approvedBy: 'Client manager', approvedOn: today };
    no(await post('mia', at, b), 403); no(await post('ops', at, { ...b, approvedBy: '' }), 400); no(await post('ops', at, { ...b, approvedOn: add(today, 1) }), 400); ok(await post('ops', at, b), 201); const now = ok(await post('ops', at, { ...b, amount: 60000 }), 201); assert.equal(now.budget.amount, 60000); assert.equal(ok(await get('mia', `${F}/accounts/${a.id}`)).budgets.length, 2);
  });
  test('leadership confirms the limits; until then they are called proposed', async () => {
    assert.equal(ok(await get('ops', F)).settings.confirmedAt, null); const b = { lowDays: 7, criticalDays: 3, staleDays: 3, approvers: 'leadership' }; no(await put('ops', `${F}/settings`, b), 403); no(await put('ceo', `${F}/settings`, { ...b, criticalDays: 7 }), 400); no(await put('ceo', `${F}/settings`, { ...b, approvers: 'everyone' }), 400);
    const s = ok(await put('ceo', `${F}/settings`, b)); assert.ok(s.confirmedAt); const a = await account(); await burn(a, 1000); await see(a, 6500); assert.equal((await est(a)).level, 'low'); ok(await put('ceo', `${F}/settings`, { ...b, lowDays: 5, criticalDays: 2 })); assert.equal((await est(a)).level, 'ok');
  });
});

describe('recharge requests', () => {
  test('from the request to the confirmed balance, with history, evidence and messages', async () => {
    const a = await account(); await burn(a, 1000); await see(a, 2000); const d = await ask(a, 20000, 'mia', { neededBy: add(today, 2) }); assert.equal(d.status, 'draft'); no(await get('ops', `${F}/recharges/${d.id}`), 404);
    let r = ok(await step('mia', d, 'submit')); assert.equal(r.status, 'submitted'); assert.deepEqual([r.context.balance.amount, r.context.days], [2000, 2]); assert.ok(await told('ceo', 'asks for approval')); assert.equal(await told('fin', 'asks for approval'), 0);
    no(await pay(r), 403); r = ok(await step('ceo', r, 'decision', { action: 'approve' })); assert.equal(r.status, 'approved'); assert.equal(r.paidAt, null); assert.ok(await told('fin', 'waiting for payment')); assert.equal(ok(await get('mia', `${F}/accounts/${a.id}`)).check.amount, 2000, 'approval changes no balance');
    no(await pay(r, {}, 'mia'), 403); no(await pay(r, {}, 'ops'), 403); no(await pay(r, { reference: '' }), 400); no(await pay(r, { reference: '4111111111111111' }), 400); no(await pay(r, { amount: 20001 }), 409); no(await pay(r, { paidOn: add(today, 1) }), 400);
    r = ok(await pay(r)); assert.equal(r.status, 'paid'); assert.equal(ok(await get('mia', `${F}/accounts/${a.id}`)).check.amount, 2000, 'a payment is not a balance'); ok(await post('fin', `${F}/recharges/${r.id}/evidence`, { label: 'Bank receipt', url: 'https://example.com/receipt' }), 201);
    no(await step('fin', r, 'confirm', { amount: 22000, source: 'platform' }), 403); no(await step('mia', r, 'confirm', { amount: 1900, source: 'platform' }), 409); r = ok(await step('mia', r, 'confirm', { amount: 21500, source: 'platform' })); assert.equal(r.status, 'completed'); assert.equal(r.account.check.amount, 21500);
    assert.deepEqual(r.history.map(h => h.kind), ['drafted', 'submitted', 'approved', 'paid', 'evidence_added', 'balance_confirmed']); assert.equal(r.files.length, 1); assert.ok(await told('fin', 'has arrived')); no(await step('ceo', r, 'cancel', { note: 'x' }), 403);
  });
  test('nobody approves their own request, also not the CEO, also not in the database', async () => {
    const a = await account(), r = await sent(a, 100, 'ceo'); no(await step('ceo', r, 'decision', { action: 'approve' }), 403); await assert.rejects(q(`UPDATE public.ad_recharges SET decided_by = requested_by WHERE id = $1`, [r.id]), /nobody_approves/); assert.equal(ok(await step('boss', r, 'decision', { action: 'approve' })).status, 'approved');
  });
  test('operations approves only when leadership allows it; marketers and Finance never', async () => {
    const r = await sent(await account(), 100); for (const w of ['ops', 'mia', 'fin']) no(await step(w, r, 'decision', { action: 'approve' }), 403);
    const b = { lowDays: 5, criticalDays: 2, staleDays: 3 }; ok(await put('ceo', `${F}/settings`, { ...b, approvers: 'operations' })); assert.equal(ok(await step('ops', r, 'decision', { action: 'approve' })).status, 'approved'); ok(await put('ceo', `${F}/settings`, { ...b, approvers: 'leadership' }));
  });
  test('two approvals at once: one counts; an old screen is refused', async () => {
    const r = await sent(await account(), 100), two = await Promise.all(['ceo', 'boss'].map(w => step(w, r, 'decision', { action: 'approve' }))); assert.deepEqual(two.map(x => x.status).sort(), [200, 409]); assert.equal(ok(await get('ceo', `${F}/recharges/${r.id}`)).history.filter(h => h.kind === 'approved').length, 1);
  });
  test('the same form twice is one request, and an account has one open request', async () => {
    const a = await account(), key = crypto.randomUUID(), same = await Promise.all([1, 2].map(() => post('mia', `${F}/recharges`, { accountId: a.id, key, amount: 100, reason: 'x' }))); assert.equal(same[0].body.id, same[1].body.id); assert.equal((await q('SELECT 1 FROM public.ad_recharges WHERE account_id = $1', [a.id])).length, 1);
    no(await post('ops', `${F}/recharges`, { accountId: a.id, key, amount: 100, reason: 'x' }), 409); const other = await ask(a, 200, 'ops'), first = same[0].body, r = await Promise.all([step('mia', first, 'submit'), step('ops', other, 'submit')]); assert.deepEqual(r.map(x => x.status).sort(), [200, 409]);
  });
  test('two payments at once: one counts; a reference is used once; a failed payment can be repeated', async () => {
    const r = await approved(await account(), 900), ref = `${TAG}-once`, two = await Promise.all([pay(r, { reference: ref }), pay(r, { reference: ref })]); assert.deepEqual(two.map(x => x.status).sort(), [200, 409]);
    const other = await approved(await account(), 900); no(await pay(other, { reference: ref.toUpperCase() }), 409);
    const paid = two.find(x => x.status === 200).body; no(await step('mia', paid, 'fail', { note: 'x' }), 403); no(await step('fin', paid, 'fail'), 400); const f = ok(await step('fin', paid, 'fail', { note: 'The bank refused it' })); assert.equal(f.status, 'failed'); assert.ok(await told('mia', 'The payment failed')); no(await step('mia', f, 'confirm', { amount: 5, source: 'platform' }), 403);
    const again = ok(await pay(f)); assert.deepEqual([again.status, again.failureNote], ['paid', null]); assert.deepEqual(again.history.map(h => h.kind).slice(-3), ['paid', 'payment_failed', 'paid']);
  });
  test('sent back, corrected and sent again; rejected and cancelled need a reason', async () => {
    const a = await account(), r = await sent(a, 5000); no(await step('ceo', r, 'decision', { action: 'corrections' }), 400); const back = ok(await step('ceo', r, 'decision', { action: 'corrections', note: 'Half is enough' })); no(await patch('ops', `${F}/recharges/${r.id}`, { version: back.version, amount: 1, reason: 'x' }), 403);
    const f = ok(await patch('mia', `${F}/recharges/${r.id}`, { version: back.version, amount: 2500, reason: 'Half' })), s = ok(await step('mia', f, 'submit')); assert.deepEqual([s.amount, s.decisionNote], [2500, null]); no(await patch('mia', `${F}/recharges/${r.id}`, { version: s.version, amount: 9999, reason: 'x' }), 403);
    assert.equal(ok(await step('boss', s, 'decision', { action: 'reject', note: 'Not now' })).status, 'rejected'); const c = await sent(a, 10); no(await step('max', c, 'cancel', { note: 'x' }), 404); no(await step('mia', c, 'cancel'), 400); assert.equal(ok(await step('mia', c, 'cancel', { note: 'Campaign stopped' })).status, 'cancelled');
  });
});

describe('inbox, reminders and the command centre', () => {
  const inbox = async w => ok(await get(w, '/approvals')).items.filter(i => i.kind === 'recharge');
  test('the inbox shows it to those who may decide, and decides through the same rules', async () => {
    const a = await account(); await see(a, 300); const r = await sent(a, 4000), mine = (await inbox('ceo')).find(i => i.id === r.id); assert.ok(mine.asked); assert.match(JSON.stringify(mine.facts), /Balance when asked.*300/); for (const w of ['ops', 'fin', 'dan']) assert.ok(!(await inbox(w)).some(i => i.id === r.id && i.actions.length), w);
    no(await post('mia', `/approvals/recharge/${r.id}/decision`, { action: 'approve', version: mine.version }), 403); const back = ok(await post('ceo', `/approvals/recharge/${r.id}/decision`, { action: 'corrections', version: mine.version, note: 'Name the campaign' })); assert.ok(back);
    assert.equal(ok(await get('mia', '/approvals?box=sent')).items.find(i => i.id === r.id).returned, 'Name the campaign'); no(await post('boss', `/approvals/recharge/${r.id}/decision`, { action: 'approve', version: mine.version }), 409);
  });
  test('a low account tells its marketer once, and not when money was already asked for', async () => {
    const a = await account({ label: `${TAG} dry` }); await burn(a, 1000); await see(a, 1000); const run = () => put('ceo', '/approvals/rules/recharge', { remindAfter: 24, escalateAfter: 48 }); ok(await run()); ok(await run()); assert.equal(await told('mia', `${TAG} dry`), 1); assert.equal(await told('max', `${TAG} dry`), 0);
    const b = await account({ label: `${TAG} asked` }); await burn(b, 1000); await see(b, 1000); await sent(b, 100); const before = await told('mia', `${TAG} asked: `); ok(await run()); assert.equal(await told('mia', `${TAG} asked: `), before);
  });
  test('the command centre lists accounts by problem and shows no amounts', async () => {
    const a = await account({ label: `${TAG} empty` }); await see(a, 0); const r = ok(await get('ops', '/command-center/attention')), line = [...r.ceoQueue, ...r.operationsQueue].filter(i => i.id.startsWith('ads:')); assert.ok(line.some(i => i.id === 'ads:critical')); assert.ok(line.some(i => i.id === 'ads:unchecked')); assert.ok(!/₹/.test(JSON.stringify(line)));
  });
});
