import { useCallback, useEffect, useState } from 'react';

export const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

export async function getJson<T>(path: string): Promise<T> {
  const r = await fetch(`${API_BASE}${path}`, { credentials: 'include' });
  if (!r.ok) throw new Error(r.status === 403 ? 'You do not have access to this.' : `The server answered with an error (${r.status}).`);
  return r.json();
}

/** One GET with separate loading, failed and loaded states, so a panel can say "unavailable" instead of showing a made-up zero. Pass null to skip the request. */
export function useApi<T>(path: string | null) {
  const [got, setGot] = useState<{ path: string; data: T } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (!path) return;
    let live = true;
    getJson<T>(path).then(d => { if (live) { setGot({ path, data: d }); setError(null); } }, e => { if (live) setError(e instanceof TypeError ? 'The server could not be reached.' : e.message); });
    return () => { live = false; };
  }, [path, turn]);
  const reload = useCallback(() => setTurn(n => n + 1), []);
  const data = got && got.path === path ? got.data : null; // never the previous path's answer
  return { data, error, loading: !!path && !data && !error, reload };
}
