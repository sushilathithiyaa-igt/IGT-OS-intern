import { canSeeFinance, isLeadershipRole } from './access';
import type { Me } from './approvals';
import { addDays, businessDay, daysBetween } from './businessDate';
import type { Db } from './hrPolicy';

// The rules of the finance pages. Zoho says what an invoice is worth and whether it is paid; a match says that Finance found the money. The two are never mixed.
export interface FinSettings { staleDays: number; accountants: 'finance' | 'leadership'; confirmedAt: string | null }
export const loadFinSettings = async (db: Db): Promise<FinSettings> => (await db.query('SELECT stale_days AS "staleDays", accountants, confirmed_at AS "confirmedAt" FROM public.finance_settings')).rows[0];
/** Confirms payments and tax: the Finance department, and leadership only when leadership decided so. */
export const isAccountant = (u: Me, s: FinSettings) => u.role !== 'viewer' && canSeeFinance(u) && (u.department === 'finance' || (s.accountants === 'leadership' && isLeadershipRole(u.role)));
export const round = (n: number) => Math.round(n * 100) / 100;

export interface Invoice {
  id: string; number: string; clientId: string; clientName: string; status: string; total: number; paid: number; credited: number; balance: number; issuedOn: string | null; dueOn: string | null;
  source: 'unchecked' | 'manual' | 'zoho' | 'demo'; checkedAt: string | null; checkedBy: string | null; preparationId: string | null; matched: number;
  state: 'draft' | 'cancelled' | 'credited' | 'paid' | 'partly' | 'late' | 'open'; trust: 'checked' | 'old' | 'none'; daysLate: number; waitsForZoho: number;
}
/** `counts` is true only for what may stand in a total: checked, recent, issued and not cancelled. */
export const counts = (i: Invoice) => i.trust === 'checked' && !['draft', 'cancelled'].includes(i.state);
export const owed = (i: Invoice) => ['open', 'partly', 'late'].includes(i.state);
export async function loadInvoices(db: Db, s: FinSettings, fixtures: boolean, clientId?: string, id?: string): Promise<Invoice[]> {
  const today = businessDay(), rows = (await db.query(`SELECT i.id, i.invoice_number AS number, i.client_id AS "clientId", c.name AS "clientName", i.status::text AS status, COALESCE(i.total, i.amount_inr)::float AS total, i.paid::float, i.credited::float, i.issue_date::text AS "issuedOn", i.due_date::text AS "dueOn", i.source, i.checked_at AS "checkedAt",
      u.name AS "checkedBy", i.preparation_id AS "preparationId", COALESCE((SELECT sum(m.amount) FROM public.payment_matches m WHERE m.invoice_id = i.id AND m.undone_at IS NULL), 0)::float AS matched
    FROM public.invoices i JOIN public.clients c ON c.id = i.client_id LEFT JOIN public.users u ON u.id = i.checked_by
    WHERE ($1::boolean OR NOT COALESCE(c.is_test_fixture, false)) AND ($2::uuid IS NULL OR i.client_id = $2) AND ($3::uuid IS NULL OR i.id = $3) ORDER BY i.issue_date DESC NULLS LAST, i.invoice_number DESC LIMIT 5000`, [fixtures, clientId ?? null, id ?? null])).rows;
  return rows.map(r => {
    const settled = r.status === 'paid', balance = ['cancelled', 'draft'].includes(r.status) || settled ? 0 : Math.max(0, round(r.total - r.paid - r.credited));
    const state: Invoice['state'] = r.status === 'draft' ? 'draft' : r.status === 'cancelled' ? 'cancelled' : balance <= 0 ? (r.credited > 0 && r.credited >= r.total ? 'credited' : 'paid') : r.dueOn && r.dueOn < today ? 'late' : r.paid > 0 || r.credited > 0 ? 'partly' : 'open';
    const final = ['paid', 'credited', 'cancelled'].includes(state), trust: Invoice['trust'] = r.source === 'unchecked' ? 'none' : final || daysBetween(businessDay(new Date(r.checkedAt)), today) <= s.staleDays ? 'checked' : 'old';
    return { ...r, balance, state, trust, daysLate: state === 'late' ? daysBetween(r.dueOn, today) : 0, waitsForZoho: settled ? 0 : Math.max(0, round(r.matched - r.paid)) } as Invoice;
  });
}
export interface Collections { owed: number; late: number; count: number; lateCount: number; notCounted: { count: number; amount: number }; aging: { key: string; count: number; amount: number }[]; months: { month: string; invoiced: number; paid: number }[]; clients: { id: string; name: string; owed: number; late: number; oldest: number }[] }
/** Sums of checked invoices only. What is unchecked or too old is counted apart, never added. */
export function collections(all: Invoice[]): Collections {
  const good = all.filter(counts), open = good.filter(owed), rest = all.filter(i => owed(i) && i.trust !== 'checked'), sum = (l: Invoice[], f: (i: Invoice) => number) => round(l.reduce((n, i) => n + f(i), 0));
  const bucket = (key: string, test: (i: Invoice) => boolean) => { const l = open.filter(test); return { key, count: l.length, amount: sum(l, i => i.balance) }; }, by = new Map<string, Invoice[]>(); for (const i of open) by.set(i.clientId, [...(by.get(i.clientId) ?? []), i]);
  const today = businessDay(), months: string[] = []; for (let m = today.slice(0, 7); months.length < 6; m = addDays(`${m}-01`, -1).slice(0, 7)) months.push(m);
  return {
    owed: sum(open, i => i.balance), late: sum(open.filter(i => i.state === 'late'), i => i.balance), count: open.length, lateCount: open.filter(i => i.state === 'late').length, notCounted: { count: rest.length, amount: sum(rest, i => i.balance) },
    aging: [bucket('not_due', i => i.state !== 'late'), bucket('to_30', i => i.daysLate > 0 && i.daysLate <= 30), bucket('to_60', i => i.daysLate > 30 && i.daysLate <= 60), bucket('over_60', i => i.daysLate > 60)],
    months: months.map(month => { const l = good.filter(i => i.issuedOn?.startsWith(month)); return { month, invoiced: sum(l, i => i.total - i.credited), paid: sum(l, i => (i.state === 'paid' ? i.total - i.credited : i.paid)) }; }),
    clients: [...by.values()].map(l => ({ id: l[0].clientId, name: l[0].clientName, owed: sum(l, i => i.balance), late: sum(l.filter(i => i.state === 'late'), i => i.balance), oldest: Math.max(...l.map(i => i.daysLate)) })).sort((a, b) => b.late - a.late || b.owed - a.owed),
  };
}

