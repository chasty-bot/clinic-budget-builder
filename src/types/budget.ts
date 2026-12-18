export type KnownModuleGroup = "M3_space" | "M4_equipment" | "M5_admin" | "M6_pre_opening";

/** Extensible string so future modules can be added without breaking schema */
export type ModuleGroup = KnownModuleGroup | (string & {});

export type FundingNature =
  "one_time" | "deposit" | "prepaid" | "initial_inventory" | "other_pre_opening";

export type QuoteStatus = "estimated" | "inquiring" | "quoted" | "confirmed";

export type FundingType = "equity_owner" | "bank_loan" | "other_investment";

export type ContingencyType = "percent" | "fixed";

export type ContingencyBase = "indicator_a_one_time" | "indicator_b_pre_opening";

export type ProjectStatus = "planning" | "in_progress" | "completed" | "archived";

export interface ClinicProject {
  id: string;
  ownerId: string;
  projectCode?: string | null;
  projectName: string;
  clinicName: string;
  specialtyName: string;
  cityDistrict?: string | null;
  status: ProjectStatus;
  consultantName?: string | null;
  notes?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ClinicSettings {
  id: string;
  clinicProjectId: string;
  spaceAreaPing: number | null;
  expectedOpeningDate?: string | null;
  examRoomsCount: number | null;
  staffCount: number | null;
  clinicScale?: string | null;
  monthlyWorkingCapital: number | null;
  reserveMonths: number | null;
  contingencyType: ContingencyType;
  contingencyPercentValue: number | null;
  contingencyFixedValue: number | null;
  /** Legacy shared value, retained only for reading pre-split settings. */
  contingencyValue: number | null;
  contingencyBase: ContingencyBase;
  otherUnclassifiedFunds: number | null;
  basicNotes?: string | null;
}

export interface ExpenseCategory {
  id: string;
  clinicProjectId?: string | null;
  moduleGroup: ModuleGroup;
  code: string;
  name: string;
  defaultFundingNature: FundingNature;
  sortOrder: number;
  isSystem: boolean;
}

export interface BudgetItem {
  id: string;
  clinicProjectId: string;
  expenseCategoryId: string;
  moduleGroup: ModuleGroup;
  itemName: string;
  fundingNature: FundingNature;
  quoteStatus: QuoteStatus;
  quantity: number | null;
  unit: string;
  unitPrice: number | null;
  brand?: string | null;
  model?: string | null;
  spec?: string | null;
  supplier?: string | null;
  notes?: string | null;
  sortOrder: number;
}

export interface FundingSource {
  id: string;
  clinicProjectId: string;
  sourceName: string;
  fundingType: FundingType;
  committedAmount: number | null;
  notes?: string | null;
}

export interface ValidationIssue {
  field: string;
  itemId?: string | undefined;
  severity: "warning" | "error";
  message: string;
}

export interface CalculatedBudgetItem extends BudgetItem {
  sanitizedQuantity: number;
  sanitizedUnitPrice: number;
  subtotal: number;
  isFilled: boolean;
  isFormalQuote: boolean;
}

export interface ModuleCategorySummary {
  moduleGroup: ModuleGroup;
  itemCount: number;
  filledCount: number;
  subtotal: number;
  percentageOfPreOpening: number;
}

export interface ExpenseCategorySummary {
  expenseCategoryId: string;
  categoryName: string;
  moduleGroup: ModuleGroup;
  itemCount: number;
  subtotal: number;
}

export interface QuoteStatusBreakdown {
  estimatedAmount: number;
  inquiringAmount: number;
  quotedAmount: number;
  confirmedAmount: number;
  formalQuoteAmount: number;
  estimateOnlyAmount: number;
  formalQuoteRatioPercent: number;
}

export interface FundingSourceSummary {
  equityOwnerTotal: number;
  bankLoanTotal: number;
  otherInvestmentTotal: number;
  totalPlannedFunding: number;
}

export type FundingGapStatus = "shortfall" | "balanced" | "surplus";

export interface BudgetSummaryResult {
  items: CalculatedBudgetItem[];
  // 指標 A：一次性開辦支出
  oneTimeStartupCost: number;
  // 分項資金性質統計（嚴格分離，不重複計算）
  depositTotal: number;
  prepaidTotal: number;
  initialInventoryTotal: number;
  otherPreOpeningTotal: number;
  otherUnclassifiedFunds: number;
  // 指標 B：開業前資金需求
  preOpeningCapitalRequired: number;
  // 週轉金與預備金（獨立計算，不混入指標 A）
  monthlyWorkingCapital: number;
  reserveMonths: number;
  workingCapitalTotal: number;
  contingencyBase: ContingencyBase;
  contingencyBaseAmount: number;
  contingencyType: ContingencyType;
  contingencyValue: number;
  contingencyAmount: number;
  // 指標 C：建議準備總資金
  recommendedTotalFunding: number;
  // 資金來源與資金缺口（不抵減開辦成本）
  fundingSources: FundingSourceSummary;
  fundingGap: number;
  fundingSurplus: number;
  fundingGapStatus: FundingGapStatus;
  // 分類與報價狀態分析
  byModule: ModuleCategorySummary[];
  byCategory: ExpenseCategorySummary[];
  quoteBreakdown: QuoteStatusBreakdown;
  // 完成度與提醒（與報價狀態分開）
  totalItemCount: number;
  filledItemCount: number;
  unfilledItemIds: string[];
  unconfirmedItemIds: string[];
  completionRatePercent: number;
  validationIssues: ValidationIssue[];
}

export const COMMON_SPECIALTY_TEMPLATES: readonly string[] = [
  "一般科／家醫科",
  "牙科",
  "皮膚科／醫美",
  "眼科",
  "耳鼻喉科",
  "小兒科",
  "骨科／復健科",
  "婦產科",
  "中醫科",
  "身心科",
];

export const FUNDING_NATURE_LABELS: Record<FundingNature, string> = {
  one_time: "一次性支出",
  deposit: "押金",
  prepaid: "預付費用",
  initial_inventory: "初期備貨",
  other_pre_opening: "其他開業前資金",
};

export const QUOTE_STATUS_LABELS: Record<QuoteStatus, string> = {
  estimated: "初步估算",
  inquiring: "已詢價",
  quoted: "已取得報價",
  confirmed: "已確認",
};
