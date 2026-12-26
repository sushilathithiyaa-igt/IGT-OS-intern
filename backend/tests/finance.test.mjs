// M9: company money. Uses its own temporary people and clients (fixtures) and a stand-in for Zoho on this computer. Needs DATABASE_URL (same local test DB as the API). No real account is touched and nothing is paid.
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
const CODE = () => Array.from(crypto.randomBytes(3), b => String.fromCharCode(65 + b % 26)).join(''), TAG = `fi${process.pid}`, PW = `T!${crypto.randomBytes(12).toString('hex')}a`, sessions = {};
const PEOPLE = { ceo: ['super_admin', 'bd'], boss: ['admin', 'bd'], ops: ['ops', 'operations'], fin: ['team', 'finance'], fay: ['team', 'finance'], mia: ['team', 'performance_marketing'], view: ['viewer', 'finance'], real: ['admin', 'bd'] };
const U = Object.fromEntries(Object.keys(PEOPLE).map(k => [k, `${TAG}-${k}`])), C = {}; let kept, n = 0;
const call = async (who, method, path, body) => {
  const form = body instanceof FormData, r = await fetch(`${API}/api${path}`, { method, headers: { ...(form ? {} : { 'Content-Type': 'application/json' }), ...ORIGIN, ...(who ? { Cookie: sessions[who] } : {}) }, body: form ? body : body ? JSON.stringify(body) : undefined }), text = await r.text();
  let json; try { json = JSON.parse(text); } catch { json = text; } return { status: r.status, body: json, text };
};
const get = (w, p) => call(w, 'GET', p), post = (w, p, b = {}) => call(w, 'POST', p, b), put = (w, p, b) => call(w, 'PUT', p, b), patch = (w, p, b) => call(w, 'PATCH', p, b);
const ok = (r, code = 200) => { assert.equal(r.status, code, r.text.slice(0, 300)); return r.body; }, no = (r, code) => { assert.equal(r.status, code, r.text.slice(0, 300)); assert.ok(r.body.error, 'says why'); return r.body.error; };
const told = async (who, text) => { await new Promise(r => setTimeout(r, 150)); return (await q('SELECT 1 FROM public.notifications WHERE user_id = $1 AND message ILIKE $2', [U[who], `%${text}%`])).length; };
const lib = async f => { await import('ts-node/register/transpile-only').catch(() => {}); return (await import('node:module')).createRequire(import.meta.url)(`../src/lib/${f}.ts`); }, sweeper = async () => { const r = await lib('reminders'); return { sweep: () => r.sweep(pool) }; };

const F = '/finance', V = '/vendor-payments', gst = () => `29ABCDE${String(1000 + (n = (n + 1) % 8999)).padStart(4, '0')}F1Z5`;
const board = async (who = 'fin') => ok(await get(who, F)), prof = async (c, more = {}, who = 'fin') => put(who, `${F}/profiles/${c}`, { legalName: `${TAG} Legal`, gstin: gst(), cycle: 'monthly', fee: 10000, adCosts: 'client_pays', billDay: 1, termsDays: 15, version: 0, ...more });
const invoice = (more = {}, client = C.a) => ({ clientId: client, number: `${TAG}-${++n}`, status: 'pending', issuedOn: add(today, -5), dueOn: add(today, 10), total: 1000, paid: 0, credited: 0, ...more });
const checked = async (more, client) => ok(await post('fin', `${F}/invoices`, invoice(more, client)), 201), inv = async (id, who) => (await board(who)).invoices.find(i => i.id === id);
const month = today.slice(0, 7), draft = async (more = {}, who = 'fin') => ok(await post(who, `${F}/preparations`, { clientId: C.a, month, title: `${TAG} job ${++n}`, fee: 5000, ...more }), 201);
const ps = (who, p, what, body = {}) => post(who, `${F}/preparations/${p.id}/${what}`, { version: p.version, ...body }), tick = async (p, keys, who = 'fin') => { for (const check of keys) p = ok(await ps(who, p, 'check', { check, done: true })); return p; };
const FOUR = ['entity', 'period', 'lines', 'advance'], sent = async more => ok(await ps('fin', await tick(await draft(more), FOUR), 'submit'));
const money = async (amount, more = {}, who = 'fin') => ok(await post(who, `${F}/receipts`, { receivedOn: today, amount, payer: `${TAG} payer`, reference: `${TAG} utr ${++n}`, ...more }), 201), rs = (who, r, what, body = {}) => post(who, `${F}/receipts/${r.id}/${what}`, { version: r.version, ...body });
const bill = async (who = 'ops', more = {}) => ok(await post(who, V, { vendor: `${TAG} supplier`, amount: 700, purpose: 'Hosting', billNumber: `B${++n}`, ...more }), 201), bs = (who, b, what, body = {}) => post(who, `${V}/${b.id}/${what}`, { version: b.version, ...body });

