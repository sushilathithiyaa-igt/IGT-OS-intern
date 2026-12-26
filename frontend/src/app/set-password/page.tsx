'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import AuthShell, { AuthError, AuthTitle } from '@/components/auth/AuthShell';
import { API_BASE } from '@/lib/useApi';

/** Forced password change after an administrator issues a temporary password. */
export default function SetPasswordPage() {
  const router = useRouter();
  const { user, login } = useAuth();
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => { if (!user) router.push('/login'); }, [user, router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (password.length < 10 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) return setError('Password must be at least 10 characters and include a letter and a number.');
    if (password !== confirmPassword) return setError('Passwords do not match.');
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/api/users/set-password`, {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }),
      });
      const data = await res.json().catch(() => ({}));
      if (data.success && user) login({ ...user, mustChangePassword: false });
      else setError(data.error || 'Your password was not changed. Try again.');
    } catch {
      // Nothing was saved, so the person must not be let through as if it had been
      setError('Could not reach the server. Your password was not changed. Try again.');
    } finally { setLoading(false); }
  };

  if (!user) return null;
  return (
    <AuthShell>
      <AuthTitle lead={`Welcome, ${user.name?.split(' ')[0] ?? ''}. Choose your own password to continue.`}>Set new password</AuthTitle>
      <form onSubmit={handleSubmit} className="mt-6 space-y-4">
        <div>
          <label htmlFor="new-password" className="mb-1 block text-label font-medium text-text-2">New password</label>
          <input id="new-password" type="password" className="input-base min-h-11" value={password} onChange={e => setPassword(e.target.value)} required autoComplete="new-password" aria-describedby="new-password-hint" />
          <p id="new-password-hint" className="mt-1.5 text-label text-text-2">At least 10 characters, including a letter and a number.</p>
        </div>
        <div>
          <label htmlFor="confirm-password" className="mb-1 block text-label font-medium text-text-2">Confirm password</label>
          <input id="confirm-password" type="password" className="input-base min-h-11" value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} required autoComplete="new-password" />
        </div>
        {error && <AuthError>{error}</AuthError>}
        <button type="submit" disabled={loading} className="btn-primary min-h-11 w-full">{loading ? <><Loader2 className="h-4 w-4 animate-spin" aria-hidden />Saving…</> : 'Set password and continue'}</button>
      </form>
    </AuthShell>
  );
}
