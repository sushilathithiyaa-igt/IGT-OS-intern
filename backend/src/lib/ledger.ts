import type { Pool } from 'pg';
import { businessDay, isDay } from './businessDate';
import { demoModeEnabled } from './demoMode';
import type { Db } from './hrPolicy';
import { AccessRefused, attempt, connection, Problem, readable } from './integrationRuns';
import { askOutside, standIn } from './outside';

// The accounting ledger is Zoho. IGT OS only ever reads invoices from it. There is no function here that writes to Zoho, and the reader below sends nothing but GET requests.
export interface LedgerInvoice { externalId: string; number: string; customerId: string; customerName: string; status: 'draft' | 'pending' | 'paid' | 'cancelled'; currency: string; issuedOn: string | null; dueOn: string | null; total: number; paid: number; credited: number }
export interface Ledger { source: 'zoho' | 'demo'; read: (db: Db) => Promise<{ rows: unknown[]; map: (row: any) => LedgerInvoice }> }

export const ZOHO_FLAG = 'ZOHO_READ_ENABLED', ZOHO_NEEDS = ['ZOHO_CLIENT_ID', 'ZOHO_CLIENT_SECRET', 'ZOHO_REFRESH_TOKEN', 'ZOHO_ORG_ID', 'ZOHO_REGION'];
export const ledgerConnection = (db: Db, staleDays: number) => connection(db, 'zoho', ZOHO_FLAG, ZOHO_NEEDS, staleDays * 24);

