import type { Pool } from 'pg';
import { addDays, businessDay, isDay } from './businessDate';
import { demoModeEnabled } from './demoMode';
import type { Db } from './hrPolicy';
import { AccessRefused, attempt, Problem, readable } from './integrationRuns';
import { askOutside, host } from './outside';

// Reads what was spent on Google Ads and Meta Ads. Nothing here can change a campaign, a budget or a payment: there is no such function, and only figures of finished days are taken.
export type AdProvider = 'google_ads' | 'meta_ads';
export const ADS_FLAG: Record<AdProvider, string> = { google_ads: 'GOOGLE_ADS_READ_ENABLED', meta_ads: 'META_ADS_READ_ENABLED' };
export const ADS_NEEDS: Record<AdProvider, string[]> = { google_ads: ['GOOGLE_ADS_DEVELOPER_TOKEN', 'GOOGLE_ADS_CLIENT_ID', 'GOOGLE_ADS_CLIENT_SECRET', 'GOOGLE_ADS_REFRESH_TOKEN'], meta_ads: ['META_ADS_TOKEN', 'META_GRAPH_VERSION'] };
const NAME: Record<AdProvider, string> = { google_ads: 'Google Ads', meta_ads: 'Meta Ads' }, DAYS = 14;
/** owed: only for accounts that are paid afterwards. What is left on a prepaid account is not something these services tell us, so it stays a figure that a person looks up. */
export interface Figures { currency: string | null; days: { day: string; amount: number }[]; owed: number | null }
type Read = (id: string, from: string, to: string) => Promise<Figures>;
const unreadable = (p: AdProvider) => readable(`${NAME[p]} sent something that is not readable. Nothing was changed.`);

const google = async (): Promise<Read> => {
  const body = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: process.env.GOOGLE_ADS_REFRESH_TOKEN!, client_id: process.env.GOOGLE_ADS_CLIENT_ID!, client_secret: process.env.GOOGLE_ADS_CLIENT_SECRET! });
  // Google answers 400 when the authorization was withdrawn
  const token = (await askOutside(NAME.google_ads, `${host('https://oauth2.googleapis.com')}/token`, { method: 'POST', body }, 2).catch(e => { throw /\(400\)/.test(e?.message) ? new AccessRefused('refused') : e; }))?.access_token; if (typeof token !== 'string') throw new AccessRefused('no token');
  const manager = (process.env.GOOGLE_ADS_LOGIN_CUSTOMER_ID || '').replace(/\D/g, '');
  return async (id, from, to) => {
    const a = await askOutside(NAME.google_ads, `${host('https://googleads.googleapis.com')}/v26/customers/${id}/googleAds:searchStream`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'developer-token': process.env.GOOGLE_ADS_DEVELOPER_TOKEN!, ...(manager ? { 'login-customer-id': manager } : {}) }, body: JSON.stringify({ query: `SELECT customer.currency_code, segments.date, metrics.cost_micros FROM customer WHERE segments.date BETWEEN '${from}' AND '${to}'` }) }, 3);
    if (!Array.isArray(a)) throw unreadable('google_ads'); const rows = a.flatMap(x => x?.results ?? []);
    return { currency: rows[0]?.customer?.currencyCode ?? null, days: rows.map(r => ({ day: r?.segments?.date, amount: Number(r?.metrics?.costMicros ?? 0) / 1e6 })), owed: null };
  };
};
const NO_MINOR = new Set(['JPY', 'KRW', 'VND', 'CLP', 'PYG', 'ISK', 'IDR', 'HUF', 'TWD', 'COP', 'CRC']);
const meta = async (): Promise<Read> => {
  if (!/^v\d+\.\d+$/.test(process.env.META_GRAPH_VERSION!)) throw readable('META_GRAPH_VERSION has to look like v24.0');
  const base = `${host('https://graph.facebook.com')}/${process.env.META_GRAPH_VERSION}`, headers = { Authorization: `Bearer ${process.env.META_ADS_TOKEN}` };
  return async (id, from, to) => {
    const acc = await askOutside(NAME.meta_ads, `${base}/act_${id}?${new URLSearchParams({ fields: 'currency,balance' })}`, { headers }, 3);
    const a = await askOutside(NAME.meta_ads, `${base}/act_${id}/insights?${new URLSearchParams({ fields: 'spend', level: 'account', time_increment: '1', limit: '100', time_range: JSON.stringify({ since: from, until: to }) })}`, { headers }, 3);
    if (typeof acc?.currency !== 'string' || !Array.isArray(a?.data) || a.paging?.next) throw unreadable('meta_ads'); // half a list would look complete
    const owed = acc.balance === undefined ? null : Number(acc.balance) / (NO_MINOR.has(acc.currency) ? 1 : 100);
    return { currency: acc.currency, days: a.data.map((r: any) => { if (r.date_start !== r.date_stop) throw unreadable('meta_ads'); return { day: r.date_start, amount: Number(r.spend) }; }), owed };
  };
};
/** The local demo: made-up spend for the last days, one account that withdrew its access and one in another currency. */
const demo = async (): Promise<Read> => async (id, from, to) => {
  if (id.endsWith('403')) throw new AccessRefused('refused'); const days = []; for (let d = from; d <= to; d = addDays(d, 1)) days.push({ day: d, amount: 700 + ((Number(id.slice(-3)) + Number(d.slice(-2))) * 37) % 400 });
  return { currency: id.endsWith('840') ? 'USD' : 'INR', days, owed: null };
};