// ---- billing details and invoice preparation ----
export const CHECKS = ['entity', 'period', 'lines', 'advance', 'tax', 'send'] as const, FIRST = CHECKS.slice(0, 4);
export interface Profile { clientId: string; clientName: string; legalName: string; gstin: string | null; ledgerCustomerId: string | null; cycle: 'monthly' | 'project'; fee: number | null; scope: string | null; adCosts: string; billDay: number | null; termsDays: number; version: number }
export interface Preparation { id: string; number: number; clientId: string; clientName: string; month: string; title: string; legalName: string; fee: number; adCosts: number; advance: number; note: string | null; checks: Record<string, { by: string; name: string; at: string }>; status: string; preparedById: string | null; preparedBy: string | null; decidedBy: string | null; decidedAt: string | null; decisionNote: string | null; version: number; invoice: { id: string; number: string } | null; rights: Record<'edit' | 'check' | 'tax' | 'submit' | 'takeBack' | 'decide' | 'issue' | 'cancel', boolean> }
export const loadProfiles = async (db: Db, fixtures: boolean): Promise<Profile[]> => (await db.query(`SELECT p.client_id AS "clientId", c.name AS "clientName", p.legal_name AS "legalName", p.gstin, p.ledger_customer_id AS "ledgerCustomerId", p.cycle, p.fee::float, p.scope, p.ad_costs AS "adCosts", p.bill_day AS "billDay", p.terms_days AS "termsDays", p.version FROM public.billing_profiles p JOIN public.clients c ON c.id = p.client_id WHERE c.archived_at IS NULL AND ($1::boolean OR NOT COALESCE(c.is_test_fixture, false)) ORDER BY c.name`, [fixtures])).rows;
export async function loadPreparations(db: Db, u: Me, s: FinSettings, id?: string): Promise<Preparation[]> {
  const rows = (await db.query(`SELECT r.id, r.number, r.client_id AS "clientId", c.name AS "clientName", to_char(r.month, 'YYYY-MM') AS month, r.title, r.legal_name AS "legalName", r.fee::float, r.ad_costs::float AS "adCosts", r.advance::float, r.note, r.checks, r.status, r.prepared_by AS "preparedById", p.name AS "preparedBy", d.name AS "decidedBy", r.decided_at AS "decidedAt", r.decision_note AS "decisionNote", r.version,
      CASE WHEN i.id IS NOT NULL THEN json_build_object('id', i.id, 'number', i.invoice_number) END AS invoice, p.demo_group AS "group"
    FROM public.invoice_preparations r JOIN public.clients c ON c.id = r.client_id LEFT JOIN public.users p ON p.id = r.prepared_by LEFT JOIN public.users d ON d.id = r.decided_by LEFT JOIN public.invoices i ON i.preparation_id = r.id
    WHERE ($1::boolean OR NOT COALESCE(c.is_test_fixture, false)) AND ($2::uuid IS NULL OR r.id = $2) ORDER BY r.month DESC, r.number DESC LIMIT 1000`, [u.demoGroup === 'fixture', id ?? null])).rows;
  return rows.map(({ group, ...r }) => {
    const works = canSeeFinance(u), open = ['draft', 'returned'].includes(r.status), has = (k: string) => !!r.checks[k];
    return { ...r, rights: { edit: works && open, check: works && ['draft', 'returned', 'submitted', 'approved'].includes(r.status), tax: isAccountant(u, s), submit: works && open && FIRST.every(has), takeBack: r.status === 'submitted' && r.preparedById === u.id,
      decide: r.status === 'submitted' && isLeadershipRole(u.role) && r.preparedById !== u.id && (group ?? null) === (u.demoGroup ?? null), issue: works && r.status === 'approved' && CHECKS.every(has), cancel: works && ['draft', 'returned', 'approved'].includes(r.status) } } as Preparation;
  });
}
export interface ToBill { clientId: string; clientName: string; month: string; billOn: string; due: boolean; /** invoices of this month that nobody tied to other work: probably this one, so nobody is asked to bill twice */ invoices: string[]; waits: boolean; preparation: { id: string; status: string } | null; missing: string[] }
/** Clients billed every month, and how far this month's invoice is. Nothing is prepared by itself. */
export function toBill(profiles: Profile[], preps: Preparation[], invoices: Invoice[], today = businessDay()): ToBill[] {
  const month = today.slice(0, 7);
  return profiles.filter(p => p.cycle === 'monthly').map(p => {
    const billOn = `${month}-${String(p.billDay).padStart(2, '0')}`, prep = preps.find(x => x.clientId === p.clientId && x.month === month && x.status !== 'cancelled' && x.title.toLowerCase() === 'monthly fee');
    const there = prep ? [] : invoices.filter(i => i.clientId === p.clientId && i.status !== 'cancelled' && !i.preparationId && i.issuedOn?.slice(0, 7) === month).map(i => i.number);
    return { clientId: p.clientId, clientName: p.clientName, month, billOn, due: billOn <= today, invoices: there, waits: billOn <= today && !prep && !there.length, preparation: prep ? { id: prep.id, status: prep.status } : null, missing: [...(p.fee === null ? ['the fee'] : []), ...(p.gstin ? [] : ['the GST number'])] };
  });
}

