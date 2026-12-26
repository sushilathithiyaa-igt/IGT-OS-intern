import type { Pool } from 'pg';
import { addDays, businessDay, isDay } from './businessDate';
import { demoModeEnabled } from './demoMode';
import type { Db } from './hrPolicy';
import { attempt, Problem, readable } from './integrationRuns';
import { askOutside, standIn } from './outside';

// PulseOS stays a separate product. IGT OS may read three totals for a client and a week. An answer that holds anything else, such as a name or a number of a person, is refused and not looked at further.
export const PULSE_FLAG = 'PULSEOS_READ_ENABLED', PULSE_NEEDS = ['PULSEOS_TOTALS_URL', 'PULSEOS_TOTALS_TOKEN'];
const WEEKS = 8, FEW = 5, only = (o: any, keys: string[]) => !!o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).length === keys.length && keys.every(k => k in o);
const monday = (d = businessDay()) => addDays(d, -((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7));
async function live(from: string, to: string) {
  const url = standIn('OUTSIDE_TEST_BASE') ?? process.env.PULSEOS_TOTALS_URL!; if (!standIn('OUTSIDE_TEST_BASE') && !/^https:\/\/[^\s?#]+$/.test(url)) throw readable('PULSEOS_TOTALS_URL has to be an https address without a question mark');
  return askOutside('PulseOS', `${url}?${new URLSearchParams({ from, to })}`, { headers: { Authorization: `Bearer ${process.env.PULSEOS_TOTALS_TOKEN}` } }, 3);
}
const demo = async (db: Db, to: string) => ({ clients: (await db.query(`SELECT external_id FROM public.connection_links WHERE provider = 'pulseos' AND ended_at IS NULL`)).rows.map((r, i) => ({ id: r.external_id, weeks: [1, 2, 3, 4].map(n => ({ week: addDays(to, -7 * n), leads: 48 - n * 5 - i * 30, appointments: 21 - n * 2 - i * 14, attended: 14 - n - i * 9 })).map(w => ({ ...w, leads: Math.max(w.leads, 0), appointments: Math.max(w.appointments, 0), attended: Math.max(w.attended, 0) })) })) });
export const readPulse = (pool: Pool, by: string | null) => { const isDemo = demoModeEnabled(), source = isDemo ? 'demo' : 'pulseos'; return attempt(pool, 'pulseos', isDemo ? 'demo' : 'live', by, async db => {
  const to = monday(), from = addDays(to, -7 * WEEKS), a: any = isDemo ? await demo(db, to) : await live(from, to), problems: Problem[] = []; let changed = 0;
  if (!only(a, ['clients']) || !Array.isArray(a.clients)) throw readable('PulseOS sent more than totals, or something that is not readable. Nothing was taken over.');
  // looked at as a whole first: one field too many anywhere means that the other side does not keep to the agreement
  const fits = (c: any) => only(c, ['id', 'weeks']) && typeof c.id === 'string' && c.id.length <= 80 && Array.isArray(c.weeks) && c.weeks.every((w: any) => only(w, ['week', 'leads', 'appointments', 'attended']) && isDay(w.week) && [w.leads, w.appointments, w.attended].every(n => Number.isInteger(n) && n >= 0 && n < 1e7));
  if (!a.clients.every(fits)) throw readable('PulseOS sent more than totals, or something that is not readable. Nothing was taken over.');
  const links = new Map((await db.query(`SELECT l.external_id AS there, c.id, c.name FROM public.connection_links l JOIN public.clients c ON c.id = l.client_id WHERE l.provider = 'pulseos' AND l.ended_at IS NULL AND c.archived_at IS NULL`)).rows.map(r => [r.there, r]));
  for (const c of a.clients) {
    const l = links.get(c.id); if (!l) { problems.push({ ref: `PulseOS account ${c.id.slice(0, 40)}`, why: 'It is not linked to a client' }); continue; }
    if (c.weeks.some((w: any) => w.week !== monday(w.week) || w.week >= to || w.week < from)) { problems.push({ ref: l.name, why: 'A week does not start on a Monday, or is not finished' }); continue; }
    for (const w of c.weeks) changed += (await db.query(`INSERT INTO public.outcome_totals AS t (client_id, week, leads, appointments, attended, source) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (client_id, week, source) DO UPDATE SET leads = $3, appointments = $4, attended = $5, read_at = now() WHERE (t.leads, t.appointments, t.attended) IS DISTINCT FROM ($3::int, $4::int, $5::int)`, [l.id, w.week, w.leads, w.appointments, w.attended, source])).rowCount!;
  }
  return { seen: a.clients.length, changed, problems };
}); };
/** Small numbers could point to single people, so they are shown as "fewer than 5". */
export const totals = async (db: Db, fixtures: boolean) => (await db.query(`SELECT c.id AS "clientId", c.name AS client, t.week, t.leads, t.appointments, t.attended, t.read_at AS "readAt" FROM public.outcome_totals t JOIN public.clients c ON c.id = t.client_id WHERE t.source = $1 AND t.week >= $2 AND c.archived_at IS NULL AND ($3::boolean OR NOT COALESCE(c.is_test_fixture, false)) ORDER BY c.name, t.week DESC`, [demoModeEnabled() ? 'demo' : 'pulseos', addDays(monday(), -7 * WEEKS), fixtures])).rows
  .map(r => ({ ...r, ...Object.fromEntries(['leads', 'appointments', 'attended'].map(k => [k, r[k] > 0 && r[k] < FEW ? 'fewer than 5' : String(r[k])])) }));
