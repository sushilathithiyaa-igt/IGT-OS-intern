'use client';

import Link from 'next/link';
import Panel from '@/components/ui/Panel';
import ProvenanceBadge from '@/components/ui/ProvenanceBadge';
import { useMarketingData } from '@/lib/useMarketingData';
import { lasts, money } from '@/lib/adFunds';
import { inr } from '@/lib/format';

/** Paid media for one client: recorded campaigns and ad-account balances. Mounted only for people the server lets read them. */
export default function ClientMarketing({ clientId }: { clientId: string }) {
  const { campaigns, balances, loading, error } = useMarketingData();
  const camps = campaigns.filter(c => c.client_id === clientId), accounts = balances.filter(b => b.clientId === clientId);
  if (!loading && !error && !camps.length && !accounts.length) return null;
  return (
    <Panel id="marketing" title="Performance marketing" actions={<ProvenanceBadge kind="DATABASE" note="Entered in IGT OS; not verified against the ad platform" />}>
      {error ? <p role="alert" className="text-error">Unavailable: {error}. This is not an empty result.</p> : loading ? <p role="status" className="text-text-2">Loading…</p> : <>
        {accounts.length > 0 && <div className="ws-kv mb-3">{accounts.map(a => <div key={a.id}><Link href={`/ad-budget?account=${a.id}`} className="font-medium underline-offset-2 hover:underline">{a.label}</Link>
          <span className="tabular text-right">{a.check ? `${money(a.check.amount, a.currency)}${a.billingMode === 'postpaid' ? ' owed' : ' left'}` : 'Balance not recorded'}<small className={`block ${['critical', 'low'].includes(a.estimate.level) ? 'text-warning' : 'text-text-2'}`}>{a.estimate.days === null && a.estimate.why ? a.estimate.why : lasts(a.estimate)}</small></span></div>)}</div>}
        {camps.length > 0 && <div className="overflow-x-auto"><table className="ws-table"><thead><tr><th scope="col">Campaign</th><th scope="col">Status</th><th scope="col">Leads</th><th scope="col">Cost per lead</th></tr></thead><tbody>
          {camps.map(c => <tr key={c.id}><td className="font-medium">{c.campaign_name}</td><td className="capitalize">{c.status}</td><td className="n">{c.leads ?? '–'}</td><td className="n">{c.spend_inr != null && c.leads ? inr(Number(c.spend_inr) / Number(c.leads)) : '–'}</td></tr>)}
        </tbody></table></div>}
      </>}
    </Panel>
  );
}
