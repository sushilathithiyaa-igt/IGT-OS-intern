'use client';

import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { AskAccess } from '@/components/approvals/AccessRequest';
import { DecidedList, Inbox, Reminders } from '@/components/approvals/Inbox';
import { Loading } from '@/components/hr/shared';
import PageHeader from '@/components/ui/PageHeader';
import Tabs from '@/components/ui/Tabs';
import { useApp } from '@/contexts/AppContext';
import type { InboxItem } from '@/lib/approvals';
import { plural } from '@/lib/format';
import { useApi } from '@/lib/useApi';

/** One inbox for every approval. Each decision is taken by the workflow the item belongs to; this page keeps nothing of its own. */
function Approvals() {
  const wanted = useSearchParams().get('tab'), { showNotice } = useApp(), { data, error, reload } = useApi<{ items: InboxItem[]; leadership: boolean }>('/api/approvals');
  const [tab, setTab] = useState(wanted && ['me', 'sent', 'history', 'rules'].includes(wanted) ? wanted : 'me'), [asking, setAsking] = useState(false);
  const mine = data?.items.filter(i => i.forMe).length, sent = data?.items.filter(i => i.mine).length;
  return (
    <div className="ws">
      <PageHeader title="Approvals" subtitle={data ? `${mine ? plural(mine, 'request') : 'Nothing'} waiting for you.` : undefined} actions={<button type="button" className="btn-secondary" onClick={() => setAsking(true)}>Ask for access</button>} />
      <Tabs label="Approvals" value={tab} onChange={setTab} tabs={[{ key: 'me', label: 'Waiting for me', count: mine }, { key: 'sent', label: 'Sent by me', count: sent }, { key: 'history', label: 'History' }, ...(data?.leadership ? [{ key: 'rules', label: 'Reminders' }] : [])]} />
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} tabIndex={0} className="mt-[18px]">
        {tab === 'history' ? <DecidedList /> : tab === 'rules' ? <Reminders /> : !data ? <Loading error={error} reload={reload} what="Approvals" /> : <Inbox key={tab} items={data.items} sent={tab === 'sent'} reload={reload} />}
      </div>
      {asking && <AskAccess onClose={() => setAsking(false)} onDone={() => { showNotice('Request sent.'); reload(); }} />}
    </div>
  );
}
export default function ApprovalsPage() { return <Suspense fallback={null}><Approvals /></Suspense>; }
