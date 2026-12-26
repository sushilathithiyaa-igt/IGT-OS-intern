import Link from 'next/link';
import { Lock } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';

interface PreviewBannerProps {
  roleName: string;
  userName: string;
}

export function PreviewBanner({ roleName, userName }: PreviewBannerProps) {
  const { user } = useAuth();
  
  // If the logged in user is the one for this dashboard, don't show the preview banner
  if (user && (user.name === userName || user.email === userName)) {
    return null;
  }
  
  return (
    <div className="w-full bg-warning-soft border-b border-[var(--c-border)] px-6 py-2.5 flex flex-wrap items-center justify-center gap-y-1 text-sm">
      <span className="text-warning font-medium mr-2 inline-flex items-center gap-1.5"><Lock size={14} aria-hidden="true" /> Preview Mode —</span>
      <span className="text-[var(--c-text-2)]">
        Showing <strong>{roleName}</strong> dashboard data.
      </span>
      <span className="mx-2 text-[var(--c-border)]">|</span>
      <Link href="/login" className="text-[var(--c-primary)] font-semibold underline-offset-2 hover:underline">
        Log in as {userName} to see your personalized view
      </Link>
    </div>
  );
}
