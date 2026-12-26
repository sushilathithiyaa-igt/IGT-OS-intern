'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { ChevronDown, LogOut, X } from 'lucide-react';
import { navFor, navItemFor } from '@/lib/navigation';
import { useWorkload } from '@/lib/useWorkload';
import { useApp } from '@/contexts/AppContext';
import { useAuth } from '@/contexts/AuthContext';
import BrandMark from '@/components/ui/BrandMark';
import Avatar from '@/components/ui/Avatar';

interface SideNavProps { collapsed: boolean; mobileOpen: boolean; onClose: () => void }

export default function SideNavBar({ collapsed: collapsedPref, mobileOpen, onClose }: SideNavProps) {
  const pathname = usePathname();
  const { state, dispatch } = useApp();
  const { logout, user } = useAuth();
  const { badge, staff } = useWorkload();
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const closeRef = useRef<HTMLButtonElement>(null);
  const collapsed = collapsedPref && !mobileOpen; // the phone drawer always shows labels
  const current = navItemFor(pathname);
  const groups = navFor(user);

  useEffect(() => { if (mobileOpen) closeRef.current?.focus(); }, [mobileOpen]);

  const handleLogout = () => {
    logout();
  };

  return (
    <aside aria-label="Main navigation" data-open={mobileOpen} className="glass shell-side flex flex-col overflow-hidden">
      <div className={`flex h-14 flex-none items-center gap-2.5 ${collapsed ? 'justify-center' : 'pl-[18px] pr-2'}`}>
        <BrandMark name={!collapsed} size={collapsed ? 28 : 38} />
        <button ref={closeRef} type="button" onClick={onClose} aria-label="Close navigation menu" className="icon-btn ml-auto lg:!hidden"><X className="h-5 w-5" aria-hidden /></button>
      </div>

      <nav aria-label="Pages" className="flex-1 overflow-y-auto overflow-x-hidden px-2.5 pb-3 [scrollbar-width:thin]">
        {groups.map((group, i) => {
          // Leadership sees every module, so only the groups in daily use start open. Smaller menus start fully open.
          const holdsCurrent = group.items.some(it => it.href === current?.href);
          const open = collapsed || (toggled[group.title] ?? (!staff || i < 2 || holdsCurrent));
          return (
            <div key={group.title} className={collapsed ? 'pt-3' : ''}>
              {!collapsed && (
                <button type="button" aria-expanded={open} aria-controls={`nav-group-${i}`} onClick={() => setToggled(t => ({ ...t, [group.title]: !open }))}
                  className="flex min-h-11 w-full items-center justify-between rounded-lg px-2.5 pb-1 pt-3 text-meta font-medium text-text-2 hover:text-text lg:min-h-0">
                  {group.title}<ChevronDown aria-hidden className={`h-3.5 w-3.5 transition-transform duration-150 ${open ? '' : '-rotate-90'}`} />
                </button>
              )}
              <ul id={`nav-group-${i}`} hidden={!open} className="space-y-px">
                {group.items.map(({ href, label, icon: Icon }) => (
                  <li key={href}>
                    <Link href={href} title={collapsed ? label : undefined} aria-current={current?.href === href ? 'page' : undefined} className={`nav-item ${collapsed ? 'justify-center' : ''}`}>
                      <Icon className="h-[18px] w-[18px] flex-none" strokeWidth={1.75} aria-hidden />
                      <span className={collapsed ? 'sr-only' : ''}>{label}</span>
                      {href === '/tasks' && badge.n > 0 && !collapsed && <em title={badge.label}><span aria-hidden>{badge.n}</span><span className="sr-only">{badge.label}</span></em>}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </nav>

      <div className={`flex items-center gap-2.5 border-t border-[var(--nav-divider)] py-2.5 ${collapsed ? 'justify-center' : 'pl-4 pr-2'}`}>
        <Avatar name={user?.name || ''} />
        {!collapsed && (
          <>
            <div className="min-w-0 flex-1">
              <p className="truncate text-body font-semibold leading-tight text-text">{user?.name || ''}</p>
              <p className="truncate text-label text-text-2">{user?.title || user?.role?.replace('_', ' ')}</p>
            </div>
            <button type="button" onClick={handleLogout} className="icon-btn" title="Log out" aria-label="Log out"><LogOut className="h-4 w-4" aria-hidden /></button>
          </>
        )}
      </div>
    </aside>
  );
}
