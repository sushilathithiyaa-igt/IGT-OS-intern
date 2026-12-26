import { addMonths, businessDay, daysBetween } from './businessDate';
import { CountedDay, countedDays, Db, LeaveType, leaveYearOf, loadPolicy, missingForLeave, nextYear, Policy } from './hrPolicy';

// Leave balances. The balance is the sum of leave_ledger, which is append-only. Credits and lapses come from the APPROVED policy and are written
// when somebody looks or asks, each once. A pending request reserves its paid days but changes no balance; only an approval writes to the ledger.
const num = (v: unknown) => Number(v ?? 0);
const round = (n: number) => Math.round(n * 100) / 100;
const halfDown = (n: number) => Math.floor(Math.max(0, n) * 2 + 1e-9) / 2;
const SYSTEM = 'Approved leave policy';

/** One person's leave is changed by one request at a time. Call inside a transaction. */
export const lockLeave = (db: Db, userId: string) => db.query(`SELECT pg_advisory_xact_lock(hashtext('leave:' || $1))`, [userId]);

export interface LedgerRow { userId: string; type: string; entry: string; days: number; unpaid?: number; date: string; period?: string | null; requestId?: number | null; reason: string; actorId?: string | null; actorName: string }
export const addLedger = (db: Db, r: LedgerRow) => db.query(
  `INSERT INTO public.leave_ledger (user_id, leave_type, entry, days, unpaid_days, effective_date, period, request_id, reason, actor_id, actor_name)
   VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) ON CONFLICT DO NOTHING RETURNING id`,
  [r.userId, r.type, r.entry, r.days, r.unpaid ?? 0, r.date, r.period ?? null, r.requestId ?? null, r.reason, r.actorId ?? null, r.actorName]);

const total = async (db: Db, userId: string, type: string, where: string, args: unknown[]) =>
  num((await db.query(`SELECT COALESCE(sum(days), 0) AS n FROM public.leave_ledger WHERE user_id = $1 AND leave_type = $2 AND ${where}`, [userId, type, ...args])).rows[0].n);

async function employment(db: Db, userId: string) {
  const r = (await db.query('SELECT joining_date, exit_date FROM public.employee_records WHERE user_id = $1', [userId])).rows[0];
  return { joined: r?.joining_date as string | null ?? null, left: r?.exit_date as string | null ?? null };
}

/** Writes the credits and lapses the approved policy has produced up to today. Needs lockLeave. Without a joining date nothing is credited. */
export async function syncLeave(db: Db, userId: string, p: Policy, today = businessDay()): Promise<void> {
  if (missingForLeave(p).length) return;
  const { joined, left } = await employment(db, userId), from = p.leave_tracking_from!;
  for (const t of p.leave_types!.filter(x => x.paid && x.active)) {
    for (let y = leaveYearOf(from, p.leave_year_start!); y <= today; y = nextYear(y)) {
      // 1. what was left at the end of the year before: keep up to the limit, the rest lapses
      if (y > from) {
        const closing = await total(db, userId, t.code, 'effective_date < $3', [y]);
        const lapse = async (key: string, date: string, target: number, reason: string) => {
          const posted = -(await total(db, userId, t.code, `entry = 'expiry' AND period = $3`, [key])), diff = round(target - posted);
          if (diff) await addLedger(db, { userId, type: t.code, entry: 'expiry', days: -diff, date, period: key, reason: diff > 0 ? reason : `${reason} (put right after a later change)`, actorName: SYSTEM });
        };
        await lapse(`year:${y}`, y, Math.max(0, closing - t.carryMax), `Lapsed at the end of the leave year: at most ${t.carryMax} days carry forward`);
        const until = t.carryMonths ? addMonths(y, t.carryMonths) : null;
        if (until && until <= today) {
          const used = -(await total(db, userId, t.code, `entry IN ('leave', 'restored') AND effective_date >= $3 AND effective_date < $4`, [y, until]));
          await lapse(`carried:${y}`, until, Math.max(0, Math.min(Math.max(0, closing), t.carryMax) - Math.max(0, used)), `Carried-forward days not used within ${t.carryMonths} months`);
        }
      }
      // 2. this year's credit
      const employed = (d: string) => !!joined && joined <= d && (!left || left >= d);
      if (t.accrual === 'yearly') {
        if (y >= from && employed(y) && t.yearlyDays) await addLedger(db, { userId, type: t.code, entry: 'accrual', days: t.yearlyDays, date: y, period: y, reason: `Entitlement for the leave year: ${t.yearlyDays} days`, actorName: SYSTEM });
      } else for (let k = 1; k <= 12; k++) {
        const m = addMonths(y, k - 1), days = round(round((k * t.yearlyDays) / 12) - round(((k - 1) * t.yearlyDays) / 12));
        if (m >= from && m <= today && employed(m) && days) await addLedger(db, { userId, type: t.code, entry: 'accrual', days, date: m, period: m.slice(0, 7), reason: `Monthly credit, ${k} of 12 (${t.yearlyDays} days a year)`, actorName: SYSTEM });
      }
    }
  }
}

