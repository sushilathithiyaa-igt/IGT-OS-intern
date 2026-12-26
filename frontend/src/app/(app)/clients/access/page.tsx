'use client';

import { Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import AccessRegister from '@/components/access/AccessRegister';
import PageHeader from '@/components/ui/PageHeader';

function Register() { const risk = useSearchParams().get('risk'); return <AccessRegister key={risk} initialRisk={risk ?? 'all'} />; }
export default function AccessRegisterPage() {
  return (
    <div className="ws">
      <Link href="/clients" className="mb-3 inline-flex min-h-11 items-center gap-1.5 text-label font-medium text-text-2 hover:text-text"><ArrowLeft aria-hidden className="h-4 w-4" />All clients</Link>
      <PageHeader title="Access register" subtitle="Who can open each outside account, who owns it and who pays for it." />
      <Suspense fallback={null}><Register /></Suspense>
    </div>
  );
}
