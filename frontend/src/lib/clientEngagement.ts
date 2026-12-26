import type { Client } from '@/lib/data';

// Client engagement status helpers (user-confirmed client master). The status is the authority; clients with no status are "unclassified"
// (not in the master) and are never given an inferred one.
export const ENGAGEMENT_ORDER = ['Active Retainer', 'Active Project', 'On Hold', 'Completed / Historical'] as const;
export type Engagement = (typeof ENGAGEMENT_ORDER)[number];

export const ENGAGEMENT_TONE: Record<Engagement | 'Unclassified', 'primary' | 'info' | 'warning' | 'neutral'> = {
  'Active Retainer': 'primary', 'Active Project': 'info', 'On Hold': 'warning', 'Completed / Historical': 'neutral', Unclassified: 'neutral',
};

export const engagementOf = (c: Pick<Client, 'engagementStatus'>): Engagement | 'Unclassified' => c.engagementStatus ?? 'Unclassified';

// Default workload scope: confirmed active engagements (retainers + projects). On Hold and Completed / Historical are excluded
// from default allocation and metrics; their records and history stay available. Unclassified clients follow their legacy contract status.
// Fictional automated-test fixtures are never operational (mirrors the server's activeEngagementSql).
export const isActiveWorkloadClient = (c: Pick<Client, 'engagementStatus' | 'contractStatus'> & { isTestFixture?: boolean }) =>
  c.isTestFixture ? false : c.engagementStatus ? c.engagementStatus === 'Active Retainer' || c.engagementStatus === 'Active Project' : c.contractStatus === 'active';

// Clients that may receive NEW current tasks (Completed / Historical may not).
export const canReceiveNewTasks = (c: Pick<Client, 'engagementStatus'>) => c.engagementStatus !== 'Completed / Historical';

// Client pickers for creating work. Fictional test-fixture clients appear only in an explicitly selected local test-fixture session
// (a demo persona from the "Test fixtures" set); real and production sessions never see them.
export const selectableClients = <T extends { isTestFixture?: boolean }>(clients: T[], user?: { demoGroup?: string } | null): T[] =>
  user?.demoGroup === 'fixture' ? clients : clients.filter(c => !c.isTestFixture);

// The one client scope behind every headline work figure (sidebar badge, Command Centre, alerts): confirmed active engagements.
// In an explicitly selected local test-fixture session the fictional clients ARE that persona's workload; real sessions never count them.
export const inWorkload = (c: Parameters<typeof isActiveWorkloadClient>[0], user?: { demoGroup?: string } | null) =>
  c.isTestFixture ? user?.demoGroup === 'fixture' && c.contractStatus === 'active' : isActiveWorkloadClient(c);
