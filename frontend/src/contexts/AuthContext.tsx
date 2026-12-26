'use client';

import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { SESSION_ENDED_EVENT } from '@/lib/adminApi';

// Pages reachable without a session (the setup-link page authenticates by its single-use token instead).
const PUBLIC_PATHS = ['/login', '/accept-invite'];
const isPublic = (path: string) => PUBLIC_PATHS.some(p => path === p || path.startsWith(`${p}/`));

export interface User {
  id: string;
  name: string;
  role: string;
  email: string;
  department: string;
  mustChangePassword?: boolean;
  destination?: string;
  grantedPages?: string[];
  title?: string;
  isHead?: boolean; // head of their department: reviews and reassigns that department's work
  canAssignAnywhere?: boolean; // may give work to other departments (decided by the server)
  isDemo?: boolean; // seeded fictional account from the local demo seed
  demoGroup?: string; // 'team' (confirmed register) or 'fixture' (fictional test personas); only 'fixture' sessions see fictional test clients in pickers
}

interface AuthContextType {
  user: User | null;
  loading: boolean;
  grantedPagesReady: boolean;
  login: (user: User) => void;
  logout: (reason?: string) => void;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  loading: true,
  grantedPagesReady: false,
  login: () => {},
  logout: () => {},
});

// The session itself lives in HttpOnly cookies the browser sends automatically — the
// frontend never reads or stores a token. This maps the (snake_case) GET /api/users/me
// response into the same shape POST /api/login already returns.
function mapMeResponse(data: any): User {
  return {
    id: data.id,
    name: data.name,
    email: data.email,
    role: data.role,
    department: data.department || '',
    mustChangePassword: data.must_change_password,
    destination: data.destination,
    grantedPages: data.granted_pages || [],
    title: data.title || '',
    isHead: !!data.is_head_of_department,
    canAssignAnywhere: !!data.can_assign_anywhere,
    isDemo: !!data.is_demo,
    demoGroup: data.demo_group || undefined,
  };
}

