import { Actor, canSeeFinance, isLeadershipRole, isMarketer, isStaffRole } from './access';
import { addDays, businessDay, daysBetween } from './businessDate';
import { involvedClientSql } from './clientAccess';
import { Db } from './hrPolicy';

// Advertising accounts: what is left on them, how long it lasts, and recharge requests.
// This is the clients' advertising money. It is never added to or compared with retainers, and seeing it gives no access to agency revenue.
export interface Settings { lowDays: number; criticalDays: number; staleDays: number; approvers: 'leadership' | 'operations'; confirmedAt: string | null; confirmedBy: string | null }
export const loadAdSettings = async (db: Db): Promise<Settings> => (await db.query(`SELECT s.low_days AS "lowDays", s.critical_days AS "criticalDays", s.stale_days AS "staleDays", s.approvers, s.confirmed_at AS "confirmedAt", u.name AS "confirmedBy" FROM public.ad_fund_settings s LEFT JOIN public.users u ON u.id = s.confirmed_by`)).rows[0];

export type AdUser = Actor & { demoGroup?: string | null };
/** Staff and Finance see every ad account; performance marketing only those of clients they work with. Nobody else sees any. */
export const seesAdFunds = (u: Actor) => isStaffRole(u.role) || isMarketer(u) || canSeeFinance(u);
/** Balances, spend, requests and the final check: the people who run the campaigns. */
export const runsAds = (u: Actor) => isStaffRole(u.role) || isMarketer(u);
export const approvesRecharge = (u: Actor, s: Settings) => isLeadershipRole(u.role) || (u.role === 'ops' && s.approvers === 'operations');
/** Payments are made outside IGT OS and written down by the people who handle company money. */
export const recordsPayment = canSeeFinance;
/** SQL: this ad account is inside my scope. Binds: my id, "sees all", "is a fixture account". Real staff never see the clients that tests create. */
const scope = (i: number) => `c.archived_at IS NULL AND ($${i + 2}::boolean OR NOT COALESCE(c.is_test_fixture, false)) AND ($${i + 1}::boolean OR ${involvedClientSql('c', i)})`;
const scopeArgs = (u: AdUser) => [u.id, isStaffRole(u.role) || canSeeFinance(u), u.demoGroup === 'fixture'];

const STEPS_DAYS = 14, NEEDED_DAYS = 3; // spend of the last 14 days before the balance was seen, and at least 3 recorded days, make a usable average
export interface Check { id: string; amount: number; seenAt: string; source: string; note: string | null; by: string | null }
export interface Spend { id: string; from: string; to: string; amount: number; source: string; by: string | null }
export type Level = 'critical' | 'low' | 'ok' | 'unknown';
export interface Estimate { level: Level; left: number | null; days: number | null; perDay: number | null; why: string | null; stale: boolean; verified: boolean }
/** How long the money lasts. An answer is given only when the figures can be compared; otherwise it says what is missing. It is always an estimate. */
export function estimate(a: { billingMode: string | null; creditLimit: number | null }, check: Check | null, spend: Spend[], s: Settings, today = businessDay()): Estimate {
  const no = (why: string, more: Partial<Estimate> = {}): Estimate => ({ level: 'unknown', left: null, days: null, perDay: null, stale: false, verified: true, ...more, why });
  if (!check) return no('No balance recorded yet', { verified: false });
  if (check.source === 'imported') return no('This figure has no source. Check it on the platform.', { verified: false });
  const seen = businessDay(new Date(check.seenAt)), age = daysBetween(seen, today), stale = age > s.staleDays;
  if (!a.billingMode) return no('Nobody has said whether this account is paid in advance', { stale });
  if (a.billingMode === 'postpaid' && a.creditLimit === null) return no('Paid afterwards, and no limit is recorded', { stale });
  const left = a.billingMode === 'prepaid' ? check.amount : Math.round((a.creditLimit! - check.amount) * 100) / 100;
  if (left <= 0) return { level: 'critical', left, days: 0, perDay: null, why: null, stale, verified: true };
  if (stale) return no(`The balance is ${age} days old`, { stale, left });
  const used = spend.filter(x => x.to <= today && x.from >= addDays(seen, -STEPS_DAYS)), covered = used.reduce((n, x) => n + daysBetween(x.from, x.to) + 1, 0), perDay = covered ? used.reduce((n, x) => n + x.amount, 0) / covered : 0;
  if (covered < NEEDED_DAYS) return no(covered ? `Spend is recorded for only ${covered} ${covered === 1 ? 'day' : 'days'}` : 'No recent spend recorded', { left });
  if (perDay === 0) return no('Nothing was spent recently', { left });
  const days = Math.max(0, Math.floor(left / perDay) - age); // the days since the balance was seen are gone already
  return { level: days <= s.criticalDays ? 'critical' : days <= s.lowDays ? 'low' : 'ok', left, days, perDay: Math.round(perDay * 100) / 100, why: null, stale, verified: true };
}