const pendingPaid = async (db: Db, userId: string, type: string, from: string, to: string, except?: number) =>
  num((await db.query(`SELECT COALESCE(sum(d.paid), 0) AS n FROM public.leave_days d JOIN public.leave_requests r ON r.id = d.request_id
     WHERE r.user_id = $1 AND r.type = $2 AND r.status = 'pending' AND d.date >= $3 AND d.date < $4 AND r.id <> $5`, [userId, type, from, to, except ?? 0])).rows[0].n);

export interface Balance { code: string; name: string; paid: boolean; yearlyDays: number; accrual: string; carryMax: number; carryMonths: number | null; opening: number; accrued: number; expired: number; adjusted: number; used: number; unpaidUsed: number; remaining: number; pending: number; available: number }
/** This leave year's figures. opening + accrued + adjusted - expired - used = remaining; remaining - pending = available. */
export async function balancesOf(db: Db, userId: string, p: Policy, today = businessDay()): Promise<Balance[]> {
  if (missingForLeave(p).length) return [];
  const y = leaveYearOf(today, p.leave_year_start!), end = nextYear(y);
  const rows = (await db.query(
    `SELECT leave_type, COALESCE(sum(days) FILTER (WHERE effective_date < $2 OR entry = 'opening'), 0) AS opening,
            COALESCE(sum(days) FILTER (WHERE effective_date >= $2 AND entry = 'accrual'), 0) AS accrued, COALESCE(-sum(days) FILTER (WHERE effective_date >= $2 AND entry = 'expiry'), 0) AS expired,
            COALESCE(sum(days) FILTER (WHERE effective_date >= $2 AND entry = 'adjustment'), 0) AS adjusted, COALESCE(-sum(days) FILTER (WHERE effective_date >= $2 AND entry IN ('leave', 'restored')), 0) AS used,
            COALESCE(sum(unpaid_days) FILTER (WHERE effective_date >= $2), 0) AS unpaid, COALESCE(sum(days), 0) AS remaining
       FROM public.leave_ledger WHERE user_id = $1 AND effective_date < $3 GROUP BY leave_type`, [userId, y, end])).rows;
  const out: Balance[] = [];
  for (const t of p.leave_types!.filter(x => x.active || rows.some(r => r.leave_type === x.code))) {
    const r = rows.find(x => x.leave_type === t.code) ?? {}, pending = t.paid ? await pendingPaid(db, userId, t.code, '2000-01-01', end) : 0, remaining = round(num(r.remaining));
    out.push({ code: t.code, name: t.name, paid: t.paid, yearlyDays: t.yearlyDays, accrual: t.accrual, carryMax: t.carryMax, carryMonths: t.carryMonths, opening: num(r.opening), accrued: num(r.accrued), expired: num(r.expired), adjusted: num(r.adjusted),
      used: num(r.used), unpaidUsed: num(r.unpaid), remaining, pending, available: round(remaining - pending) });
  }
  return out;
}

export interface Split { decided: boolean; why: string | null; days: number | null; paid: number | null; unpaid: number | null; available: number | null; exhausted: boolean; perDay: (CountedDay & { paid: number | null })[] }
const undecided = (why: string): Split => ({ decided: false, why, days: null, paid: null, unpaid: null, available: null, exhausted: false, perDay: [] });
export class LeaveError extends Error { constructor(public status: number, message: string) { super(message); } }

