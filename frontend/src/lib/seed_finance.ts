export interface OpexExpense {
  id: string;
  category: string;
  amountINR: number;
  percentageOfRev: number;
  vsLastMonthStr: string;
  isReimbursable?: boolean;
}

export interface SaaSMetrics {
  currentMRR: number;
  targetMRR: number;
  clientsByPlan: {
    plan: string;
    price: number;
    count: number;
  }[];
  monthlyHistory: { month: string; mrr: number }[];
}

export interface ProjectionMonth {
  month: string;
  revenue: number;
  payroll: number;
  opex: number;
  pnl: number;
  cumulativePnl: number;
  isHistorical: boolean;
}



// Base case projections (Jan - Dec)