export interface Recharge {
  id: string; number: number; accountId: string; amount: number; currency: string; reason: string; neededBy: string | null; status: string; context: any; version: number; requestedById: string | null; requestedBy: string | null; submittedAt: string | null;
  decidedBy: string | null; decidedAt: string | null; decisionNote: string | null; paidAmount: number | null; paidOn: string | null; paymentRef: string | null; paidBy: string | null; paidAt: string | null; failureNote: string | null; failedAt: string | null;
  confirmedBy: string | null; confirmedAt: string | null; createdAt: string; evidence: number;
}
export interface AdAccount {
  id: string; clientId: string; clientName: string; branchId: string | null; branchName: string | null; platform: string; label: string; billingMode: 'prepaid' | 'postpaid' | null; payer: string | null; currency: string; creditLimit: number | null; accessAccountId: string | null; closedAt: string | null; version: number;
  check: Check | null; estimate: Estimate; month: string; budget: { amount: number; approvedBy: string; approvedOn: string; note: string | null; by: string | null } | null; spent: { amount: number; until: string } | null; spend: Spend[]; open: Recharge | null; rights: { run: boolean; manage: boolean };
}
const RECHARGE = `SELECT r.id, r.number, r.account_id AS "accountId", r.amount::float, r.currency, r.reason, r.needed_by AS "neededBy", r.status, r.context, r.version, r.requested_by AS "requestedById", q.name AS "requestedBy", r.submitted_at AS "submittedAt", d.name AS "decidedBy", r.decided_at AS "decidedAt", r.decision_note AS "decisionNote",
    r.paid_amount::float AS "paidAmount", r.paid_on AS "paidOn", r.payment_ref AS "paymentRef", p.name AS "paidBy", r.paid_at AS "paidAt", r.failure_note AS "failureNote", r.failed_at AS "failedAt", f.name AS "confirmedBy", r.confirmed_at AS "confirmedAt", r.created_at AS "createdAt", (SELECT count(*)::int FROM public.record_evidence e WHERE e.recharge_id = r.id) AS evidence
  FROM public.ad_recharges r LEFT JOIN public.users q ON q.id = r.requested_by LEFT JOIN public.users d ON d.id = r.decided_by LEFT JOIN public.users p ON p.id = r.paid_by LEFT JOIN public.users f ON f.id = r.confirmed_by`;
export const OPEN = ['submitted', 'returned', 'approved', 'paid', 'failed'];
/** A draft belongs to the person who wrote it, until it is sent. */
export const loadRecharges = async (db: Db, u: AdUser, accountIds: string[], id?: string): Promise<Recharge[]> =>
  (await db.query(`${RECHARGE} WHERE r.account_id = ANY($1::uuid[]) AND (r.status <> 'draft' OR r.requested_by = $2) AND ($3::uuid IS NULL OR r.id = $3) ORDER BY r.number DESC`, [accountIds, u.id, id ?? null])).rows;