// ---- money that arrived ----
export interface Receipt { id: string; number: number; receivedOn: string; amount: number; payer: string; reference: string; clientId: string | null; clientName: string | null; note: string | null; closedAs: string | null; closeNote: string | null; version: number; by: string | null; matched: number; rest: number; state: 'open' | 'partly' | 'matched' | 'closed'; matches: { id: string; invoiceId: string; number: string; clientName: string; amount: number; by: string | null; at: string }[]; ideas?: { invoiceId: string; number: string; clientName: string; balance: number; amount: number; why: string[] }[] }
export async function loadReceipts(db: Db, u: Me, invoices: Invoice[], id?: string): Promise<Receipt[]> {
  const rows = (await db.query(`SELECT r.id, r.number, r.received_on::text AS "receivedOn", r.amount::float, r.payer, r.reference, r.client_id AS "clientId", c.name AS "clientName", r.note, r.closed_as AS "closedAs", r.close_note AS "closeNote", r.version, w.name AS "by",
      COALESCE((SELECT json_agg(json_build_object('id', m.id, 'invoiceId', m.invoice_id, 'number', i.invoice_number, 'clientName', k.name, 'amount', m.amount::float, 'by', x.name, 'at', m.confirmed_at) ORDER BY m.confirmed_at) FROM public.payment_matches m JOIN public.invoices i ON i.id = m.invoice_id JOIN public.clients k ON k.id = i.client_id LEFT JOIN public.users x ON x.id = m.confirmed_by WHERE m.receipt_id = r.id AND m.undone_at IS NULL), '[]') AS matches
    FROM public.payment_receipts r LEFT JOIN public.clients c ON c.id = r.client_id LEFT JOIN public.users w ON w.id = r.recorded_by WHERE r.demo_group IS NOT DISTINCT FROM $1::text AND ($2::uuid IS NULL OR r.id = $2) ORDER BY r.received_on DESC, r.number DESC LIMIT 1000`, [u.demoGroup ?? null, id ?? null])).rows;
  return rows.map(r => {
    const matched = round(r.matches.reduce((n: number, m: any) => n + m.amount, 0)), rest = round(r.amount - matched), state: Receipt['state'] = r.closedAs ? 'closed' : rest <= 0 ? 'matched' : matched > 0 ? 'partly' : 'open';
    return { ...r, matched, rest, state, ideas: ['open', 'partly'].includes(state) ? ideas({ ...r, rest }, invoices) : undefined } as Receipt;
  });
}
const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
/** What an invoice still needs, less the money that is matched here but not yet in Zoho. */
export const open = (i: Invoice) => (owed(i) ? Math.max(0, round(i.balance - i.waitsForZoho)) : 0);
/** Invoices this money may belong to, each with the reason. A suggestion only: nothing is matched by itself. */
function ideas(r: Receipt, invoices: Invoice[]) {
  const text = plain(`${r.reference} ${r.note ?? ''}`), payer = plain(r.payer);
  return invoices.filter(i => open(i) > 0 && (!r.clientId || r.clientId === i.clientId)).map(i => {
    const why: string[] = []; let score = 0; const name = plain(i.clientName);
    if (plain(i.number).length >= 4 && text.includes(plain(i.number))) { why.push('the invoice number is in the reference'); score += 5; }
    if (Math.abs(open(i) - r.rest) < 0.01) { why.push('the amount is the same'); score += 3; }
    if (r.clientId === i.clientId) { why.push('the client is the same'); score += 2; } else if (name.length >= 4 && (payer.includes(name) || (payer.length >= 5 && name.includes(payer)))) { why.push('the payer has the name of the client'); score += 2; }
    return { score, idea: { invoiceId: i.id, number: i.number, clientName: i.clientName, balance: open(i), amount: Math.min(open(i), r.rest), why } };
  }).filter(x => x.score >= 2).sort((a, b) => b.score - a.score).slice(0, 5).map(x => x.idea);
}

