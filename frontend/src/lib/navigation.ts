import {
  BookOpen, Briefcase, CalendarDays, ChartLine, CircleCheck, Clock, CodeXml, FolderKanban, ClipboardCheck, Gauge, Handshake, History, IndianRupee, House, KeyRound,
  IdCard, Megaphone, NotebookPen, MessageSquareText, Palette, Plug, Receipt, Shield, Sparkles, Timer, TreePalm, Truck, User, UserPlus, Users, Scale, Target, type LucideIcon, Wallet } from 'lucide-react';

export interface NavItem { href: string; label: string; icon: LucideIcon; staffOnly?: boolean }
type AccessUser = { role: string; department?: string; isHead?: boolean; grantedPages?: string[] } | null | undefined;

export const NAV_GROUPS: { title: string; items: NavItem[] }[] = [
  { title: 'Workspace', items: [
    { href: '/dashboard', label: 'Command Centre', icon: Gauge, staffOnly: true },
    { href: '/my-workspace', label: 'My Day', icon: House },
    { href: '/tasks', label: 'Tasks', icon: CircleCheck },
    { href: '/calendar', label: 'Calendar', icon: CalendarDays },
    { href: '/meetings', label: 'Meetings', icon: MessageSquareText },
    { href: '/people/approvals', label: 'Approvals', icon: ClipboardCheck },
    { href: '/register', label: 'Commitments', icon: Handshake },
    { href: '/daily', label: 'Daily reports', icon: NotebookPen },
    { href: '/knowledge', label: 'Knowledge base', icon: BookOpen },
    { href: '/ai', label: 'Cortex', icon: Sparkles },
  ] },
  { title: 'Delivery', items: [
    { href: '/clients', label: 'Clients', icon: Briefcase },
    { href: '/projects', label: 'Projects', icon: FolderKanban },
    { href: '/delivery', label: 'Delivery', icon: Truck },
    { href: '/development', label: 'Development', icon: CodeXml },
  ] },
  { title: 'Marketing', items: [
    { href: '/social', label: 'Social', icon: Megaphone },
    { href: '/creative', label: 'Creative work', icon: Palette },
    { href: '/marketing', label: 'Performance', icon: ChartLine },
    { href: '/ad-budget', label: 'Ad funds', icon: Wallet },
  ] },
  { title: 'Sales', items: [
    { href: '/sales', label: 'Sales', icon: Target },
  ] },
  { title: 'Finance', items: [
    { href: '/finance', label: 'Finance', icon: IndianRupee },
  ] },
  { title: 'People', items: [
    { href: '/team', label: 'Team', icon: Users },
    { href: '/team/workload', label: 'Workload', icon: Scale },
    { href: '/people/attendance', label: 'Attendance', icon: Clock },
    { href: '/people/leave', label: 'Leave', icon: TreePalm },
    { href: '/people/timesheets', label: 'Timesheets', icon: Timer },
    { href: '/people/expenses', label: 'Expenses', icon: Receipt },
    { href: '/people/hr', label: 'HR', icon: IdCard },
    { href: '/people/recruitment', label: 'Recruitment', icon: UserPlus },
    { href: '/my-profile', label: 'My profile', icon: User },
  ] },
  { title: 'Administration', items: [
    { href: '/admin', label: 'Admin', icon: Shield },
    { href: '/connections', label: 'Connections', icon: Plug, staffOnly: true },
    { href: '/audit', label: 'Audit log', icon: History },
    { href: '/credentials', label: 'Credentials', icon: KeyRound },
  ] },
];

const under = (path: string, base: string) => path === base || path.startsWith(`${base}/`);
const TEAM_PAGES = ['/my-workspace', '/tasks', '/my-profile', '/calendar', '/meetings', '/team', '/projects', '/knowledge'];
// Everybody's own attendance, leave, timesheet, expenses, requests and client commitments. What else a person sees there is decided by the server.
const SELF_PAGES = ['/people/attendance', '/people/leave', '/people/leave-requests', '/people/timesheets', '/people/expenses', '/people/approvals', '/register', '/daily'];
const LEAVING_PAGE = '/people/leaving', ACCESS_PAGE = '/clients/access'; // handing over a leaver's work: HR and staff; the access register: staff only
const HR_PAGES = ['/people/hr', '/people/recruitment']; // records, documents and candidates: HR department and leadership only
const OPS_BLOCKED = ['/admin', '/credentials', '/audit', '/ai', '/finance', '/sales'];
// Extra pages by department, matching what the server lets that department read (backend/src/lib/access.ts).
const DEPARTMENT_PAGES: Record<string, string[]> = {
  social_media: ['/creative'], design: ['/creative'], video: ['/creative'],
  finance: ['/finance', '/clients', '/ad-budget'], hr: [LEAVING_PAGE, ...HR_PAGES], development: ['/development'], performance_marketing: ['/marketing', '/ad-budget'], sales: ['/sales'], bd: ['/sales'],
};

/** Which pages a role may open. The app layout redirects by this and the navigation shows by it, so a visible link never bounces. The server enforces the data. */
export function canOpen(user: AccessUser, path: string): boolean {
  if (!user) return false;
  if (![...HR_PAGES, LEAVING_PAGE, ACCESS_PAGE].some(p => under(path, p)) && (user.grantedPages || []).some(p => under(path, p))) return true; // a page grant cannot open HR records or the access register: the server refuses them
  if (HR_PAGES.some(p => under(path, p))) return ['admin', 'super_admin'].includes(user.role) || (user.department === 'hr' && user.role !== 'viewer');
  if (user.role === 'team' || user.role === 'viewer') {
    if (under(path, ACCESS_PAGE)) return false;
    if (under(path, '/team/workload')) return !!user.isHead && user.role === 'team'; // a comparison needs other people's tasks, which the server sends only to heads and staff
    if (TEAM_PAGES.some(p => under(path, p)) || /^\/clients\/[^/]+$/.test(path)) return true; // one client's page: the server answers only for clients they work with
    if (user.role === 'viewer') return false;
    if (SELF_PAGES.some(p => under(path, p))) return true;
    return (DEPARTMENT_PAGES[user.department ?? ''] ?? []).some(p => under(path, p));
  }
  if (user.role === 'ops') return !OPS_BLOCKED.some(p => under(path, p)) || (user.department === 'finance' && under(path, '/finance'));
  return true;
}

const isStaff = (user: AccessUser) => !!user && user.role !== 'team' && user.role !== 'viewer';
export const navFor = (user: AccessUser) => NAV_GROUPS
  .map(g => ({ ...g, items: g.items.filter(i => canOpen(user, i.href) && (!i.staffOnly || isStaff(user))) }))
  .filter(g => g.items.length);

/** The navigation entry for a path: the longest match wins, so /team/workload is Workload and not Team. */
export const navItemFor = (path: string): NavItem | undefined =>
  NAV_GROUPS.flatMap(g => g.items).filter(i => under(path.replace(/^\/people\/leave-requests/, '/people/leave'), i.href)).sort((a, b) => b.href.length - a.href.length)[0];
export const homeFor = (user: AccessUser) => (isStaff(user) ? '/dashboard' : '/my-workspace');

// Pages that exist but are not in the menu still get their own name in the top bar.
const OTHER_TITLES: [string, string][] = [
  ['/campaigns', 'Campaigns'], ['/analytics', 'Analytics'], [LEAVING_PAGE, 'Leaving'],
];
export const titleFor = (path: string): string => navItemFor(path)?.label ?? OTHER_TITLES.find(([base]) => under(path, base))?.[1] ?? 'Invictus OS';