before(async () => {
  const bcrypt = (await import('bcrypt')).default, hash = await bcrypt.hash(PW, 6);
  for (const [k, [role, dep, isHead]] of Object.entries(PEOPLE)) await q(`INSERT INTO public.users (id, name, email, role, department, password_hash, must_change_password, is_active, account_status, demo_group, is_head_of_department) VALUES ($1, $2, $3, $4, $5, $6, false, true, 'active', $7, $8)`, [U[k], `${TAG} ${k}`, `${U[k]}@test.local`, role, dep, hash, k === 'real' ? null : 'fixture', !!isHead]);
  for (const k of Object.keys(PEOPLE)) {
    const r = await fetch(`${API}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...ORIGIN }, body: JSON.stringify({ email: `${U[k]}@test.local`, password: PW }) });
    assert.equal(r.status, 200, await r.clone().text()); sessions[k] = r.headers.getSetCookie().map(c => c.split(';')[0]).filter(c => !/=$/.test(c)).join('; ');
  }
  for (const k of ['a', 'b']) C[k] = (await q(`INSERT INTO public.clients (name, short_code, category, contract_status, engagement_status, is_test_fixture) VALUES ($1, $2, 'other', 'active', 'Active Retainer', true) RETURNING id`, [`${TAG} client ${k}`, CODE()]))[0].id;
  kept = (await q('SELECT * FROM public.finance_settings'))[0]; await q(`UPDATE public.finance_settings SET stale_days = 3, accountants = 'finance', confirmed_by = NULL, confirmed_at = NULL`); ok(await prof(C.a));
});
after(async () => {
  const all = Object.values(U), cs = Object.values(C);
  await q('UPDATE public.finance_settings SET stale_days = $1, accountants = $2, confirmed_by = $3, confirmed_at = $4', [kept.stale_days, kept.accountants, kept.confirmed_by, kept.confirmed_at]);
  await q('DELETE FROM public.payment_receipts WHERE recorded_by = ANY($1)', [all]); await q('DELETE FROM public.vendor_payments WHERE requested_by = ANY($1)', [all]); await q('DELETE FROM public.integration_runs WHERE started_by = ANY($1)', [all]);
  await q('DELETE FROM public.clients WHERE id = ANY($1::uuid[])', [cs]); await q('DELETE FROM public.audit_log WHERE actor_id = ANY($1)', [all]); await q('DELETE FROM public.approval_reminders WHERE user_id = ANY($1)', [all]);
  await q('DELETE FROM public.notifications WHERE user_id = ANY($1) OR actor_id = ANY($1)', [all]); await q('DELETE FROM public.users WHERE id = ANY($1)', [all]); await pool.end();
});

describe('finance: who sees what', () => {
  test('leadership and Finance only, on every address, in the export and in the inbox', async () => {
    const i = await checked(), p = await draft(), r = await money(5);
    for (const w of ['ceo', 'boss', 'fin']) assert.ok(await inv(i.id, w));
    for (const w of ['ops', 'mia', 'view']) for (const path of [F, `${F}/export`, `${F}/preparations/${p.id}`, `${F}/receipts/${r.id}`, `/clients/${C.a}/invoices`]) no(await get(w, path), 403);
    for (const w of ['ops', 'mia', 'view']) { no(await post(w, `${F}/invoices`, invoice()), 403); no(await rs(w, r, 'match', { invoiceId: i.id, amount: 5 }), 403); no(await post(w, `${F}/ledger/refresh`), 403); no(await prof(C.a, {}, w), 403); }
    assert.equal((await get(null, F)).status, 401); assert.equal((await board('real')).receipts.some(x => x.id === r.id), false); no(await get('real', `${F}/receipts/${r.id}`), 404); no(await get('real', `${F}/preparations/${p.id}`), 404);
    assert.ok(!JSON.stringify((await get('ops', '/command-center/attention')).body).includes('"fin_'), 'no finance lines for operations');
  });
  test('the export is written down and cannot start a formula', async () => {
    const c = (await q(`INSERT INTO public.clients (name, short_code, category, is_test_fixture) VALUES ($1, $2, 'other', true) RETURNING id`, [`=${TAG}+cmd`, CODE()]))[0].id; C.formula = c; await checked({}, c);
    const r = await get('fin', `${F}/export`); assert.equal(r.status, 200); assert.ok(r.text.includes(`"'=${TAG}+cmd"`)); assert.equal((await q(`SELECT 1 FROM public.audit_log WHERE actor_id = $1 AND action = 'invoices_exported'`, [U.fin])).length, 1);
  });
});

describe('invoices checked by hand', () => {
  test('states follow what was seen in Zoho; a part payment and a credit note keep the rest open', async () => {
    const s = async m => { const i = await checked(m); return [i.state, i.balance]; };
    assert.deepEqual([await s({}), await s({ paid: 400 }), await s({ credited: 300 }), await s({ paid: 1000, status: 'paid' }), await s({ credited: 1000, status: 'paid' }), await s({ status: 'cancelled' }), await s({ status: 'draft' }), await s({ dueOn: add(today, -1), paid: 250.5 })],
      [['open', 1000], ['partly', 600], ['partly', 700], ['paid', 0], ['credited', 0], ['cancelled', 0], ['draft', 0], ['late', 749.5]]);
  });
  test('impossible figures are refused, and the same number never belongs to two clients', async () => {
    for (const bad of [{ paid: 900, credited: 200 }, { status: 'paid' }, { paid: 1000 }, { total: 0 }, { total: -5 }, { total: 1.234 }, { number: ' ' }, { status: 'sent' }, { dueOn: add(today, -9) }, { issuedOn: '2026-02-31' }]) no(await post('fin', `${F}/invoices`, invoice(bad)), 400);
    const i = await checked(); no(await post('fin', `${F}/invoices`, invoice({ number: i.number }, C.b)), 409); const again = ok(await post('fin', `${F}/invoices`, invoice({ number: i.number, paid: 100 })), 201); assert.deepEqual([again.id, again.balance], [i.id, 900]);
    assert.match(no(await post('fin', `${F}/invoices`, invoice({ number: '4111 1111 1111 1111' })), 400), /card number/);
  });
  test('only checked and recent invoices are in the totals; the others are counted apart', async () => {
    const a = (await board()).collections, i = await checked({ issuedOn: add(today, -60), dueOn: add(today, -40), total: 800 }), b = (await board()).collections, gap = (x, y, k) => Math.round((y[k] - x[k]) * 100) / 100;
    assert.deepEqual([gap(a, b, 'owed'), gap(a, b, 'late'), b.aging[2].amount - a.aging[2].amount], [800, 800, 800]);
    await q(`UPDATE public.invoices SET checked_at = now() - interval '9 days' WHERE id = $1`, [i.id]); let c = (await board()).collections; assert.deepEqual([gap(a, c, 'owed'), c.notCounted.count - a.notCounted.count, c.notCounted.amount - a.notCounted.amount], [0, 1, 800]); assert.equal((await inv(i.id)).trust, 'old');
    await q(`UPDATE public.invoices SET source = 'unchecked', checked_at = NULL, total = NULL WHERE id = $1`, [i.id]); c = (await board()).collections; assert.equal(gap(a, c, 'owed'), 0); assert.equal((await inv(i.id)).trust, 'none');
    const old = ok(await get('fin', '/analytics/agency/invoices')).find(x => x.id === i.id); assert.deepEqual([old.late, old.trust], [false, 'none'], 'an unchecked invoice is never called overdue');
  });
});

describe('preparing an invoice', () => {
  test('billing details: valid, one Zoho customer for one client, and no silent overwriting', async () => {
    const key = `${TAG}-cust`; for (const bad of [{ gstin: '123' }, { billDay: 31 }, { cycle: 'weekly' }, { legalName: '' }, { adCosts: 'x' }, { termsDays: 400 }]) no(await prof(C.b, bad), 400);
    ok(await prof(C.b, { ledgerCustomerId: key })); no(await prof(C.b, { ledgerCustomerId: key }), 409); const v = (await board()).profiles.find(p => p.clientId === C.a).version; assert.match(no(await prof(C.a, { ledgerCustomerId: key, version: v }), 409), /already linked/); await q('DELETE FROM public.billing_profiles WHERE client_id = $1', [C.b]);
    assert.match(no(await post('fin', `${F}/preparations`, { clientId: C.b, month, title: 'x', fee: 1 }), 409), /billing details/);
  });
  test('checks, approval by somebody else, tax by Finance, then the number from Zoho', async () => {
    let p = await draft({ adCosts: 2000, advance: 500 }); no(await ps('fin', p, 'submit'), 403); no(await ps('ceo', p, 'check', { check: 'tax', done: true }), 403); p = ok(await ps('fin', await tick(p, FOUR), 'submit'));
    no(await ps('fin', p, 'decision', { action: 'approve' }), 403); no(await ps('ceo', p, 'decision', { action: 'reject' }), 400); no(await ps('fin', p, 'check', { check: 'lines', done: false }), 409); assert.ok(await told('ceo', 'approval of an invoice'));
    p = ok(await ps('ceo', p, 'decision', { action: 'approve' })); const z = { number: `${TAG}-Z${++n}`, issuedOn: today, dueOn: add(today, 15), total: 7670 }; no(await ps('fin', p, 'issued', z), 403); p = await tick(p, ['tax', 'send']); p = ok(await ps('fin', p, 'issued', z));
    assert.deepEqual([p.status, p.invoice.number], ['issued', z.number]); const i = await inv(p.invoice.id); assert.deepEqual([i.source, i.state, i.total, i.preparationId], ['manual', 'open', 7670, p.id]); no(await ps('fin', p, 'cancel', { note: 'x' }), 403);
  });
  test('the inbox decides it with the same rules; a changed amount needs every check again; nobody approves their own', async () => {
    let p = await sent(); const item = async w => ok(await get(w, '/approvals')).items.find(x => x.kind === 'invoice' && x.id === p.id), d = (w, x, action, note) => post(w, `/approvals/invoice/${p.id}/decision`, { action, note, version: x.version });
    const x = await item('ceo'); no(await d('fin', x, 'approve'), 403); assert.equal((await d('ops', x, 'approve')).status >= 403, true); ok(await d('ceo', x, 'corrections', 'Take off the advance')); p = ok(await get('fin', `${F}/preparations/${p.id}`)); assert.equal(p.status, 'returned');
    p = ok(await patch('fin', `${F}/preparations/${p.id}`, { version: p.version, title: p.title, fee: 4000 })); assert.deepEqual([p.checks, p.rights.submit], [{}, false]);
    const mine = ok(await ps('ceo', await tick(await draft({}, 'ceo'), FOUR, 'ceo'), 'submit')); no(await ps('ceo', mine, 'decision', { action: 'approve' }), 403); ok(await ps('boss', mine, 'decision', { action: 'approve' }));
  });
  test('one preparation for the same client, month and purpose, also when two people press at once', async () => {
    const title = `${TAG} twice`, r = await Promise.all(['fin', 'fay'].map(w => post(w, `${F}/preparations`, { clientId: C.a, month, title, fee: 10 }))); assert.deepEqual(r.map(x => x.status).sort(), [201, 409]);
    const p = r.find(x => x.status === 201).body, two = await Promise.all([1, 2].map(() => ps('fin', p, 'check', { check: 'entity', done: true }))); assert.deepEqual(two.map(x => x.status).sort(), [200, 409]);
  });
  test('what is to be billed this month is a list, not an invoice; an invoice that is already there is not asked for twice', async () => {
    const c = C.bill = (await q(`INSERT INTO public.clients (name, short_code, category, contract_status, engagement_status, is_test_fixture) VALUES ($1, $2, 'other', 'active', 'Active Retainer', true) RETURNING id`, [`${TAG} client bill`, CODE()]))[0].id; ok(await prof(c));
    const count = async () => (await q('SELECT count(*)::int AS n FROM public.invoice_preparations'))[0].n, before = await count(), row = async () => (await board()).toBill.find(b => b.clientId === c); assert.deepEqual([(await row()).due, (await row()).waits, (await row()).preparation], [true, true, null]);
    const { sweep } = await sweeper(); await sweep(); await sweep(); assert.equal(await told('fin', `${TAG} client bill is due to be prepared`), 1, 'told once'); assert.equal(await count(), before);
    const i = await checked({ issuedOn: today, dueOn: add(today, 15) }, c); assert.deepEqual([(await row()).waits, (await row()).invoices], [false, [i.number]]); ok(await post('fin', `${F}/invoices`, invoice({ number: i.number, status: 'cancelled', issuedOn: today, dueOn: add(today, 15) }, c)), 201); assert.equal((await row()).waits, true, 'a void invoice does not count');
    ok(await post('fin', `${F}/preparations`, { clientId: c, month, title: 'Monthly fee', fee: 10000 }), 201); assert.deepEqual([(await row()).preparation.status, (await row()).waits], ['draft', false]);
  });
});

describe('money that arrived', () => {
  test('a match never makes an invoice paid; it says that Zoho has to follow', async () => {
    const i = await checked({ total: 1500 }), r = await money(1500, { reference: `${TAG} for ${i.number}` }); assert.deepEqual(r.ideas[0].invoiceId, i.id); assert.ok(r.ideas[0].why.length >= 2);
    const m = ok(await rs('fin', r, 'match', { invoiceId: i.id, amount: 1500 })); assert.equal(m.state, 'matched'); const after = await inv(i.id); assert.deepEqual([after.state, after.paid, after.balance, after.waitsForZoho], ['open', 0, 1500, 1500]);
    const seen = ok(await post('fin', `${F}/invoices`, invoice({ number: i.number, total: 1500, paid: 1500, status: 'paid' })), 201); assert.deepEqual([seen.state, seen.waitsForZoho], ['paid', 0]);
  });
  test('only Finance confirms, unless leadership decides otherwise', async () => {
    const i = await checked(), r = await money(1000); no(await rs('ceo', r, 'match', { invoiceId: i.id, amount: 1000 }), 403); no(await put('fin', `${F}/settings`, { staleDays: 3, accountants: 'leadership' }), 403);
    ok(await put('ceo', `${F}/settings`, { staleDays: 3, accountants: 'leadership' })); ok(await rs('ceo', r, 'match', { invoiceId: i.id, amount: 1000 })); await put('ceo', `${F}/settings`, { staleDays: 3, accountants: 'finance' });
  });
  test('part payments, several invoices, and never more than there is', async () => {
    const a = await checked({ total: 600 }), b = await checked({ total: 900 }), other = await checked({}, C.b); let r = await money(1000, { clientId: C.a });
    no(await rs('fin', r, 'match', { invoiceId: a.id, amount: 700 }), 409); no(await rs('fin', r, 'match', { invoiceId: other.id, amount: 10 }), 409); r = ok(await rs('fin', r, 'match', { invoiceId: a.id, amount: 600 })); assert.deepEqual([r.state, r.rest], ['partly', 400]);
    no(await rs('fin', r, 'match', { invoiceId: b.id, amount: 401 }), 409); r = ok(await rs('fin', r, 'match', { invoiceId: b.id, amount: 400 })); assert.equal(r.state, 'matched');
    const two = await money(5000, { clientId: C.a }); no(await rs('fin', two, 'match', { invoiceId: a.id, amount: 1 }), 409); no(await rs('fin', two, 'match', { invoiceId: b.id, amount: 501 }), 409); assert.ok(!two.ideas.some(x => x.invoiceId === a.id));
    r = ok(await rs('fin', r, 'undo', { matchId: r.matches[0].id, note: 'Wrong invoice' })); assert.equal(r.rest, 600); assert.equal(r.history.at(-1).kind, 'unmatched');
  });
  test('two people matching the last part at once: one of them wins', async () => {
    const i = await checked({ total: 100 }), rr = await Promise.all([money(100), money(100)]), done = await Promise.all(rr.map((r, k) => rs(['fin', 'fay'][k], r, 'match', { invoiceId: i.id, amount: 100 }))); assert.deepEqual(done.map(x => x.status).sort(), [200, 409]);
  });
  test('one reference counts once; cancelled and unchecked invoices take no money; other money is settled with a reason', async () => {
    const ref = `${TAG} Ref-77`; const r = await money(50, { reference: ref }); no(await post('fin', `${F}/receipts`, { receivedOn: today, amount: 50, payer: 'x', reference: `${TAG}ref77` }), 409);
    const c = await checked({ status: 'cancelled' }); no(await rs('fin', r, 'match', { invoiceId: c.id, amount: 50 }), 409); const u = await checked(); await q(`UPDATE public.invoices SET source = 'unchecked', checked_at = NULL WHERE id = $1`, [u.id]); assert.match(no(await rs('fin', r, 'match', { invoiceId: u.id, amount: 50 }), 409), /Check this invoice/);
    no(await rs('fin', r, 'close', { as: 'not_income' }), 400); const closed = ok(await rs('fin', r, 'close', { as: 'not_income', note: 'Refund of a deposit' })); assert.equal(closed.state, 'closed'); const i = await checked(); no(await rs('fin', closed, 'match', { invoiceId: i.id, amount: 5 }), 409); assert.equal(ok(await rs('fin', closed, 'reopen')).state, 'open');
    for (const bad of [{ receivedOn: add(today, 1) }, { amount: 0 }, { reference: 'x' }, { payer: '' }]) no(await post('fin', `${F}/receipts`, { receivedOn: today, amount: 5, payer: 'x', reference: `${TAG} r${++n}`, ...bad }), 400);
  });
});

describe('supplier bills', () => {
  test('asked by operations, approved by leadership, paid by Finance somewhere else', async () => {
    const key = crypto.randomUUID(); let b = await bill('ops', { key, billNumber: `K${n}` }); assert.equal((await bill('ops', { key })).id, b.id, 'the same form twice is one bill'); no(await post('ops', V, { vendor: `${TAG} SUPPLIER`, amount: 700, purpose: 'x', billNumber: b.billNumber.toLowerCase() }), 409);
    no(await bs('ops', b, 'decision', { action: 'approve' }), 403); no(await bs('fin', b, 'paid', { paidOn: today, reference: 'abc' }), 403); b = ok(await bs('ceo', b, 'decision', { action: 'approve' })); assert.ok(await told('fin', 'waiting for payment')); no(await bs('ops', b, 'paid', { paidOn: today, reference: 'abc' }), 403); no(await bs('fin', b, 'paid', { paidOn: today }), 400);
    b = ok(await bs('fin', b, 'paid', { paidOn: today, reference: `${TAG}-OUT` })); assert.deepEqual([b.status, b.paymentRef], ['paid', `${TAG}-OUT`]); no(await bs('ops', b, 'cancel'), 403);
  });
  test('people see their own bills; Finance and leadership all; nobody approves their own; a sent back bill comes again', async () => {
    const own = await bill('boss'), b = await bill('ops'); no(await bs('boss', own, 'decision', { action: 'approve' }), 403); no(await get('ops', `${V}/${own.id}`), 404); for (const w of ['mia', 'view']) no(await get(w, V), 403); assert.ok(ok(await get('fin', V)).bills.some(x => x.id === own.id)); no(await get('real', `${V}/${own.id}`), 404);
    const it = ok(await get('ceo', '/approvals')).items.find(x => x.kind === 'vendor_payment' && x.id === b.id); ok(await post('ceo', `/approvals/vendor_payment/${b.id}/decision`, { action: 'corrections', note: 'Which client?', version: it.version }));
    let c = ok(await get('ops', `${V}/${b.id}`)); assert.equal(c.status, 'returned'); c = ok(await patch('ops', `${V}/${b.id}`, { version: c.version, vendor: c.vendor, amount: 650, purpose: 'Hosting for our own site' })); assert.deepEqual([c.status, c.decidedBy], ['submitted', null]); no(await patch('ops', `${V}/${b.id}`, { version: b.version, vendor: 'x', amount: 1, purpose: 'x' }), 409);
  });
});

describe('reading Zoho (a stand-in on this computer)', () => {
  let server, mode, rows, calls, lg, runs; const env = ['ZOHO_READ_ENABLED', 'ZOHO_CLIENT_ID', 'ZOHO_CLIENT_SECRET', 'ZOHO_REFRESH_TOKEN', 'ZOHO_ORG_ID', 'ZOHO_REGION', 'ZOHO_TEST_BASE', 'ENABLE_DEMO_LOGIN'], was = Object.fromEntries(env.map(k => [k, process.env[k]])), cust = `${TAG}-zc`;
  const z = (more = {}) => ({ invoice_id: `${TAG}-id-${++n}`, invoice_number: `${TAG}-ZB-${n}`, customer_id: cust, customer_name: 'Sun Clinic', status: 'sent', currency_code: 'INR', date: add(today, -20), due_date: add(today, -5), total: 1180, balance: 1180, ...more }), read = async () => { const r = await lg.refresh(pool, U.fin); return r.run; }, one = async x => (await q('SELECT source, status::text, total::float, paid::float, credited::float, client_id FROM public.invoices WHERE external_id = $1', [x.invoice_id]))[0];
  before(async () => {
    const http = await import('node:http'); server = http.createServer((req, res) => {
      calls.push(`${req.method} ${req.url.split('?')[0]}`); const send = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
      if (req.url.startsWith('/oauth')) return send(200, mode === 'revoked' ? { error: 'invalid_code' } : { access_token: 'stand-in' }); if (mode === 'limit') return send(429, {}); if (mode === 'down') return send(500, { secret: 'inside' }); if (mode === 'broken') return send(200, '<html>'); if (mode === 'refused') return send(401, {});
      const page = Number(new URL(req.url, 'http://x').searchParams.get('page')), size = 2; if (mode === 'half' && page === 2) return send(500, {}); send(200, { code: 0, invoices: rows.slice((page - 1) * size, page * size), page_context: { has_more_page: rows.length > page * size } });
    }); await new Promise(r => server.listen(0, '127.0.0.1', r));
    Object.assign(process.env, { ENABLE_DEMO_LOGIN: '', ZOHO_READ_ENABLED: 'yes', ZOHO_CLIENT_ID: 'a', ZOHO_CLIENT_SECRET: 'b', ZOHO_REFRESH_TOKEN: 'c', ZOHO_ORG_ID: 'd', ZOHO_REGION: 'in', ZOHO_TEST_BASE: `http://127.0.0.1:${server.address().port}` });
    lg = await lib('ledger'); mode = 'fine'; rows = []; calls = []; await q('UPDATE public.billing_profiles SET ledger_customer_id = $2 WHERE client_id = $1', [C.a, cust]);
  });
  after(async () => { server.close(); for (const k of env) if (was[k] === undefined) delete process.env[k]; else process.env[k] = was[k]; });
  test('invoices of linked customers are copied; pages are followed; the same answer twice changes nothing; only reading', async () => {
    const [a, b, c, d] = rows = [z(), z({ status: 'partially_paid', balance: 180 }), z({ status: 'paid', balance: 0 }), z({ status: 'void' }), z({ balance: 1000, credits_applied: 180 })]; calls = []; let r = await read(); assert.deepEqual([r.ok, r.seen, r.changed, r.problems.length], [true, 5, 5, 0]);
    assert.deepEqual([(await one(a)).source, (await one(b)).paid, (await one(c)).status, (await one(d)).status, (await one(rows[4])).credited], ['zoho', 1000, 'paid', 'cancelled', 180]); r = await read(); assert.equal(r.changed, 0); assert.ok(calls.every(x => /^(GET \/books|POST \/oauth)/.test(x)), calls.join());
    b.status = 'paid'; b.balance = 0; assert.equal((await read()).changed, 1); assert.equal((await one(b)).status, 'paid'); rows = [a, a]; assert.equal((await read()).changed, 0); assert.ok(await one(b), 'an invoice that is missing in an answer is not deleted');
    no(await post('fin', `${F}/invoices`, invoice({ number: a.invoice_number, total: 1 })), 409); assert.equal((await lg.ledgerConnection(pool, 3)).status, 'connected');
  });
  test('what does not fit is listed and left alone', async () => {
    const mine = await checked({ number: `${TAG}-HAND` }), theirs = await checked({ number: `${TAG}-THEIRS` }, C.b), good = z(); rows = [z({ customer_id: 'stranger' }), z({ currency_code: 'USD' }), z({ total: 'abc' }), z({ balance: 5000 }), z({ status: 'new_state' }), z({ date: '31/12/2026' }), null, z({ invoice_number: theirs.number }), good, z({ invoice_number: mine.number, balance: 180 })];
    const r = await read(); assert.deepEqual([r.ok, r.problems.length, r.changed], [true, 8, 2], JSON.stringify(r.problems)); assert.equal((await one(good)).total, 1180); assert.equal((await one(rows[9])).paid, 1000, 'an invoice checked by hand is taken over'); assert.equal((await q('SELECT client_id FROM public.invoices WHERE id = $1', [theirs.id]))[0].client_id, C.b);
  });
  test('a failure changes nothing, says so without details, and trying again works', async () => {
    const x = z(), more = [z(), z(), z()]; rows = [x, ...more];
    for (const [m, status] of [['down', 'error'], ['broken', 'error'], ['limit', 'error'], ['half', 'error'], ['refused', 'needs_authorization'], ['revoked', 'needs_authorization']]) { mode = m; const r = await read(), c = await lg.ledgerConnection(pool, 3); assert.deepEqual([r.ok, c.status, await one(x)], [false, status, undefined], m); assert.ok(!/inside|127\.0|token/.test(JSON.stringify(c)), 'no detail of the other side'); }
    mode = 'fine'; assert.equal((await read()).ok, true); assert.ok(await one(x)); assert.equal((await lg.ledgerConnection(pool, 3)).status, 'connected');
  });
  test('two readings at once are one; without the flag it is simply not connected', async () => {
    rows = [z()]; const both = await Promise.all([lg.refresh(pool, U.fin), lg.refresh(pool, U.fin)]); assert.ok(both.some(r => !r.busy)); assert.equal((await q('SELECT count(*)::int AS n FROM public.invoices WHERE external_id = $1', [rows[0].invoice_id]))[0].n, 1);
    process.env.ZOHO_READ_ENABLED = ''; const c = await lg.ledgerConnection(pool, 3); assert.deepEqual([c.status, c.missing], ['not_connected', ['ZOHO_READ_ENABLED=yes']]); assert.equal(c.mode, null);
  });
});
