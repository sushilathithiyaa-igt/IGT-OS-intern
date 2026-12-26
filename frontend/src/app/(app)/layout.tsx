'use client';

import { useState, useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useApp } from '@/contexts/AppContext';
import { useAuth } from '@/contexts/AuthContext';
import SideNavBar from '@/components/layout/SideNavBar';
import TopAppBar from '@/components/layout/TopAppBar';
import BottomTabBar from '@/components/layout/BottomTabBar';
import ContentHost from '@/components/social/ContentHost';
import { SCRIM_CLASS } from '@/components/ui/scrim';
import { useEscapeKey } from '@/components/tasks/useEscapeKey';
import { canOpen, homeFor } from '@/lib/navigation';

// Width of the floating sidebar; the gutters around it live in globals.css (.shell-*).
const SIDEBAR_FULL = 246;
const SIDEBAR_COLLAPSED = 78;

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { state, setCurrentUser } = useApp();
  const { user, grantedPagesReady } = useAuth();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  // Close the drawer after navigating, and on Escape.
  useEffect(() => { setMobileNavOpen(false); }, [pathname]);
  const closeNav = () => { setMobileNavOpen(false); document.getElementById('open-nav')?.focus(); };
  useEscapeKey(closeNav, mobileNavOpen);
  
  useEffect(() => {
    if (user) {
      const mockUser = state.teamMembers.find(m => m.email === user.email);
      const activeId = mockUser ? mockUser.id : user.id;
      if (state.currentUserId !== activeId) {
        setCurrentUser(activeId);
      }
    }
  }, [user, state.teamMembers, state.currentUserId, setCurrentUser]);
  
  const sw = collapsed ? SIDEBAR_COLLAPSED : SIDEBAR_FULL;

  useEffect(() => {
    if (!user) return;
    // Wait for the granted-pages fetch to finish before deciding to redirect — otherwise
    // a user with a real grant gets bounced away for the split second before it loads.
    if (!grantedPagesReady) return;

    if (pathname !== '/' && !canOpen(user, pathname)) router.push(homeFor(user));
  }, [pathname, user, router, grantedPagesReady]);

  return (
    <div className="h-dvh overflow-hidden" style={{ ['--sw' as string]: `${sw}px` }}>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[200] focus:rounded-md focus:bg-[var(--c-surface)] focus:px-3 focus:py-2 focus:text-sm focus:font-semibold focus:text-[color:var(--c-text)] focus:shadow-[var(--shadow-card)]"
      >
        Skip to main content
      </a>
      {mobileNavOpen && (
        <div className={`lg:hidden fixed inset-0 z-[45] ${SCRIM_CLASS}`} onClick={closeNav} aria-hidden />
      )}
      <SideNavBar
        collapsed={collapsed}
        mobileOpen={mobileNavOpen}
        onClose={closeNav}
      />
      <TopAppBar collapsed={collapsed} onToggleSidebar={() => setCollapsed(c => !c)} onMenuClick={() => setMobileNavOpen(true)} />
      <main
        id="main-content"
        tabIndex={-1}
        className="app-canvas shell-main"
      >
        {state.globalError ? (
          <div role="alert" className="flex flex-col items-center justify-center h-full text-center">
            <div className="text-[var(--c-error)] text-xl font-medium mb-4">API Error</div>
            <p className="text-[var(--c-text-2)] mb-6">{state.globalError}</p>
            <button onClick={() => window.location.reload()} className="btn-outlined">
              Retry
            </button>
          </div>
        ) : state.isGlobalLoading ? (
          <div className="animate-pulse space-y-6" role="status" aria-busy="true" aria-label="Loading">
            <div className="h-10 shimmer rounded-[var(--radius-control)] w-1/4"></div>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              {[1,2,3,4].map(i => <div key={i} className="h-24 shimmer rounded-[var(--radius-card)] border border-[var(--c-border)]"></div>)}
            </div>
            <div className="h-64 shimmer rounded-[var(--radius-card)] border border-[var(--c-border)]"></div>
          </div>
        ) : (
          children
        )}
      </main>
      <ContentHost />
      <BottomTabBar onMore={() => setMobileNavOpen(true)} />
    </div>
  );
}
