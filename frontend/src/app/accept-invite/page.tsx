'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, Circle, Eye, EyeOff, Loader2, ShieldAlert } from 'lucide-react';
import AuthShell, { AuthError } from '@/components/auth/AuthShell';
import { api, ApiError } from '@/lib/adminApi';

type Phase = 'checking' | 'invalid' | 'ready' | 'done';
interface Validation { purpose: 'invite' | 'reset'; name: string; email: string; expiresAt: string }

// The single-use link carries its token in the URL FRAGMENT (never sent to a server, proxy or Referer). It is read once into memory
// and removed from the address bar immediately.
export default function AcceptInvitePage() {
  const [phase, setPhase] = useState<Phase>('checking');
  const [token, setToken] = useState('');
  const [info, setInfo] = useState<Validation | null>(null);
  const [message, setMessage] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const raw = new URLSearchParams(window.location.hash.replace(/^#/, '')).get('token') || '';
    window.history.replaceState(null, '', window.location.pathname);
    if (!raw) { setMessage('This page needs a setup link from your administrator.'); setPhase('invalid'); return; }
    setToken(raw);
    api<Validation & { valid: true }>('/api/invitations/validate', { method: 'POST', json: { token: raw } })
      .then(v => { setInfo(v); setPhase('ready'); })
      .catch(e => { setMessage(e instanceof ApiError ? e.message : 'Could not reach the server. Try again in a moment.'); setPhase('invalid'); });
  }, []);

  const rules = useMemo(() => [
    { ok: password.length >= 10, label: 'At least 10 characters' },
    { ok: /[A-Za-z]/.test(password), label: 'Contains a letter' },
    { ok: /\d/.test(password), label: 'Contains a number' },
    { ok: password.length > 0 && password === confirm, label: 'Both entries match' },
  ], [password, confirm]);
  const canSubmit = rules.every(r => r.ok) && !busy;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setBusy(true); setError('');
    try {
      await api('/api/invitations/accept', { method: 'POST', json: { token, password } });
      setPassword(''); setConfirm(''); setToken('');
      setPhase('done');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not reach the server.');
      if (err instanceof ApiError && err.status === 404) { setMessage(err.message); setPhase('invalid'); }
    } finally { setBusy(false); }
  }

  return (
    <AuthShell>
      {phase === 'checking' && (
        <div role="status" className="flex items-center gap-3 text-body text-[var(--c-text-2)]"><Loader2 className="h-5 w-5 animate-spin" aria-hidden />Checking your link…</div>
      )}

      {phase === 'invalid' && (
        <div role="alert">
          <ShieldAlert className="h-10 w-10 text-[var(--c-warning)]" aria-hidden />
          <h1 className="mt-4 text-[24px] font-bold leading-[30px] tracking-[-.02em] [overflow-wrap:anywhere]">This link can’t be used</h1>
          <p className="mt-2 text-body text-[var(--c-text-2)]">{message}</p>
          <p className="mt-2 text-label text-[var(--c-text-2)]">Setup links work once and expire for your protection. An administrator can issue a new one.</p>
          <Link href="/login" className="btn-outlined mt-6 h-10 inline-flex">Go to sign in</Link>
        </div>
      )}

      {phase === 'ready' && info && (
        <form onSubmit={submit} noValidate>
          <h1 className="text-[24px] font-bold leading-[30px] tracking-[-.02em] [overflow-wrap:anywhere]">{info.purpose === 'invite' ? `Welcome, ${info.name.split(' ')[0]}` : 'Choose a new password'}</h1>
          <p className="mt-1.5 text-lead text-[var(--c-text-2)]">
            {info.purpose === 'invite' ? 'Choose a password to activate your account.' : 'Your administrator started a password reset for your account.'}
          </p>
          <p className="mt-3 text-label text-[var(--c-text-2)]">Account <span className="font-medium text-[var(--c-text-2)]">{info.email}</span> · link valid until {new Date(info.expiresAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</p>

          <div className="mt-6 space-y-4">
            <label className="block">
              <span className="text-label font-medium text-[var(--c-text-2)]">New password</span>
              <div className="relative mt-1">
                <input type={show ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)} autoComplete="new-password" required className="input-base min-h-11 !pr-11" data-autofocus />
                <button type="button" onClick={() => setShow(s => !s)} aria-label={show ? 'Hide passwords' : 'Show passwords'} aria-pressed={show}
                  className="absolute right-1 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-md text-[var(--c-text-3)] hover:text-[var(--c-text)]">
                  {show ? <EyeOff className="h-4 w-4" aria-hidden /> : <Eye className="h-4 w-4" aria-hidden />}
                </button>
              </div>
            </label>
            <label className="block">
              <span className="text-label font-medium text-[var(--c-text-2)]">Confirm password</span>
              <input type={show ? 'text' : 'password'} value={confirm} onChange={e => setConfirm(e.target.value)} autoComplete="new-password" required className="input-base mt-1 min-h-11" />
            </label>
          </div>

          <ul aria-label="Password requirements" className="mt-4 space-y-1.5">
            {rules.map(r => (
              <li key={r.label} className={`flex items-center gap-2 text-label ${r.ok ? 'text-[var(--c-success)]' : 'text-[var(--c-text-2)]'}`}>
                {r.ok ? <CheckCircle2 className="h-4 w-4" aria-hidden /> : <Circle className="h-4 w-4" aria-hidden />}{r.label}<span className="sr-only">{r.ok ? ' met' : ' not met yet'}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-label text-[var(--c-text-2)]">Do not include your name or email in the password.</p>

          {error && <div className="mt-4"><AuthError>{error}</AuthError></div>}

          <button type="submit" disabled={!canSubmit} className="btn-primary mt-6 h-11 w-full disabled:opacity-50">
            {busy ? <><Loader2 className="h-4 w-4 animate-spin" aria-hidden />Saving…</> : info.purpose === 'invite' ? 'Activate account' : 'Save new password'}
          </button>
        </form>
      )}

      {phase === 'done' && (
        <div role="status">
          <CheckCircle2 className="h-10 w-10 text-[var(--c-success)]" aria-hidden />
          <h1 className="mt-4 text-[24px] font-bold leading-[30px] tracking-[-.02em] [overflow-wrap:anywhere]">Password saved</h1>
          <p className="mt-2 text-body text-[var(--c-text-2)]">Your account is ready. Sign in with your email and the new password. Any older sessions have been signed out.</p>
          <Link href="/login" className="btn-primary mt-6 h-11 inline-flex w-full">Continue to sign in</Link>
        </div>
      )}
    </AuthShell>
  );
}
