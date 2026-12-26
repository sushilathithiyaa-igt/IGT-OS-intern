import { isAssignable, type TeamMember } from '@/lib/data';
import { isLeadershipRole, isStaffRole } from '@/lib/taskRights';

// Mirrors canAssignAnywhere / checkAssignScope in backend/src/lib/access.ts; the server enforces it.

/** People this person may give work to: leadership and anyone the server allows to assign across departments: everyone, operations anyone but leadership, everyone else their own department. */
export function assignOptions(me: TeamMember | undefined, anywhere: boolean | undefined, all: TeamMember[]): TeamMember[] {
  const people = all.filter(isAssignable); // disabled and invited people take no new work
  if (!me) return [];
  if (isLeadershipRole(me.role) || (anywhere && !isStaffRole(me.role))) return people;
  if (isStaffRole(me.role)) return people.filter(m => m.id === me.id || !isLeadershipRole(m.role));
  return people.filter(m => m.id === me.id || (!!me.department && m.department === me.department && !isLeadershipRole(m.role)));
}
