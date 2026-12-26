// Client engagement status (user-confirmed client master). Single definition shared by routes and the importer.
export const ENGAGEMENT_STATUSES = ['Active Retainer', 'Active Project', 'On Hold', 'Completed / Historical'] as const;
export type EngagementStatus = (typeof ENGAGEMENT_STATUSES)[number];

// Legacy contract_status mirror kept in step with the engagement (older code paths still read it).
export const CONTRACT_MIRROR: Record<EngagementStatus, 'active' | 'paused' | 'churned'> = {
  'Active Retainer': 'active', 'Active Project': 'active', 'On Hold': 'paused', 'Completed / Historical': 'churned',
};

// Default workload scope: confirmed active engagements, plus clients not in the master (NULL status) that are still contract-active.
// On Hold and Completed / Historical clients are excluded from default allocation and metrics (their records and history are kept).
// Fictional automated-test fixture clients (is_test_fixture) are never part of operational statistics.
export const activeEngagementSql = (alias = 'c') =>
  `(NOT COALESCE(${alias}.is_test_fixture, false) AND (${alias}.engagement_status IN ('Active Retainer', 'Active Project') OR (${alias}.engagement_status IS NULL AND ${alias}.contract_status = 'active')))`;
