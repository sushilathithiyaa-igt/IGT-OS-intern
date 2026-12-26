'use client';

import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { CommitmentRegister } from '@/components/register/Commitments';
import { DecisionRegister } from '@/components/register/Decisions';
import PageHeader from '@/components/ui/PageHeader';
import Tabs from '@/components/ui/Tabs';

function Register() {
  const q = useSearchParams(), decision = q.get('decision'), [tab, setTab] = useState(decision || q.get('tab') === 'decisions' ? 'decisions' : 'commitments');
  return (
    <div className="ws">
      <PageHeader title="Commitments and decisions" subtitle="What we promised clients, and what the company decided." />
      <Tabs label="Register" value={tab} onChange={setTab} tabs={[{ key: 'commitments', label: 'Commitments' }, { key: 'decisions', label: 'Decisions' }]} />
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} tabIndex={0} className="mt-[18px]">{tab === 'commitments' ? <CommitmentRegister initial={q.get('show')} /> : <DecisionRegister initial={decision} />}</div>
    </div>
  );
}
export default function RegisterPage() { return <Suspense fallback={null}><Register /></Suspense>; }
