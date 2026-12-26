'use client';

import React from 'react';
import { Sun, Moon } from 'lucide-react';
import { useTheme } from '@/contexts/ThemeContext';
import BrandMark from '@/components/ui/BrandMark';

/** Heading and lead text for a signed-out screen. */
export function AuthTitle({ children, lead }: { children: React.ReactNode; lead?: React.ReactNode }) {
  return <><h1 className="text-[24px] font-bold leading-[30px] tracking-[-.02em] [overflow-wrap:anywhere]">{children}</h1>{lead && <p className="mt-1.5 text-lead text-text-2">{lead}</p>}</>;
}
export const AuthError = ({ children }: { children: React.ReactNode }) => <p role="alert" className="rounded-[var(--radius-control)] bg-error-soft px-3 py-2.5 text-label text-error">{children}</p>;

/** Shared frame for every signed-out screen: the app's canvas with one solid card. Only the floating theme control is glass. */
export default function AuthShell({ children }: { children: React.ReactNode }) {
  const { theme, toggle } = useTheme();
  const other = theme === 'dark' ? 'light' : 'dark';
  return (
    <div className="app-canvas relative flex min-h-dvh flex-col items-center px-4 py-10 text-text sm:justify-center">
      <button type="button" onClick={toggle} aria-label={`Switch to ${other} theme`} className="glass icon-btn !absolute right-4 top-4 !h-11 !w-11">
        {theme === 'dark' ? <Sun className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden /> : <Moon className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden />}
      </button>
      <div className="mb-7 mt-8 sm:mt-0"><BrandMark size={56} /></div>
      <main className="page-enter w-full max-w-[420px] rounded-[var(--radius-shell)] bg-surface p-6 shadow-[var(--shadow-glass)] sm:p-8">{children}</main>
      <p className="mt-6 max-w-[380px] text-center text-label text-text-2">Access follows your role and is checked by the server on every request.</p>
    </div>
  );
}