// How often to silently refresh the access token while the app is open, well under its
// 15-minute lifetime so an active session never hits a 401 mid-use. If this fails, the
// refresh token itself has expired/been revoked and the user is signed out.
const SILENT_REFRESH_INTERVAL_MS = 10 * 60 * 1000;

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [grantedPagesReady, setGrantedPagesReady] = useState(false);
  const [isMounted, setIsMounted] = useState(false);
  const router = useRouter();
  const pathname = usePathname();
  const userRef = useRef<User | null>(null);
  const endedReason = useRef<string | null>(null); // why the session ended, so the sign-out redirect can explain it
  useEffect(() => { userRef.current = user; }); // synced after commit, not during render

  const baseUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

  const fetchMe = useCallback(async (): Promise<User | null> => {
    const res = await fetch(`${baseUrl}/api/users/me`, { credentials: 'include' });
    if (!res.ok) return null;
    const data = await res.json();
    return mapMeResponse(data);
  }, [baseUrl]);

  const refreshSession = useCallback(async (): Promise<boolean> => {
    try {
      const res = await fetch(`${baseUrl}/api/auth/refresh`, { method: 'POST', credentials: 'include' });
      return res.ok;
    } catch {
      return false;
    }
  }, [baseUrl]);

  // The server revoked this session (employee disabled, role changed, password reset). Drop all local state at once.
  const endSession = useCallback((reason: string) => {
    endedReason.current = reason;
    try { localStorage.removeItem('invictus_app_state_v2'); } catch { /* storage unavailable */ }
    setUser(null);
    router.push(`/login?reason=${encodeURIComponent(reason)}`);
  }, [router]);

  useEffect(() => {
    const onEnded = () => { if (userRef.current) endSession('session_ended'); };
    window.addEventListener(SESSION_ENDED_EVENT, onEnded);
    return () => window.removeEventListener(SESSION_ENDED_EVENT, onEnded);
  }, [endSession]);

  // Session restore on load — there's no token in JS to check, so this asks the backend
  // whether the request's cookies represent a valid session. If the (short-lived) access
  // token cookie has already expired, one silent refresh is attempted before giving up, so
  // a plain browser refresh doesn't log an otherwise-valid session out.
  useEffect(() => {
    setIsMounted(true);
    let cancelled = false;

    (async () => {
      try {
        let me = await fetchMe();
        if (!me) {
          const refreshed = await refreshSession();
          if (refreshed) me = await fetchMe();
        }
        if (!cancelled) setUser(me);
      } catch (e) {
        if (!cancelled) setUser(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, [fetchMe, refreshSession]);

  // Background silent refresh so long-lived sessions don't quietly expire mid-use.
  useEffect(() => {
    if (!user) return;
    const interval = setInterval(async () => {
      const ok = await refreshSession();
      if (!ok && userRef.current) endSession('session_ended');
    }, SILENT_REFRESH_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [user, refreshSession, endSession]);

  useEffect(() => {
    if (!user) {
      setGrantedPagesReady(false);
      return;
    }
    setGrantedPagesReady(false);
    fetchMe()
      .then(me => {
        if (me) setUser(prev => prev ? { ...prev, grantedPages: me.grantedPages } : prev);
      })
      .catch(err => console.error('Failed to load granted pages:', err))
      .finally(() => setGrantedPagesReady(true));
  }, [user?.id, fetchMe]);

  // Silently refresh granted pages on every navigation (and when the tab regains focus). This doubles as the revocation check: an
  // admin-granted page shows up without a re-login, and a session the server has revoked (employee disabled, role changed, password
  // reset) ends here instead of lingering until the next 10-minute refresh. Does not touch grantedPagesReady.
  const revalidate = useCallback(async () => {
    if (!userRef.current) return;
    const res = await fetch(`${baseUrl}/api/users/me`, { credentials: 'include' });
    if (res.status === 401) { // revoked or expired: one refresh attempt, otherwise the session is over
      if (await refreshSession()) return;
      endSession('session_ended');
      return;
    }
    if (!res.ok) return;
    const me = mapMeResponse(await res.json());
    setUser(prev => prev ? { ...prev, grantedPages: me.grantedPages } : prev);
  }, [baseUrl, refreshSession, endSession]);

  useEffect(() => {
    if (!user) return;
    revalidate().catch(err => console.error('Failed to refresh session state:', err));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  useEffect(() => {
    const onFocus = () => { revalidate().catch(() => {}); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => { window.removeEventListener('focus', onFocus); document.removeEventListener('visibilitychange', onFocus); };
  }, [revalidate]);

  const getDashboardRoute = (user: User | null) => {
    if (!user) return '/login';
    if (user.mustChangePassword) return '/set-password';
    if (user.destination) return user.destination;

    const { role } = user;
    if (role === 'admin' || role === 'ops') return '/dashboard';
    return '/my-workspace';
  };

  useEffect(() => {
    if (!loading && isMounted) {
      if (!user && !isPublic(pathname)) {
        const why = endedReason.current; endedReason.current = null;
        router.push(why ? `/login?reason=${encodeURIComponent(why)}` : '/login');
      } else if (user) {
        if (user.mustChangePassword && pathname !== '/set-password') {
          router.push('/set-password');
        } else if (!user.mustChangePassword && (pathname === '/login' || pathname === '/set-password')) {
          router.push(getDashboardRoute(user));
        }
      }
    }
  }, [user, loading, pathname, router, isMounted]);

  const login = (newUser: User) => {
    setUser(newUser);
    router.push(getDashboardRoute(newUser));
  };

  const logout = (reason?: string) => {
    fetch(`${baseUrl}/api/auth/logout`, { method: 'POST', credentials: 'include' }).catch(() => {});
    // The app-state cache holds tasks, client commercials, roster and attendance - it must not
    // survive into the next person's session on a shared browser.
    try { localStorage.removeItem('invictus_app_state_v2'); } catch { /* storage unavailable */ }
    endedReason.current = reason ?? null;
    setUser(null);
    router.push(reason ? `/login?reason=${encodeURIComponent(reason)}` : '/login');
  };

  return (
    <AuthContext.Provider value={{ user, loading, grantedPagesReady, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
