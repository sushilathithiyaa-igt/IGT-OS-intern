'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { CalendarDays, CircleCheck, House, Menu, Plus } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { homeFor } from '@/lib/navigation';

/** Phone navigation: the three daily pages, New task, and the full menu. Same bar for every role. */
export default function BottomTabBar({ onMore }: { onMore: () => void }) {
  const pathname = usePathname();
  const { user } = useAuth();
  if (!user) return null;
  const home = homeFor(user);
  const tabs = [
    { href: home, icon: House, label: home === '/dashboard' ? 'Home' : 'My Day' },
    { href: '/tasks', icon: CircleCheck, label: 'Tasks' },
    { href: '/calendar', icon: CalendarDays, label: 'Calendar' },
  ];
  return (
    <nav aria-label="Quick navigation" className="glass shell-tabs">
      {tabs.map(({ href, icon: Icon, label }) => (
        <Link key={href} href={href} aria-current={pathname === href || pathname.startsWith(`${href}/`) ? 'page' : undefined} className="shell-tab"><Icon size={20} strokeWidth={1.75} aria-hidden />{label}</Link>
      ))}
      <button type="button" className="shell-tab" onClick={() => window.dispatchEvent(new CustomEvent('open-new-task-modal'))}><Plus size={20} strokeWidth={1.75} aria-hidden />New task</button>
      <button type="button" className="shell-tab" onClick={onMore}><Menu size={20} strokeWidth={1.75} aria-hidden />More</button>
    </nav>
  );
}
