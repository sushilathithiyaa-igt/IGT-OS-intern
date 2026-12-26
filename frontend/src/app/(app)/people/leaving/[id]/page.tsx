'use client';

import { useParams } from 'next/navigation';
import OffboardingPanel from '@/components/hr/OffboardingPanel';
import PageHeader from '@/components/ui/PageHeader';
import { useApp } from '@/contexts/AppContext';

/** Offboarding without the HR record around it, so operations can hand over work, clients and accounts. */
export default function LeavingPage() {
  const { id } = useParams<{ id: string }>(), { state } = useApp();
  return <div className="ws"><PageHeader title={state.teamMembers.find(m => m.id === id)?.name ?? 'Leaving'} subtitle="Hand over the work, clients and accounts before the last working day." /><div className="max-w-4xl"><OffboardingPanel userId={id} /></div></div>;
}
