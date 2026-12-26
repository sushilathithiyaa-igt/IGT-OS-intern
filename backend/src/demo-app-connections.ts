import type { Pool } from 'pg';
import { readPulse } from './lib/pulse';

// Made-up account numbers for the connections page of the ISOLATED demo: two that can be read, one that withdrew its access, one in another currency, and two PulseOS accounts with totals. Runs once per database, so a link that a visitor ended stays ended.
const ADS: [string, string, string][] = [['IronForge search ads', 'google_ads', '1002003001'], ['Lexa search ads', 'google_ads', '1002003840'], ['Visionary Meta ads', 'meta_ads', '770012345'], ['Lumina Meta ads', 'meta_ads', '770099403']], PULSE: [string, string][] = [['IRON', 'ironforge-demo'], ['LUMA', 'lumina-demo']];
export async function seedConnections(pool: Pool) {
  if ((await pool.query(`SELECT 1 FROM public.connection_links WHERE provider <> 'discord' LIMIT 1`)).rowCount) return;
  for (const [label, provider, there] of ADS) await pool.query(`INSERT INTO public.connection_links (provider, external_id, ad_account_id, linked_by) SELECT $1, $2, id, 'demo-02' FROM public.ad_accounts WHERE label = $3 AND platform = $1 AND closed_at IS NULL LIMIT 1`, [provider, there, label]);
  for (const [code, there] of PULSE) await pool.query(`INSERT INTO public.connection_links (provider, external_id, client_id, linked_by) SELECT 'pulseos', $1, id, 'demo-02' FROM public.clients WHERE short_code = $2`, [there, code]);
  await readPulse(pool, 'demo-02');
}