/** What the approved policy makes of these dates: paid first, day by day, then unpaid. Needs lockLeave + syncLeave. */
export async function splitLeave(db: Db, userId: string, p: Policy, req: { type: string; from: string; to: string; part: string; id?: number }, today = businessDay()): Promise<Split> {
  const missing = missingForLeave(p);
  if (missing.length) return undecided(`Paid or unpaid cannot be shown yet. Waiting for a company decision on: ${missing.join(', ')}.`);
  if (req.from < p.leave_tracking_from!) return undecided(`Leave balances are kept from ${p.leave_tracking_from}. Earlier leave is not calculated.`);
  const t: LeaveType | undefined = p.leave_types!.find(x => x.code === req.type);
  if (!t) return undecided('This leave type is not in the approved policy.');
  const counted = countedDays(p, req.from, req.to, req.part);
  if (!counted.length) throw new LeaveError(400, 'These dates are all days off, so no leave is needed.');
  const startMonth = p.leave_year_start!, current = leaveYearOf(today, startMonth), after = nextYear(current), limit = nextYear(after);
  if (counted[counted.length - 1].date >= limit) return undecided('These dates are beyond the next leave year, so the balance for them is not known yet.');

  const years = [...new Set(counted.map(d => leaveYearOf(d.date, startMonth)))], perDay: Split['perDay'] = [];
  let available = 0, first: number | null = null, carriedInto: number | null = null;
  const now = t.paid ? round((await total(db, userId, t.code, 'effective_date < $3', [after])) - (await pendingPaid(db, userId, t.code, '2000-01-01', after, req.id))) : 0;
  for (const y of years) {
    if (!t.paid) available = 0;
    else if (y === current) available = now;
    else if (y < current) { // the year is closed: what it left behind, as long as it has not been used since
      const closing = await total(db, userId, t.code, 'effective_date < $3', [nextYear(y)]), lapsed = -(await total(db, userId, t.code, `entry = 'expiry' AND effective_date >= $3`, [nextYear(y)]));
      available = Math.min(closing, lapsed + Math.max(0, now));
    } else { // next year: what may carry forward plus the credit the policy gives on its first day
      const left = carriedInto ?? now, { joined, left: exit } = await employment(db, userId);
      const credit = t.accrual === 'yearly' && joined && joined <= y && (!exit || exit >= y) ? t.yearlyDays : 0;
      available = Math.min(Math.max(0, left), t.carryMax) + credit + (await total(db, userId, t.code, 'effective_date >= $3 AND effective_date < $4', [y, nextYear(y)])) - (await pendingPaid(db, userId, t.code, y, nextYear(y), req.id));
    }
    available = Math.max(0, round(available)); first ??= available;
    for (const d of counted.filter(c => leaveYearOf(c.date, startMonth) === y)) {
      const paid = Math.min(d.portion, halfDown(available));
      available = round(available - paid); perDay.push({ ...d, paid });
    }
    if (y === current) carriedInto = available;
  }
  const days = perDay.reduce((n, d) => n + d.portion, 0), paid = perDay.reduce((n, d) => n + d.paid!, 0);
  return { decided: true, why: t.paid ? null : `${t.name} is unpaid under the approved policy.`, days, paid, unpaid: round(days - paid), available: t.paid ? first : null, exhausted: t.paid && halfDown(first!) === 0, perDay };
}

export async function storeSplit(db: Db, requestId: number, s: Split) {
  await db.query('DELETE FROM public.leave_days WHERE request_id = $1', [requestId]);
  if (s.perDay.length) await db.query(`INSERT INTO public.leave_days (request_id, date, portion, paid) SELECT $1, d, n, k FROM unnest($2::date[], $3::numeric[], $4::numeric[]) AS x(d, n, k)`,
    [requestId, s.perDay.map(d => d.date), s.perDay.map(d => d.portion), s.perDay.map(d => d.paid)]);
  await db.query('UPDATE public.leave_requests SET days = $2, paid_days = $3, unpaid_days = $4 WHERE id = $1', [requestId, s.days, s.paid, s.unpaid]);
}

/** The approved request reaches the balance: one row for each leave year it touches. */
export async function postLeave(db: Db, r: { id: number; user_id: string; type: string }, p: Policy, s: Split, actor: { id: string; name: string }, reason: string) {
  if (!s.decided) return;
  for (const y of new Set(s.perDay.map(d => leaveYearOf(d.date, p.leave_year_start!)))) {
    const own = s.perDay.filter(d => leaveYearOf(d.date, p.leave_year_start!) === y), paid = own.reduce((n, d) => n + d.paid!, 0);
    await addLedger(db, { userId: r.user_id, type: r.type, entry: 'leave', days: -paid, unpaid: round(own.reduce((n, d) => n + d.portion, 0) - paid), date: own[0].date, requestId: r.id, reason, actorId: actor.id, actorName: actor.name });
  }
}
/** Gives back exactly what the request took, on the same dates. */
export async function restoreLeave(db: Db, r: { id: number; user_id: string; type: string }, actor: { id: string; name: string }, reason: string) {
  const taken = (await db.query(`SELECT effective_date, sum(days) AS days, sum(unpaid_days) AS unpaid FROM public.leave_ledger WHERE request_id = $1 GROUP BY effective_date HAVING sum(days) <> 0 OR sum(unpaid_days) <> 0`, [r.id])).rows;
  for (const t of taken) await addLedger(db, { userId: r.user_id, type: r.type, entry: 'restored', days: -num(t.days), unpaid: -num(t.unpaid), date: t.effective_date, requestId: r.id, reason, actorId: actor.id, actorName: actor.name });
}

/** Another waiting or approved request that shares a day (two different halves of one day do not clash). */
export async function clashingLeave(db: Db, userId: string, from: string, to: string, part: string) {
  return (await db.query(
    `SELECT id, type, from_date, to_date, status, day_part FROM public.leave_requests WHERE user_id = $1 AND status IN ('pending', 'approved') AND from_date <= $3 AND to_date >= $2
        AND NOT ($4 <> 'full' AND day_part <> 'full' AND day_part <> $4) LIMIT 1`, [userId, from, to, part])).rows[0] ?? null;
}
export const calendarDays = (from: string, to: string, part: string) => (part === 'full' ? daysBetween(from, to) + 1 : 0.5);
export { loadPolicy };