/** One problem in one account leaves that account alone and does not stop the others. What a person wrote down, or withdrew, always stays. */
export const readAds = (pool: Pool, provider: AdProvider, by: string | null) => { const isDemo = demoModeEnabled(), source = isDemo ? 'demo_api' : 'api'; return attempt(pool, provider, isDemo ? 'demo' : 'live', by, async db => {
  const read = await (isDemo ? demo : provider === 'google_ads' ? google : meta)(), problems: Problem[] = [], failed: any[] = []; let changed = 0;
  const links = (await db.query(`SELECT l.external_id AS there, a.id, a.label, a.currency, a.billing_mode AS mode, c.name AS client FROM public.connection_links l JOIN public.ad_accounts a ON a.id = l.ad_account_id JOIN public.clients c ON c.id = a.client_id WHERE l.provider = $1 AND l.ended_at IS NULL AND a.closed_at IS NULL AND c.archived_at IS NULL ORDER BY c.name, a.label`, [provider])).rows;
  const to = addDays(businessDay(), -1), from = addDays(to, 1 - DAYS);
  for (const l of links) {
    const ref = `${l.client}, ${l.label}`; let f: Figures;
    try { f = await read(l.there, from, to); } catch (e: any) { if (!(e instanceof AccessRefused) && !e?.publicMessage) throw e; failed.push(e); problems.push({ ref, why: e instanceof AccessRefused ? 'Access to this account was refused' : e.publicMessage }); continue; }
    if (f.currency && f.currency !== l.currency) { problems.push({ ref, why: `The account is in ${/^[A-Z]{3}$/.test(f.currency) ? f.currency : 'another currency'}, here it is ${l.currency}` }); continue; }
    if (!f.days.length) { problems.push({ ref, why: 'No spend was reported for these days. It is not counted as zero' }); continue; }
    if (f.days.some(d => !isDay(d.day) || d.day < from || d.day > to || !Number.isFinite(d.amount) || d.amount < 0 || d.amount >= 1e10) || new Set(f.days.map(d => d.day)).size !== f.days.length) { problems.push({ ref, why: 'The figures do not fit together' }); continue; }
    const r = await store(db, l, f, source, from, to); changed += r.changed; if (r.kept) problems.push({ ref, why: `${r.kept} ${r.kept === 1 ? 'day was' : 'days were'} written down by a person and stay as they are` });
  }
  if (links.length && failed.length === links.length) throw failed.find(e => !(e instanceof AccessRefused)) ?? failed[0];
  return { seen: links.length, changed, problems };
}); };
async function store(db: Db, l: { id: string; mode: string | null }, f: Figures, source: string, from: string, to: string) {
  await db.query('SELECT 1 FROM public.ad_accounts WHERE id = $1 FOR UPDATE', [l.id]); let changed = 0, kept = 0;
  const old = (await db.query('SELECT id, from_day::text AS f, to_day::text AS t, amount::float, source, voided_at, voided_by FROM public.ad_spend WHERE account_id = $1 AND from_day <= $3 AND to_day >= $2', [l.id, from, to])).rows;
  // the service answered, so a day between two reported days that it leaves out had no spend
  const got = new Map(f.days.map(d => [d.day, Math.round(d.amount * 100) / 100])), days = [...got.keys()].sort(), last = days[days.length - 1];
  for (let d = days[0]; d <= last; d = addDays(d, 1)) {
    const amount = got.get(d) ?? 0, there = old.filter(o => o.f <= d && o.t >= d), live = there.find(o => !o.voided_at);
    if (there.some(o => o.source === source && o.voided_by && o.amount === amount)) continue; // somebody withdrew exactly this figure
    if (live && live.source !== source) { kept++; continue; } if (live?.amount === amount) continue;
    if (live) await db.query(`UPDATE public.ad_spend SET voided_at = now(), void_reason = 'The platform corrected this day' WHERE id = $1`, [live.id]);
    await db.query('INSERT INTO public.ad_spend (account_id, from_day, to_day, amount, source) VALUES ($1, $2, $2, $3, $4)', [l.id, d, amount, source]); changed++;
  }
  if (l.mode === 'postpaid' && f.owed !== null && Number.isFinite(f.owed) && Math.abs(f.owed) < 1e10) {
    const k = (await db.query('SELECT amount::float, source, seen_at FROM public.ad_balance_checks WHERE account_id = $1 ORDER BY seen_at DESC, created_at DESC LIMIT 1', [l.id])).rows[0];
    if (!k || k.source !== source || k.amount !== f.owed || Date.now() - new Date(k.seen_at).getTime() > 12 * 36e5) { await db.query('INSERT INTO public.ad_balance_checks (account_id, amount, seen_at, source) VALUES ($1, $2, now(), $3)', [l.id, f.owed, source]); changed++; }
  }
  return { changed, kept };
}
