/** V1.1 operating plan data model. Data only: no UI and no calculation live here. */

export type VariableCostMode = "total" | "perVisit";

export interface OperatingRevenue {
  /** Baseline monthly patient visits. */
  baselineVisitCount: number | null;
  monthlyNhiRevenue: number | null;
  monthlySelfPayRevenue: number | null;
}

export interface FixedCostItem {
  /** Stable within its project; regenerated when the project is duplicated. */
  id: string;
  name: string;
  monthlyAmount: number | null;
  notes?: string | null;
  sortOrder: number;
}

export interface OperatingVariableCosts {
  /** "total": monthlyVariableCost applies. "perVisit": variableCostPerVisit applies. */
  variableCostMode: VariableCostMode;
  /** Both values are always kept, so switching mode never loses the other input. */
  monthlyVariableCost: number | null;
  variableCostPerVisit: number | null;
}

export interface OperatingPlan {
  revenue: OperatingRevenue;
  fixedCosts: FixedCostItem[];
  variableCosts: OperatingVariableCosts;
}
