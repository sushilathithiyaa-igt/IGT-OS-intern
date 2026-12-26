import { PoolClient } from 'pg';
import type { DemoTools } from './demo-app-data';
import { addDays, businessDay } from './lib/businessDate';

// Fictional advertising accounts for the ISOLATED demo database: enough, low, almost empty, used up, too old, not checked, paid afterwards, several branches, and one recharge at every step.
// Runs once per database, so nothing a visitor changes is put back. No figure, reference or person below is real.
type Ins = (table: string, row: Record<string, any>, raw?: Record<string, string>) => Promise<void>;
const CEO = 1, COO = 2, MARKETER = 9, FINANCE = 19;
// key, client, branch, platform, name, way of paying, limit, last balance, days since it was seen, spend a day, budget
type A = [string, string, string | null, 'google_ads' | 'meta_ads', string, 'prepaid' | 'postpaid', number | null, number, number, number, number | null];
const ACCOUNTS: A[] = [
  ['iron-meta', 'IRON', 'Central Gym', 'meta_ads', 'IronForge Meta ads', 'prepaid', null, 18200, 0, 1900, 60000],
  ['iron-google', 'IRON', 'East Gym', 'google_ads', 'IronForge search ads', 'prepaid', null, 5400, 0, 1300, 40000],
  ['visn-meta', 'VISN', 'Main Street', 'meta_ads', 'Visionary Meta ads', 'prepaid', null, 1800, 0, 1200, 36000],
  ['visn-google', 'VISN', 'Airport Road', 'google_ads', 'Visionary search ads', 'prepaid', null, 2600, 1, 900, null],
  ['lexa-google', 'LEXA', null, 'google_ads', 'Lexa search ads', 'postpaid', 25000, 8900, 0, 1500, 45000],
  ['luma-google', 'LUMA', 'Lakeside', 'google_ads', 'Lumina search ads', 'prepaid', null, 14000, 8, 1100, 30000],
  ['luma-meta', 'LUMA', 'Hilltop', 'meta_ads', 'Lumina Meta ads', 'prepaid', null, 900, 2, 1000, 30000],
  ['novd-google', 'NOVD', null, 'google_ads', 'Nova search ads', 'prepaid', null, 0, 0, 800, 24000],
];
// account, amount, reason, needed in days, status, days since it was asked for
const RECHARGES: [string, number, string, number, string, number][] = [
  ['visn-meta', 25000, 'The eye camp campaign runs until the end of the month.', 1, 'submitted', 0], ['visn-google', 15000, 'Searches for the new branch are growing.', 2, 'failed', 3],
  ['luma-meta', 20000, 'The camp posts are doing well and should go on.', 0, 'paid', 3], ['iron-meta', 30000, 'New year offers start next week.', 6, 'completed', 9], ['lexa-google', 12000, 'Move part of the spend forward.', 5, 'returned', 1],
];

