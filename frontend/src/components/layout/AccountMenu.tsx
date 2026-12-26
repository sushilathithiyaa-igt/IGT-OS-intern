'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { LogOut, Repeat, X, FlaskConical, Moon, Sun } from 'lucide-react';
import { useTheme } from '@/contexts/ThemeContext';
import Avatar from '@/components/ui/Avatar';
import { useAuth } from '@/contexts/AuthContext';
import DemoWorkspaceSelector from '@/components/auth/DemoWorkspaceSelector';
import { departmentLabel } from '@/lib/demo';

const ROLE_LABEL: Record<string, string> = { admin: 'Admin', super_admin: 'Super admin', ops: 'Operations', team: 'Team', viewer: 'Viewer' };

// Active-account indicator + role + logout. In local demo mode also shows the DEMO DATA label and a
// "Switch demo account" dialog (the selector signs in via the server, which ends the previous session first).
export default function AccountMenu() {
  const { user, logout } = useAuth();
  const { theme, toggle } = useTheme();
  const [open, setOpen] = useState(false);
  const [switching, setSwitching] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); setSwitching(false); } };
    const onDown = (e: MouseEvent) => { if (open && rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onDown);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('mousedown', onDown); };
  }, [open]);

  useEffect(() => { if (switching) closeRef.current?.focus(); }, [switching]);

  if (!user) return null;

  return (
    <>
      {user.isDemo && (
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-meta font-medium"
          style={{ background: 'color-mix(in srgb, var(--c-amber) 20%, transparent)', color: 'var(--c-amber-ink)' }}
          title="Fictional seeded data on a local database">
          <FlaskConical className="w-3 h-3" aria-hidden /> <span aria-hidden className="sm:hidden">Demo</span><span className="max-sm:sr-only">Demo data</span>
        </span>
      )}
      <div className="relative" ref={rootRef}>
        <button type="button" onClick={() => setOpen(o => !o)} aria-haspopup="menu" aria-expanded={open}
          aria-label={`Account menu, signed in as ${user.name}, ${ROLE_LABEL[user.role] || user.role}`}
          className="icon-btn">
          <Avatar name={user.name} size={32} />
        </button>

        {open && (
          <div role="menu" className="floating absolute right-0 top-full mt-2 w-72 p-2 z-[var(--z-popover)]">
            <div className="px-3 py-2 border-b" style={{ borderColor: 'var(--c-border)' }}>
              <p className="text-[13px] font-semibold text-app-text truncate">{user.name}</p>
              <p className="text-label text-app-text2 truncate">{user.title || ROLE_LABEL[user.role]} · {departmentLabel(user.department || 'general')}</p>
              <p className="mt-1 inline-block rounded-full px-2 py-0.5 text-meta font-semibold" style={{ background: 'var(--c-surface-2)', color: 'var(--c-text-2)' }}>
                Role: {ROLE_LABEL[user.role] || user.role}
              </p>
            </div>
            {user.isDemo && (
              <button role="menuitem" type="button" onClick={() => { setOpen(false); setSwitching(true); }}
                className="mt-1 flex w-full items-center gap-2 rounded-[var(--radius-control)] min-h-11 px-3 py-2 text-body text-app-text hover:bg-app-hover">
                <Repeat className="w-4 h-4 text-app-text3" aria-hidden /> Switch demo account
              </button>
            )}
            <button role="menuitem" type="button" onClick={toggle} className="flex w-full items-center gap-2 rounded-[var(--radius-control)] min-h-11 px-3 py-2 text-body text-app-text hover:bg-app-hover">
              {theme === 'dark' ? <Sun className="w-4 h-4 text-app-text3" aria-hidden /> : <Moon className="w-4 h-4 text-app-text3" aria-hidden />} Use {theme === 'dark' ? 'light' : 'dark'} theme
            </button>
            <button role="menuitem" type="button" onClick={() => { setOpen(false); logout(); }}
              className="flex w-full items-center gap-2 rounded-[var(--radius-control)] min-h-11 px-3 py-2 text-body text-app-text hover:bg-app-hover">
              <LogOut className="w-4 h-4 text-app-text3" aria-hidden /> Log out
            </button>
          </div>
        )}
      </div>

      {/* Portalled: the glass bar's backdrop filter would otherwise trap a fixed dialog inside the 54px bar */}
      {switching && createPortal(
        <div className="fixed inset-0 z-[var(--z-dialog)] flex items-start justify-center overflow-y-auto p-4 md:p-10" role="dialog" aria-modal="true" aria-label="Switch demo account">
          <div className="fixed inset-0 bg-[color-mix(in_srgb,#081012_45%,transparent)]" onClick={() => setSwitching(false)} aria-hidden />
          <div className="relative w-full max-w-6xl rounded-[var(--radius-shell)] p-5 md:p-8 bg-app-bg" style={{ background: 'var(--c-bg)', border: '1px solid var(--c-border)', boxShadow: 'var(--shadow-modal)' }}>
            <button ref={closeRef} type="button" onClick={() => setSwitching(false)} aria-label="Close"
              className="absolute right-4 top-4 rounded-md p-2 text-app-text2 hover:bg-app-hover"><X className="w-5 h-5" aria-hidden /></button>
            <DemoWorkspaceSelector activeId={user.id} heading="Switch demo account" />
          </div>
        </div>, document.body
      )}
    </>
  );
}
