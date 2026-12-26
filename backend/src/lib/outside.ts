import { AccessRefused, readable } from './integrationRuns';

// Every request to an outside service goes through here: a time limit, no redirects, and errors that never repeat an address, a token or an answer of the other side.
/** A stand-in on this computer, for tests. Impossible in production, and never another machine. */
export const standIn = (setting: string): string | null => { const t = process.env[setting]; return t && process.env.NODE_ENV !== 'production' && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(t) ? t : null; };
export const host = (real: string) => standIn('OUTSIDE_TEST_BASE') ?? real;
const pause = (ms: number) => new Promise(r => setTimeout(r, ms));
/** tries: only for requests that read. A busy or failing service is asked again after a short wait, never in a loop. */
export async function askOutside(name: string, url: string, init: RequestInit = {}, tries = 1): Promise<any> {
  for (let n = 1; ; n++) {
    let r: Response | null = null; try { r = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(20_000) }); } catch { /* below */ }
    if (n < tries && (!r || r.status === 429 || r.status >= 500)) { const wait = Number(r?.headers.get('retry-after')) || 0; if (wait <= 5) { await r?.body?.cancel().catch(() => {}); await pause(Math.max(wait * 1000, 300 * n)); continue; } }
    if (!r) throw readable(`${name} did not answer. Nothing was changed.`);
    if (r.status === 401 || r.status === 403) throw new AccessRefused('refused'); if (r.status === 429) throw readable(`${name} asks us to wait. Try again in a few minutes.`); if (!r.ok) throw readable(`${name} answered with an error (${r.status}). Nothing was changed.`);
    try { return await r.json(); } catch { throw readable(`${name} sent something that is not readable. Nothing was changed.`); }
  }
}
/** Alerts to a chat tool leave the company's own system, so they wait for a decision: a webhook address alone does not switch them on. */
export const alertsOn = () => process.env.OUTSIDE_ALERTS_ENABLED === 'yes';
