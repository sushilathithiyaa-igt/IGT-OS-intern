'use client';
import { useCallback, useEffect, useState } from 'react';
import { useApp } from '@/contexts/AppContext';
import { useAuth } from '@/contexts/AuthContext';
import { canOpen } from '@/lib/navigation';
import { CONTENT_CHANGED, fetchItem, type ContentItem } from '@/lib/content';
import Dialog from '@/components/ui/Dialog';
import { DetailDialog } from './ContentDialogs';
import { usePlanPeople } from './usePlanPeople';

/** The one place a content item opens, from the plan, My Day, a task or a dashboard. A change also reloads the tasks, because the two move together. */
export default function ContentHost() {
  const { reloadData } = useApp();
  const { user } = useAuth();
  const { people, makers } = usePlanPeople();
  const [item, setItem] = useState<ContentItem | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const open = (e: Event) => { setItem(null); setError(''); fetchItem((e as CustomEvent<{ id: string }>).detail.id).then(setItem, x => setError(x instanceof TypeError ? 'The server could not be reached.' : x.message)); };
    window.addEventListener('open-content', open);
    return () => window.removeEventListener('open-content', open);
  }, []);
  const changed = useCallback(() => { window.dispatchEvent(new CustomEvent(CONTENT_CHANGED)); void reloadData(); }, [reloadData]);
  if (error) return <Dialog title="This post could not be opened" size="sm" onClose={() => setError('')}><p role="alert">{error}</p></Dialog>;
  if (!item || !user) return null;
  return <DetailDialog key={item.id} initial={item} people={people} makers={makers} user={{ id: user.id, role: user.role }} plan={canOpen(user, '/social')} onChanged={changed} onClose={() => setItem(null)} />;
}