export async function loadAccounts(db: Db, u: AdUser, s: Settings, id?: string): Promise<AdAccount[]> {
  if (!seesAdFunds(u)) return [];
  const rows = (await db.query(`SELECT a.id, a.client_id AS "clientId", c.name AS "clientName", a.branch_id AS "branchId", b.name AS "branchName", a.platform, a.label, a.billing_mode AS "billingMode", a.payer, a.currency, a.credit_limit::float AS "creditLimit", a.access_account_id AS "accessAccountId", a.closed_at AS "closedAt", a.version
    FROM public.ad_accounts a JOIN public.clients c ON c.id = a.client_id LEFT JOIN public.client_branches b ON b.id = a.branch_id WHERE ${scope(1)} AND ($4::uuid IS NULL OR a.id = $4) ORDER BY c.name, a.platform, a.label`, [...scopeArgs(u), id ?? null])).rows;
  const ids = rows.map(r => r.id), today = businessDay(), month = `${today.slice(0, 7)}-01`; if (!ids.length) return [];
  const [checks, spend, budgets, open] = [
    (await db.query(`SELECT DISTINCT ON (k.account_id) k.account_id, k.id, k.amount::float, k.seen_at AS "seenAt", k.source, k.note, u.name AS "by" FROM public.ad_balance_checks k LEFT JOIN public.users u ON u.id = k.recorded_by WHERE k.account_id = ANY($1::uuid[]) ORDER BY k.account_id, k.seen_at DESC, k.created_at DESC`, [ids])).rows,
    (await db.query(`SELECT x.account_id, x.id, x.from_day AS "from", x.to_day AS "to", x.amount::float, x.source, u.name AS "by" FROM public.ad_spend x LEFT JOIN public.users u ON u.id = x.recorded_by WHERE x.account_id = ANY($1::uuid[]) AND x.voided_at IS NULL AND x.to_day >= $2::date - 62 ORDER BY x.to_day DESC`, [ids, today])).rows,
    (await db.query(`SELECT DISTINCT ON (x.account_id) x.account_id, x.amount::float, x.approved_by AS "approvedBy", x.approved_on AS "approvedOn", x.note, u.name AS "by" FROM public.ad_budgets x LEFT JOIN public.users u ON u.id = x.recorded_by WHERE x.account_id = ANY($1::uuid[]) AND x.month = $2 ORDER BY x.account_id, x.created_at DESC`, [ids, month])).rows,
    (await db.query(`${RECHARGE} WHERE r.account_id = ANY($1::uuid[]) AND r.status = ANY($2)`, [ids, OPEN])).rows as Recharge[],
  ];
  return rows.map(r => {
    const strip = ({ account_id, ...x }: any) => x, check = checks.filter(k => k.account_id === r.id).map(strip)[0] ?? null, mine: Spend[] = spend.filter(x => x.account_id === r.id).map(strip), now = mine.filter(x => x.from >= month);
    return {
      ...r, check, estimate: estimate(r, check, mine, s, today), month, budget: budgets.filter(b => b.account_id === r.id).map(strip)[0] ?? null, spent: now.length ? { amount: Math.round(now.reduce((n, x) => n + x.amount, 0) * 100) / 100, until: now[0].to } : null, spend: mine,
      open: open.find(o => o.accountId === r.id) ?? null, rights: { run: runsAds(u) && !r.closedAt, manage: isStaffRole(u.role) },
    };
  });
}
/** What somebody may do with a request at this moment. The routes ask the same question again before they act. */
export const rechargeRights = (u: AdUser, r: Pick<Recharge, 'status' | 'requestedById'>, s: Settings) => {
  const mine = r.requestedById === u.id, staff = isStaffRole(u.role), is = (...x: string[]) => x.includes(r.status);
  return {
    edit: is('draft', 'returned') && mine, submit: is('draft', 'returned') && mine, takeBack: is('submitted') && mine, decide: is('submitted') && !mine && approvesRecharge(u, s), cancel: is('draft', 'submitted', 'returned', 'approved', 'failed') && (mine || (staff && !is('draft'))),
    pay: is('approved', 'failed') && recordsPayment(u), fail: is('approved', 'paid') && recordsPayment(u), confirm: is('paid') && runsAds(u), evidence: !is('cancelled', 'rejected') && (mine || staff || recordsPayment(u)),
  };
};
export const money = (n: number, currency: string) => (currency === 'INR' ? `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}` : `${currency} ${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`);
export const AD_PLATFORM: Record<string, string> = { google_ads: 'Google Ads', meta_ads: 'Meta Ads', other: 'Other platform' };