export async function seedAds(db: PoolClient, ins: Ins, { uid, U }: DemoTools) {
  const id = (key: string) => uid(`ad:${key}`); if ((await db.query('SELECT 1 FROM public.ad_accounts WHERE id = $1', [id(ACCOUNTS[0][0])])).rowCount) return;
  const today = businessDay(), month = `${today.slice(0, 7)}-01`, ago = (days: number, hours = 0) => `now() - interval '${days * 24 + hours} hours'`;
  for (const [key, client, branch, platform, label, mode, limit, balance, age, perDay, budget] of ACCOUNTS) {
    const branchId = branch ? (await db.query('SELECT id FROM public.client_branches WHERE client_id = $1 AND name = $2', [uid(`client:${client}`), branch])).rows[0]?.id ?? null : null;
    await ins('ad_accounts', { id: id(key), client_id: uid(`client:${client}`), branch_id: branchId, platform, label, billing_mode: mode, payer: key.startsWith('lexa') ? 'agency' : 'client', credit_limit: limit, created_by: U(COO) }, { created_at: ago(60), updated_at: ago(60) });
    await ins('ad_balance_checks', { id: id(`${key}:before`), account_id: id(key), amount: balance + perDay * 4, source: 'platform', recorded_by: U(MARKETER) }, { seen_at: ago(age + 4), created_at: ago(age + 4) });
    if (key !== 'iron-meta') await ins('ad_balance_checks', { id: id(`${key}:now`), account_id: id(key), amount: balance, source: 'platform', recorded_by: U(MARKETER) }, { seen_at: ago(age, age ? 0 : 1), created_at: ago(age, age ? 0 : 1) });
    for (let i = 1; i <= 9; i++) await ins('ad_spend', { id: id(`${key}:spend:${i}`), account_id: id(key), from_day: addDays(today, -age - i), to_day: addDays(today, -age - i), amount: Math.round(perDay * (0.9 + ((i * 7) % 5) / 20)), source: 'platform', recorded_by: U(MARKETER) });
    if (budget) await ins('ad_budgets', { id: id(`${key}:budget`), account_id: id(key), month, amount: budget, approved_by: 'Contact person at the client', approved_on: month > today ? today : month, recorded_by: U(COO) });
  }
  // an older figure nobody has checked, as the upgrade leaves it
  await ins('ad_accounts', { id: id('mrdn-meta'), client_id: uid('client:MRDN'), platform: 'meta_ads', label: 'Meta' });
  await ins('ad_balance_checks', { id: id('mrdn-meta:old'), account_id: id('mrdn-meta'), amount: 7400, source: 'imported', note: 'Taken over from the older list. Please check it on the platform.' }, { seen_at: ago(40) });

  for (const [key, amount, reason, needed, status, days] of RECHARGES) {
    const rid = id(`${key}:recharge`), a = ACCOUNTS.find(x => x[0] === key)!, decided = status !== 'submitted', paid = ['paid', 'failed', 'completed'].includes(status), done = status === 'completed', ref = `DEMO-REF-${key.toUpperCase()}`; let n = 0;
    if (done) await ins('ad_balance_checks', { id: id(`${key}:now`), account_id: id(key), amount: a[7], source: 'platform', recorded_by: U(MARKETER) }, { seen_at: ago(0, 1), created_at: ago(0, 1) });
    const context = { balance: { amount: a[7], seenAt: new Date(Date.now() - (days + 1) * 864e5).toISOString(), source: 'platform' }, billingMode: a[5], left: a[5] === 'prepaid' ? a[7] : a[6]! - a[7], days: Math.floor((a[5] === 'prepaid' ? a[7] : a[6]! - a[7]) / a[9]), perDay: a[9], why: null, budget: a[10], spent: null };
    await ins('ad_recharges', { id: rid, account_id: id(key), amount, currency: 'INR', reason, needed_by: addDays(today, needed), status, context: JSON.stringify(context), version: 5, requested_by: U(MARKETER), decided_by: decided ? U(CEO) : null, decision_note: status === 'returned' ? 'Which campaign is this for? Please name it.' : null,
      paid_amount: paid ? amount : null, paid_on: paid ? addDays(today, -Math.max(0, days - 1)) : null, payment_ref: paid ? ref : null, paid_by: paid ? U(FINANCE) : null, failure_note: status === 'failed' ? 'The bank did not accept the transfer. Try again after checking the daily limit.' : null, confirmed_by: done ? U(MARKETER) : null, balance_check_id: done ? id(`${key}:now`) : null },
      { created_at: ago(days, 2), submitted_at: ago(days, 2), ...(decided ? { decided_at: ago(days, 0) } : {}), ...(paid ? { paid_at: ago(Math.max(0, days - 1)) } : {}), ...(status === 'failed' ? { failed_at: ago(days - 2) } : {}), ...(done ? { confirmed_at: ago(0, 1) } : {}) });
    const log = (kind: string, by: number, at: string, note: string | null = null) => ins('record_events', { id: id(`${key}:event:${n++}`), recharge_id: rid, kind, note, version: n, actor_id: U(by) }, { created_at: at });
    await log('drafted', MARKETER, ago(days, 3)); await log('submitted', MARKETER, ago(days, 2)); if (decided) await log(status === 'returned' ? 'returned' : 'approved', CEO, ago(days), status === 'returned' ? 'Which campaign is this for? Please name it.' : null);
    if (paid) { await log('paid', FINANCE, ago(Math.max(0, days - 1))); await ins('record_evidence', { id: id(`${key}:receipt`), recharge_id: rid, label: 'Transfer receipt (example)', url: 'https://example.com/receipt', added_by: U(FINANCE) }); }
    if (status === 'failed') await log('payment_failed', FINANCE, ago(days - 2), 'The bank did not accept the transfer. Try again after checking the daily limit.'); if (done) await log('balance_confirmed', MARKETER, ago(0, 1));
  }
}
