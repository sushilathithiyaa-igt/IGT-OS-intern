'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { homeFor } from '@/lib/navigation';

export default function HomePage() {
  const { user, loading } = useAuth();
  const router = useRouter();
  useEffect(() => { if (!loading && user) router.replace(homeFor(user)); }, [user, loading, router]);
  return <p role="status" className="p-8 text-center text-text-2">Loading your workspace…</p>;
}
