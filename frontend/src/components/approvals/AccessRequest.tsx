'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { FormDialog, INPUT, Lbl, Loading } from '@/components/hr/shared';
import { field } from '@/components/register/RecordParts';
import { useApp } from '@/contexts/AppContext';
import { useAuth } from '@/contexts/AuthContext';
import type { InboxItem } from '@/lib/approvals';
import { selectableClients } from '@/lib/clientEngagement';
import { send } from '@/lib/hr';
import { LEVEL, PLATFORM } from '@/lib/ownership';
import { getJson, useApi } from '@/lib/useApi';

export interface AccessAsk { id: string; clientId: string | null; clientName: string | null; platform: string; label: string; level: string; reason: string; status: string; version: number; decisionNote: string | null }
/** Ask for access to an outside account, or correct a request that was sent back. */
export function AskAccess({ old, onClose, onDone }: { old?: AccessAsk; onClose: () => void; onDone: () => void }) {
  const { state } = useApp(), { user } = useAuth(), clients = selectableClients(state.clients, user);
  return <FormDialog title={old ? 'Correct the request' : 'Ask for access'} subtitle={old?.decisionNote ?? 'Operations decides, and records it in the access register once you have it.'} submit={old ? 'Send again' : 'Send request'} onClose={onClose} onSend={async f => {
    const body = { clientId: field(f, 'clientId'), platform: field(f, 'platform'), label: field(f, 'label'), level: field(f, 'level'), reason: field(f, 'reason') };
    await (old ? send(`/api/access-requests/${old.id}`, { ...body, version: old.version }, 'PATCH') : send('/api/access-requests', body)); onDone(); }}>
    <Lbl label="Client"><select name="clientId" defaultValue={old?.clientId ?? ''} className={INPUT} data-autofocus><option value="">Our own company</option>{clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Lbl>
    <Lbl label="Platform"><select name="platform" defaultValue={old?.platform ?? 'meta_ads'} className={INPUT}>{Object.entries(PLATFORM).map(([k, w]) => <option key={k} value={k}>{w}</option>)}</select></Lbl>
    <Lbl label="Account"><input name="label" required maxLength={120} defaultValue={old?.label} className={INPUT} /></Lbl>
    <Lbl label="What you need to do"><select name="level" defaultValue={old?.level ?? 'viewer'} className={INPUT}>{Object.entries(LEVEL).reverse().map(([k, w]) => <option key={k} value={k}>{w}</option>)}</select></Lbl>
    <Lbl label="Why" wide hint="Never write a password or code here."><textarea name="reason" rows={3} required maxLength={1000} defaultValue={old?.reason} className={INPUT} /></Lbl></FormDialog>;
}
/** Loads the person's own request and opens it for correction. */
export function CorrectAccess({ id, onClose, onDone }: { id: string; onClose: () => void; onDone: () => void }) {
  const [old, setOld] = useState<AccessAsk | null>(null);
  useEffect(() => { getJson<AccessAsk[]>('/api/access-requests/mine').then(l => { const r = l.find(x => x.id === id); if (r) setOld(r); else onClose(); }, onClose); }, [id, onClose]);
  return old && <AskAccess old={old} onClose={onClose} onDone={onDone} />;
}
/** After the access was given in the account itself, this writes it into the access register. */
export function GiveAccess({ item, onClose, onDone }: { item: InboxItem; onClose: () => void; onDone: () => void }) {
  const { data, error, reload } = useApi<{ id: string; label: string; has: string | null }[]>(`/api/access-requests/${item.id}/accounts`);
  return <FormDialog title="Record as given" subtitle={`${item.title}, for ${item.requester?.name}`} submit="Record" disabled={!data?.length} onClose={onClose} onSend={async f => { await send(`/api/approvals/access/${item.id}/decision`, { action: 'give', version: item.version, accountId: field(f, 'accountId') }); onDone(); }}>
    <p className="sm:col-span-2">Give the access in the account itself first. This only records it; IGT OS changes nothing outside.</p>
    {!data ? <Loading error={error} reload={reload} what="The accounts" /> : !data.length ? <p className="sm:col-span-2">This account is not in the access register yet. <Link href="/clients/access" className="font-medium text-primary underline">Open the access register</Link> and add it first.</p>
      : <Lbl label="Account" wide><select name="accountId" required className={INPUT} data-autofocus defaultValue={data.length === 1 ? data[0].id : ''}><option value="">Choose</option>{data.map(a => <option key={a.id} value={a.id}>{a.label}{a.has ? ` (has: ${LEVEL[a.has]})` : ''}</option>)}</select></Lbl>}</FormDialog>;
}
