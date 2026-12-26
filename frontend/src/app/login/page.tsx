'use client';

import React, { useEffect, useState } from 'react';
import { ArrowLeft, Eye, EyeOff, FlaskConical, Info, Loader2, MailCheck } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { fetchDemoEnabled } from '@/lib/demo';
import { API_BASE } from '@/lib/adminApi';
import AuthShell, { AuthError } from '@/components/auth/AuthShell';
import DemoWorkspaceSelector from '@/components/auth/DemoWorkspaceSelector';

type View = 'signin' | 'forgot' | 'forgot-sent' | 'demo';

const NOTICES: Record<string, string> = {
  session_ended: 'You were signed out because your access changed or your session ended. Sign in again to continue.',
};

export default function LoginPage() {
  const { login } = useAuth();
  const [view, setView] = useState<View>('signin');
  const [demoEnabled, setDemoEnabled] = useState(false); // true only when the backend proves local demo mode
  const [notice, setNotice] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => { fetchDemoEnabled().then(setDemoEnabled); }, []);
  useEffect(() => {
    const reason = new URLSearchParams(window.location.search).get('reason');
    if (reason && NOTICES[reason]) setNotice(NOTICES[reason]);
  }, []);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    if (!email || !password) return;
    setBusy(true); setError('');
    try {
      const res = await fetch(`${API_BASE}/api/login`, {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.user) login(data.user);
      else setError(data.error || 'Those details did not match. Check your email and password.');
    } catch { setError('Could not connect to the server.'); } finally { setBusy(false); }
  }

  async function handleForgot(e: React.FormEvent) {
    e.preventDefault();
    if (!email) return;
    setBusy(true); setError('');
    try {
      const res = await fetch(`${API_BASE}/api/users/forgot-password`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) });
      const data = await res.json().catch(() => ({}));
      if (data.ok) setView('forgot-sent'); else setError(data.error || 'Could not send the request.');
    } catch { setError('Could not connect to the server.'); } finally { setBusy(false); }
  }

  const back = (to: View) => (
    <button type="button" onClick={() => { setError(''); setView(to); }} className="mb-6 inline-flex items-center gap-1.5 text-label font-medium text-[var(--c-text-2)] hover:text-[var(--c-text)]">
      <ArrowLeft className="h-4 w-4" aria-hidden />Back to sign in
    </button>
  );
  const errorBox = error && <AuthError>{error}</AuthError>;

  if (view === 'demo' && demoEnabled) {
    return (
      <div className="app-canvas min-h-dvh text-[var(--c-text)]">
        <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">
          <div className="mb-8 flex flex-wrap items-center justify-between gap-3">
            <button type="button" onClick={() => setView('signin')} className="inline-flex items-center gap-1.5 text-label font-medium text-[var(--c-text-2)] hover:text-[var(--c-text)]"><ArrowLeft className="h-4 w-4" aria-hidden />Back</button>
            <button type="button" onClick={() => setView('signin')} className="text-label text-[var(--c-text-2)] hover:text-[var(--c-text)]">Use the normal sign-in instead</button>
          </div>
          <DemoWorkspaceSelector />
        </div>
      </div>
    );
  }

  return (
    <AuthShell>
      {view === 'signin' && (
        <form onSubmit={handleLogin} noValidate>
          <h1 className="text-[24px] font-bold leading-[30px] tracking-[-.02em] [overflow-wrap:anywhere]">Sign in</h1>
          <p className="mt-1.5 text-lead text-[var(--c-text-2)]">Continue to your Invictus OS workspace.</p>
          {notice && <p role="status" className="mt-4 flex items-start gap-2 rounded-[var(--radius-control)] border border-[var(--c-info)]/40 bg-[var(--c-info)]/10 px-3 py-2 text-label text-[var(--c-text)]"><Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--c-info)]" aria-hidden />{notice}</p>}

          <div className="mt-6 space-y-4">
            <label className="block"><span className="text-label font-medium text-[var(--c-text-2)]">Work email</span>
              <input type="email" value={email} onChange={e => setEmail(e.target.value)} className="input-base mt-1 min-h-11" placeholder="name@example.com" autoComplete="username" disabled={busy} required data-autofocus /></label>
            <div>
              <div className="flex items-center justify-between"><label htmlFor="login-password" className="text-label font-medium text-[var(--c-text-2)]">Password</label>
                <button type="button" onClick={() => { setError(''); setView('forgot'); }} className="text-label font-medium text-[var(--c-primary)] hover:underline">Forgot password?</button></div>
              <div className="relative mt-1">
                <input id="login-password" type={show ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)} className="input-base min-h-11 !pr-11" autoComplete="current-password" disabled={busy} required />
                <button type="button" onClick={() => setShow(s => !s)} aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show}
                  className="absolute right-1 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-md text-[var(--c-text-3)] hover:text-[var(--c-text)]">
                  {show ? <EyeOff className="h-4 w-4" aria-hidden /> : <Eye className="h-4 w-4" aria-hidden />}</button>
              </div>
            </div>
            {errorBox}
            <button type="submit" disabled={busy || !email || !password} className="btn-primary h-11 w-full disabled:opacity-50">
              {busy ? <><Loader2 className="h-4 w-4 animate-spin" aria-hidden />Signing in…</> : 'Sign in'}</button>
          </div>

          <p className="mt-6 text-label text-[var(--c-text-2)]">New here? Your administrator sends a single-use setup link. Open it to choose your password.</p>

          {demoEnabled && (
            <div className="mt-8 border-t border-[var(--c-border)] pt-6">
              <button type="button" onClick={() => setView('demo')} className="btn-outlined h-11 w-full"><FlaskConical className="h-4 w-4" aria-hidden />Explore with demo accounts
                <span className="rounded-full bg-warning-soft px-2 py-0.5 text-meta font-medium text-warning">Local only</span></button>
            </div>
          )}
        </form>
      )}

      {view === 'forgot' && (
        <form onSubmit={handleForgot} noValidate>
          {back('signin')}
          <h1 className="text-[24px] font-bold leading-[30px] tracking-[-.02em] [overflow-wrap:anywhere]">Reset your password</h1>
          <p className="mt-1.5 text-lead text-[var(--c-text-2)]">Enter your work email. An administrator is notified and sends you a secure, single-use reset link.</p>
          <label className="mt-6 block"><span className="text-label font-medium text-[var(--c-text-2)]">Work email</span>
            <input type="email" value={email} onChange={e => setEmail(e.target.value)} className="input-base mt-1 min-h-11" autoComplete="username" required data-autofocus /></label>
          <div className="mt-4 space-y-4">{errorBox}
            <button type="submit" disabled={busy || !email} className="btn-primary h-11 w-full disabled:opacity-50">{busy ? <><Loader2 className="h-4 w-4 animate-spin" aria-hidden />Sending…</> : 'Request reset link'}</button></div>
        </form>
      )}

      {view === 'forgot-sent' && (
        <div role="status">
          <MailCheck className="h-10 w-10 text-[var(--c-success)]" aria-hidden />
          <h1 className="mt-4 text-[24px] font-bold leading-[30px] tracking-[-.02em] [overflow-wrap:anywhere]">Request sent</h1>
          <p className="mt-2 text-body text-[var(--c-text-2)]">If an account exists for that email, your administrator has been notified and can send you a secure reset link. No password is ever shared with you; you choose your own.</p>
          <button type="button" onClick={() => setView('signin')} className="btn-primary mt-6 h-11 w-full">Back to sign in</button>
        </div>
      )}
    </AuthShell>
  );
}