const REGIONS: Record<string, [string, string]> = { in: ['https://accounts.zoho.in', 'https://www.zohoapis.in'], com: ['https://accounts.zoho.com', 'https://www.zohoapis.com'], eu: ['https://accounts.zoho.eu', 'https://www.zohoapis.eu'], au: ['https://accounts.zoho.com.au', 'https://www.zohoapis.com.au'] };
function hosts(): [string, string] {
  const t = standIn('ZOHO_TEST_BASE'); if (t) return [t, t];
  const h = REGIONS[process.env.ZOHO_REGION || '']; if (!h) throw readable('ZOHO_REGION has to be in, com, eu or au'); return h;
}
const ask = (url: string, init: RequestInit = {}) => askOutside('Zoho', url, init);
const STATUS: Record<string, LedgerInvoice['status']> = { draft: 'draft', pending_approval: 'draft', approved: 'draft', sent: 'pending', viewed: 'pending', unpaid: 'pending', partially_paid: 'pending', overdue: 'pending', paid: 'paid', void: 'cancelled' };
export const zoho: Ledger = {
  source: 'zoho',
  async read() {
    const [accounts, api] = hosts(), org = process.env.ZOHO_ORG_ID!;
    const token = (await ask(`${accounts}/oauth/v2/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: process.env.ZOHO_REFRESH_TOKEN!, client_id: process.env.ZOHO_CLIENT_ID!, client_secret: process.env.ZOHO_CLIENT_SECRET! }) }))?.access_token;
    if (typeof token !== 'string') throw new AccessRefused('no token'); // Zoho answers 200 with an error text when the authorization was withdrawn
    const rows: unknown[] = [];
    for (let page = 1; ; page++) {
      if (page > 50) throw readable('Zoho has more invoices than IGT OS reads at once. Nothing was changed.'); // half a list would look complete
      const a = await ask(`${api}/books/v3/invoices?${new URLSearchParams({ organization_id: org, page: String(page), per_page: '200' })}`, { headers: { Authorization: `Zoho-oauthtoken ${token}` } });
      if (a?.code !== 0 || !Array.isArray(a.invoices)) throw readable('Zoho sent something that is not readable. Nothing was changed.');
      rows.push(...a.invoices); if (!a.page_context?.has_more_page) break;
    }
    return { rows, map: x => {
      const total = Number(x.total), balance = Number(x.balance), credited = Number(x.credits_applied ?? 0) + Number(x.write_off_amount ?? 0), status = STATUS[x.status];
      return { externalId: String(x.invoice_id ?? ''), number: String(x.invoice_number ?? ''), customerId: String(x.customer_id ?? ''), customerName: String(x.customer_name ?? ''), status, currency: String(x.currency_code ?? ''), issuedOn: x.date || null, dueOn: x.due_date || null, total, credited, paid: status === 'cancelled' || status === 'draft' ? 0 : Math.round((total - balance - credited) * 100) / 100 };
    } };
  },
};
/** The local demo: the fictional invoices as they are, one customer nobody linked, and payments that "the accountant entered in Zoho" after they were matched here. */
export const demoLedger: Ledger = {
  source: 'demo',
  async read(db) {
    const rows = (await db.query(`SELECT i.external_id AS "externalId", i.invoice_number AS number, p.ledger_customer_id AS "customerId", p.legal_name AS "customerName", i.status::text AS status, 'INR' AS currency, i.issue_date::text AS "issuedOn", i.due_date::text AS "dueOn", i.total::float AS total, i.credited::float AS credited, GREATEST(i.paid, m.sum)::float AS paid
      FROM public.invoices i JOIN public.billing_profiles p ON p.client_id = i.client_id CROSS JOIN LATERAL (SELECT COALESCE(sum(amount), 0) AS sum FROM public.payment_matches WHERE invoice_id = i.id AND undone_at IS NULL) m WHERE i.source = 'demo' AND i.external_id IS NOT NULL ORDER BY i.invoice_number`)).rows;
    for (const r of rows) if (['pending', 'overdue'].includes(r.status) && r.paid + r.credited >= r.total) r.status = 'paid';
    return { rows: [...rows, { externalId: 'DEMO-UNKNOWN-1', number: 'DEMO-INV-900', customerId: 'DEMO-CUST-900', customerName: 'Orchid Fitness Studio', status: 'pending', currency: 'INR', issuedOn: businessDay(), dueOn: null, total: 12000, paid: 0, credited: 0 }], map: x => x };
  },
};
export const ledger = () => (demoModeEnabled() ? demoLedger : zoho);

const why = (x: LedgerInvoice): string | null => {
  const amounts = [x.total, x.paid, x.credited];
  if (!x.externalId || !x.number || !x.status) return 'The invoice is not complete in Zoho';
  if (x.currency !== 'INR') return `The invoice is in ${/^[A-Z]{3}$/.test(x.currency) ? x.currency : 'another currency'}`;
  if (!amounts.every(n => Number.isFinite(n) && n >= 0 && n < 1e10) || x.paid + x.credited > x.total + 0.01) return 'The amounts do not add up';
  if ([x.issuedOn, x.dueOn].some(d => d !== null && !isDay(d))) return 'A date is not readable';
  return null;
};
/** Brings the copy up to date. The same answer twice changes nothing; what does not fit is listed and left alone; nothing is ever deleted. */
export const refresh = (pool: Pool, by: string | null) => { const l = ledger(); return attempt(pool, 'zoho', l.source === 'demo' ? 'demo' : 'live', by, async db => {
  const { rows, map } = await l.read(db), problems: Problem[] = [], seen = new Set<string>(); let changed = 0;
  const clients = new Map((await db.query('SELECT ledger_customer_id AS k, client_id AS id FROM public.billing_profiles WHERE ledger_customer_id IS NOT NULL')).rows.map(r => [r.k, r.id]));
  for (const row of rows) {
    let x: LedgerInvoice; try { x = map(row); } catch { problems.push({ ref: 'One invoice', why: 'It is not readable' }); continue; }
    const ref = (x.number || 'One invoice').slice(0, 60), bad = why(x), client = clients.get(x.customerId);
    if (bad) { problems.push({ ref, why: bad }); continue; } if (seen.has(x.externalId)) continue; seen.add(x.externalId);
    if (!client) { problems.push({ ref, why: `The customer "${x.customerName.slice(0, 80)}" (${x.customerId.slice(0, 40)}) is not linked to a client` }); continue; }
    const old = (await db.query(`SELECT id, client_id, source, external_id, status::text, total::float, paid::float, credited::float, issue_date::text AS "issuedOn", due_date::text AS "dueOn" FROM public.invoices WHERE (source = $1 AND external_id = $2) OR invoice_number = $3 ORDER BY (external_id = $2) DESC NULLS LAST FOR UPDATE`, [l.source, x.externalId, x.number])).rows;
    if (old.length > 1 || (old[0] && old[0].external_id && old[0].external_id !== x.externalId)) { problems.push({ ref, why: 'Another invoice here already has this number' }); continue; }
    if (old[0] && old[0].client_id !== client) { problems.push({ ref, why: 'It is recorded here for a different client' }); continue; }
    const v = [x.number, client, Math.round(x.total), x.status, x.issuedOn, x.dueOn, l.source, x.externalId, x.total, x.paid, x.credited];
    if (!old[0]) { await db.query(`INSERT INTO public.invoices (invoice_number, client_id, amount_inr, status, issue_date, due_date, source, external_id, total, paid, credited, checked_at) VALUES ($1, $2, $3, $4::invoice_status, $5, $6, $7, $8, $9, $10, $11, now())`, v); changed++; continue; }
    const o = old[0], same = o.source === l.source && o.status === x.status && o.total === x.total && o.paid === x.paid && o.credited === x.credited && o.issuedOn === x.issuedOn && o.dueOn === x.dueOn;
    await db.query(`UPDATE public.invoices SET invoice_number = $1, client_id = $2, amount_inr = $3, status = $4::invoice_status, issue_date = $5, due_date = $6, source = $7, external_id = $8, total = $9, paid = $10, credited = $11, checked_at = now(), checked_by = NULL WHERE id = $12`, [...v, o.id]); if (!same) changed++;
  }
  return { seen: rows.length, changed, problems };
}); };
