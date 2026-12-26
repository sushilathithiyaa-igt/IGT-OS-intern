import { useMemo } from 'react';
import { useApp } from '@/contexts/AppContext';
import { useAuth } from '@/contexts/AuthContext';
import { isAssignable } from '@/lib/data';
import { isStaffRole } from '@/lib/taskRights';

export interface Person { id: string; name: string }
const CREATIVE = ['social_media', 'design', 'video'];

/** Who can be chosen on a post. `makers` mirrors the server rule: outside leadership and operations, production work goes to the creative departments only. */
export function usePlanPeople(): { people: Person[]; makers: Person[] } {
  const { state } = useApp();
  const { user } = useAuth();
  return useMemo(() => {
    const all = state.teamMembers.filter(m => isAssignable(m) && m.role !== 'viewer').sort((a, b) => a.name.localeCompare(b.name));
    const pick = (l: typeof all) => l.map(m => ({ id: m.id, name: m.name }));
    return { people: pick(all), makers: pick(isStaffRole(user?.role) ? all : all.filter(m => m.id === user?.id || (CREATIVE.includes(m.departmentKey || '') && !['admin', 'super_admin'].includes(m.role)))) };
  }, [state.teamMembers, user]);
}