// ---- bills of suppliers ----
export interface Bill { id: string; number: number; vendor: string; amount: number; purpose: string; billNumber: string | null; dueOn: string | null; status: string; requestedById: string | null; requestedBy: string | null; submittedAt: string; decidedBy: string | null; decidedAt: string | null; decisionNote: string | null; paidOn: string | null; paymentRef: string | null; paidBy: string | null; version: number; late: boolean; rights: Record<'edit' | 'cancel' | 'decide' | 'pay', boolean> }
/** Finance and leadership see every bill; everybody else the ones they asked for. */
export async function loadBills(db: Db, u: Me, s: FinSettings, id?: string): Promise<Bill[]> {
  const rows = (await db.query(`SELECT v.id, v.number, v.vendor, v.amount::float, v.purpose, v.bill_number AS "billNumber", v.due_on::text AS "dueOn", v.status, v.requested_by AS "requestedById", r.name AS "requestedBy", v.submitted_at AS "submittedAt", d.name AS "decidedBy", v.decided_at AS "decidedAt", v.decision_note AS "decisionNote", v.paid_on::text AS "paidOn", v.payment_ref AS "paymentRef", p.name AS "paidBy", v.version
    FROM public.vendor_payments v LEFT JOIN public.users r ON r.id = v.requested_by LEFT JOIN public.users d ON d.id = v.decided_by LEFT JOIN public.users p ON p.id = v.paid_by
    WHERE v.demo_group IS NOT DISTINCT FROM $1::text AND ($2::boolean OR v.requested_by = $3) AND ($4::uuid IS NULL OR v.id = $4) ORDER BY v.number DESC LIMIT 1000`, [u.demoGroup ?? null, canSeeFinance(u), u.id, id ?? null])).rows;
  return rows.map(r => ({ ...r, late: r.status === 'approved' && !!r.dueOn && r.dueOn < businessDay(), rights: { edit: r.requestedById === u.id && ['submitted', 'returned'].includes(r.status), cancel: r.requestedById === u.id && ['submitted', 'returned', 'approved'].includes(r.status), decide: r.status === 'submitted' && isLeadershipRole(u.role) && r.requestedById !== u.id, pay: r.status === 'approved' && isAccountant(u, s) } }));
}
