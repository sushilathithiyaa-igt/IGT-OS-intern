'use client';

import AccessRegister from '@/components/access/AccessRegister';
import Panel from '@/components/ui/Panel';
import StatusChip from '@/components/ui/StatusChip';
import { plural, shortDate } from '@/lib/format';
import { LEVEL, PLATFORM, riskTone, type Risk } from '@/lib/ownership';
import { useApi } from '@/lib/useApi';

interface Short { id: string; platform: string; label: string; level: string | null; people?: number; lastVerifiedOn?: string | null; risks?: Risk[] }
/** Outside accounts on the client page. Operations works on them; the client's owner sees what exists and what is at risk; everybody else only their own access. */
export default function ClientAccounts({ clientId, manage }: { clientId: string; manage: boolean }) {
  const { data } = useApi<{ view: 'owner' | 'own'; accounts: Short[] }>(manage ? null : `/api/access-register/client/${clientId}`);
  if (manage) return <Panel id="accounts" title="Outside accounts" subtitle="Ads, website, domain, hosting, CRM and Drive"><AccessRegister clientId={clientId} /></Panel>;
  if (!data || (data.view === 'own' && !data.accounts.length)) return null;
  return <Panel id="accounts" title={data.view === 'own' ? 'Your accounts for this client' : 'Outside accounts'}>{!data.accounts.length ? <p className="text-text-2">No account is recorded.</p> : <ul>{data.accounts.map(a => <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-border py-2.5 last:border-0">
    <span className="min-w-0"><b className="font-medium">{a.label}</b><small className="block text-label text-text-2">{PLATFORM[a.platform]}{a.people != null ? `, ${plural(a.people, 'person', 'people')}${a.lastVerifiedOn ? `, checked ${shortDate(a.lastVerifiedOn)}` : ''}` : ''}{a.level ? `. You: ${LEVEL[a.level].toLowerCase()}` : ''}</small></span>{a.risks && <StatusChip tone={riskTone(a.risks)}>{a.risks[0]?.text ?? 'No risk found'}</StatusChip>}</li>)}</ul>}</Panel>;
}
/** My profile: the accounts recorded for the signed-in person. */
export function MyAccounts() {
  const { data } = useApi<{ id: string; platform: string; label: string; clientName: string | null; level: string; vaultReference: string | null }[]>('/api/access-register/mine');
  if (!data?.length) return null;
  return <Panel id="my-accounts" title="Your outside accounts" subtitle="Tell operations if something here is wrong."><ul>{data.map(a => <li key={a.id} className="flex justify-between gap-3 border-b border-border py-2.5 last:border-0"><span className="min-w-0"><b className="font-medium">{a.label}</b><small className="block text-label text-text-2">{PLATFORM[a.platform]}, {a.clientName ?? 'our own company'}{a.vaultReference ? `. Password manager: ${a.vaultReference}` : ''}</small></span><span className="whitespace-nowrap text-text-2">{LEVEL[a.level]}</span></li>)}</ul></Panel>;
}
