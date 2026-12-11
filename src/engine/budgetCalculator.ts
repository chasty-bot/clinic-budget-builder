import type {
  BudgetItem,
  BudgetSummaryResult,
  CalculatedBudgetItem,
  ClinicSettings,
  ContingencyBase,
  ExpenseCategory,
  ExpenseCategorySummary,
  FundingGapStatus,
  FundingSource,
  ModuleCategorySummary,
  QuoteStatusBreakdown,
  ValidationIssue,
} from '../types/budget';

/**
 * Exact fixed-point decimal arithmetic using BigInt scaled by 10^4 (0.0001 precision)
 * for intermediate calculations, and rounded half-up to 2 decimal places (cents) for TWD totals.
 * Eliminates IEEE 754 floating-point drift (e.g., 0.1 + 0.2 !== 0.3).
 */
const SCALE = 10000n;
const CENTS_SCALE = 100n;

function toScaled(value: number): bigint {
  if (!Number.isFinite(value) || Math.abs(value) >= 1e15) return 0n;
  // Convert via fixed string to avoid binary float representation artifacts
  const fixed = value.toFixed(4);
  const negative = fixed.startsWith('-');
  const clean = negative ? fixed.slice(1) : fixed;
  const [intPart, decPart = ''] = clean.split('.');
  const paddedDec = (decPart + '0000').slice(0, 4);
  const magnitude = BigInt(intPart ?? '0') * SCALE + BigInt(paddedDec);
  return negative ? -magnitude : magnitude;
}

function fromCents(cents: bigint): number {
  const negative = cents < 0n;
  const abs = negative ? -cents : cents;
  const intPart = abs / CENTS_SCALE;
  const decPart = abs % CENTS_SCALE;
  const formatted = `${negative ? '-' : ''}${intPart.toString()}.${decPart
    .toString()
    .padStart(2, '0')}`;
  return Number(formatted);
}

/** Round scaled(10^4) value half-up to cents(10^2) */
function roundScaledToCents(scaled: bigint): bigint {
  const negative = scaled < 0n;
  const abs = negative ? -scaled : scaled;
  const quotient = abs / 100n;
  const remainder = abs % 100n;
  const rounded = remainder >= 50n ? quotient + 1n : quotient;
  return negative ? -rounded : rounded;
}

/** Multiply two numbers at 10^4 scale and round half-up to 2 decimal places */
export function multiplyDecimal(a: number, b: number): number {
  const sa = toScaled(a);
  const sb = toScaled(b);
  // product has scale 10^8; divide by 10^6 with half-up rounding to get cents (10^2)
  const product = sa * sb;
  const negative = product < 0n;
  const abs = negative ? -product : product;
  const divisor = 1_000_000n;
  const quotient = abs / divisor;
  const remainder = abs % divisor;
  const rounded = remainder >= 500_000n ? quotient + 1n : quotient;
  return fromCents(negative ? -rounded : rounded);
}

/** Multiply an amount by a percentage (e.g., 12.555 means 12.555%) at high precision */
export function multiplyByPercent(amount: number, percent: number): number {
  const sa = toScaled(amount);
  const sp = toScaled(percent);
  // sa * sp has scale 10^8; divide by 100 for %, then 10^6 for cents => divisor 10^8
  const product = sa * sp;
  const negative = product < 0n;
  const abs = negative ? -product : product;
  const divisor = 100_000_000n;
  const quotient = abs / divisor;
  const remainder = abs % divisor;
  const rounded = remainder >= 50_000_000n ? quotient + 1n : quotient;
  return fromCents(negative ? -rounded : rounded);
}

export function sumDecimals(values: number[]): number {
  let totalCents = 0n;
  for (const v of values) {
    totalCents += roundScaledToCents(toScaled(v));
  }
  return fromCents(totalCents);
}

export function subtractDecimals(a: number, b: number): number {
  const ca = roundScaledToCents(toScaled(a));
  const cb = roundScaledToCents(toScaled(b));
  return fromCents(ca - cb);
}

function sanitizeNonNegative(
  raw: number | null | undefined,
  field: string,
  issues: ValidationIssue[],
  itemId?: string,
  maxReasonable?: number,
): number {
  if (raw === null || raw === undefined) {
    return 0;
  }
  if (!Number.isFinite(raw) || Math.abs(raw) >= 1e15) {
    issues.push({
      field,
      itemId,
      severity: 'error',
      message: `${field} 包含無效或超出上限的數值，已安全重置為 0。`,
    });
    return 0;
  }
  if (raw < 0) {
    issues.push({
      field,
      itemId,
      severity: 'error',
      message: `${field} 不可為負數（輸入值：${raw}），已歸零處理。`,
    });
    return 0;
  }
  if (maxReasonable !== undefined && raw > maxReasonable) {
    issues.push({
      field,
      itemId,
      severity: 'warning',
      message: `${field} 數值（${raw}）高於常見合理範圍（${maxReasonable}），請再次確認。`,
    });
  }
  return raw;
}

export function calculateItemSubtotal(
  quantity: number | null | undefined,
  unitPrice: number | null | undefined,
  itemId?: string,
  issues: ValidationIssue[] = [],
): { sanitizedQuantity: number; sanitizedUnitPrice: number; subtotal: number } {
  const sanitizedQuantity = sanitizeNonNegative(
    quantity,
    'quantity',
    issues,
    itemId,
    100000,
  );
  const sanitizedUnitPrice = sanitizeNonNegative(
    unitPrice,
    'unitPrice',
    issues,
    itemId,
  );
  const subtotal = multiplyDecimal(sanitizedQuantity, sanitizedUnitPrice);
  return { sanitizedQuantity, sanitizedUnitPrice, subtotal };
}

export function calculateProjectBudget(params: {
  settings: ClinicSettings;
  categories: ExpenseCategory[];
  items: BudgetItem[];
  fundingSources: FundingSource[];
}): BudgetSummaryResult {
  const { settings, categories, items, fundingSources } = params;
  const validationIssues: ValidationIssue[] = [];

  // 1. Calculate each item subtotal with defensive sanitization
  const calculatedItems: CalculatedBudgetItem[] = items.map((item) => {
    const { sanitizedQuantity, sanitizedUnitPrice, subtotal } =
      calculateItemSubtotal(
        item.quantity,
        item.unitPrice,
        item.id,
        validationIssues,
      );

    // Completion is judged on the raw input, not the sanitized value: quantity finite > 0,
    // unitPrice finite >= 0 (a 0-price gift is complete; null/NaN/Infinity/negative are not).
    const isFilled =
      typeof item.quantity === 'number' &&
      Number.isFinite(item.quantity) &&
      item.quantity > 0 &&
      typeof item.unitPrice === 'number' &&
      Number.isFinite(item.unitPrice) &&
      item.unitPrice >= 0;
    const isFormalQuote =
      item.quoteStatus === 'quoted' || item.quoteStatus === 'confirmed';

    return {
      ...item,
      sanitizedQuantity,
      sanitizedUnitPrice,
      subtotal,
      isFilled,
      isFormalQuote,
    };
  });

  // 2. Partition by funding_nature (strictly mutually exclusive -> zero double-counting)
  const oneTimeValues: number[] = [];
  const depositValues: number[] = [];
  const prepaidValues: number[] = [];
  const initialInventoryValues: number[] = [];
  const otherPreOpeningValues: number[] = [];

  for (const item of calculatedItems) {
    switch (item.fundingNature) {
      case 'one_time':
        oneTimeValues.push(item.subtotal);
        break;
      case 'deposit':
        depositValues.push(item.subtotal);
        break;
      case 'prepaid':
        prepaidValues.push(item.subtotal);
        break;
      case 'initial_inventory':
        initialInventoryValues.push(item.subtotal);
        break;
      case 'other_pre_opening':
        otherPreOpeningValues.push(item.subtotal);
        break;
    }
  }

  // 指標 A：一次性開辦支出（不含押金、預付、備貨、週轉金）
  const oneTimeStartupCost = sumDecimals(oneTimeValues);
  const depositTotal = sumDecimals(depositValues);
  const prepaidTotal = sumDecimals(prepaidValues);
  const initialInventoryTotal = sumDecimals(initialInventoryValues);
  const otherPreOpeningTotal = sumDecimals(otherPreOpeningValues);
  const otherUnclassifiedFunds = sanitizeNonNegative(
    settings.otherUnclassifiedFunds,
    'otherUnclassifiedFunds',
    validationIssues,
  );

  // S：開業前資金小計（不含預備金）
  const preOpeningSubtotal = sumDecimals([
    oneTimeStartupCost,
    depositTotal,
    prepaidTotal,
    initialInventoryTotal,
    otherPreOpeningTotal,
    otherUnclassifiedFunds,
  ]);

  // 3. Working capital (independent from Indicator A & B)
  const monthlyWorkingCapital = sanitizeNonNegative(
    settings.monthlyWorkingCapital,
    'monthlyWorkingCapital',
    validationIssues,
  );
  const reserveMonths = sanitizeNonNegative(
    settings.reserveMonths,
    'reserveMonths',
    validationIssues,
    undefined,
    60,
  );
  const workingCapitalTotal = multiplyDecimal(
    monthlyWorkingCapital,
    reserveMonths,
  );

  // 4. Contingency (Phase 1 default base = Indicator A: one_time startup cost)
  const contingencyBase: ContingencyBase =
    settings.contingencyBase ?? 'indicator_a_one_time';
  const contingencyBaseAmount =
    contingencyBase === 'indicator_a_one_time'
      ? oneTimeStartupCost
      : preOpeningSubtotal;

  const contingencyValue = sanitizeNonNegative(
    settings.contingencyValue,
    'contingencyValue',
    validationIssues,
    undefined,
    settings.contingencyType === 'percent' ? 100 : undefined,
  );

  const contingencyAmount =
    settings.contingencyType === 'fixed'
      ? sumDecimals([contingencyValue])
      : multiplyByPercent(contingencyBaseAmount, contingencyValue);

  // 指標 B：開業前資金需求 = S + 預備金
  const preOpeningCapitalRequired = sumDecimals([preOpeningSubtotal, contingencyAmount]);

  // 指標 C：建議準備總資金 = 指標 B + 週轉金（預備金已含於 B，不重複計入）
  const recommendedTotalFunding = sumDecimals([
    preOpeningCapitalRequired,
    workingCapitalTotal,
  ]);

  // 5. Funding sources (completely separated; NEVER reduces A, B, or C)
  const equityOwnerValues: number[] = [];
  const bankLoanValues: number[] = [];
  const otherInvestmentValues: number[] = [];

  for (const fs of fundingSources) {
    const amt = sanitizeNonNegative(
      fs.committedAmount,
      'committedAmount',
      validationIssues,
      fs.id,
    );
    if (fs.fundingType === 'equity_owner') equityOwnerValues.push(amt);
    else if (fs.fundingType === 'bank_loan') bankLoanValues.push(amt);
    else otherInvestmentValues.push(amt);
  }

  const equityOwnerTotal = sumDecimals(equityOwnerValues);
  const bankLoanTotal = sumDecimals(bankLoanValues);
  const otherInvestmentTotal = sumDecimals(otherInvestmentValues);
  const totalPlannedFunding = sumDecimals([
    equityOwnerTotal,
    bankLoanTotal,
    otherInvestmentTotal,
  ]);

  const fundingGap = subtractDecimals(
    recommendedTotalFunding,
    totalPlannedFunding,
  );
  let fundingGapStatus: FundingGapStatus = 'balanced';
  let fundingSurplus = 0;
  if (fundingGap > 0) {
    fundingGapStatus = 'shortfall';
  } else if (fundingGap < 0) {
    fundingGapStatus = 'surplus';
    fundingSurplus = Math.abs(fundingGap);
  }

  // 6. Module summaries
  const moduleMap = new Map<string, CalculatedBudgetItem[]>();
  for (const item of calculatedItems) {
    const list = moduleMap.get(item.moduleGroup) ?? [];
    list.push(item);
    moduleMap.set(item.moduleGroup, list);
  }

  const byModule: ModuleCategorySummary[] = Array.from(moduleMap.entries()).map(
    ([moduleGroup, list]) => {
      const subtotal = sumDecimals(list.map((i) => i.subtotal));
      const percentageOfPreOpening =
        preOpeningSubtotal > 0
          ? multiplyDecimal(subtotal / preOpeningSubtotal, 100)
          : 0;
      return {
        moduleGroup,
        itemCount: list.length,
        filledCount: list.filter((i) => i.isFilled).length,
        subtotal,
        percentageOfPreOpening,
      };
    },
  );

  // 7. Category summaries
  const categoryNameMap = new Map<string, ExpenseCategory>();
  for (const cat of categories) {
    categoryNameMap.set(cat.id, cat);
  }

  const catTotals = new Map<string, CalculatedBudgetItem[]>();
  for (const item of calculatedItems) {
    const list = catTotals.get(item.expenseCategoryId) ?? [];
    list.push(item);
    catTotals.set(item.expenseCategoryId, list);
  }

  const byCategory: ExpenseCategorySummary[] = Array.from(
    catTotals.entries(),
  ).map(([expenseCategoryId, list]) => {
    const cat = categoryNameMap.get(expenseCategoryId);
    return {
      expenseCategoryId,
      categoryName: cat?.name ?? '未分類項目',
      moduleGroup: cat?.moduleGroup ?? list[0]!.moduleGroup,
      itemCount: list.length,
      subtotal: sumDecimals(list.map((i) => i.subtotal)),
    };
  });

  // 8. Quote status breakdown (separate from completion rate)
  const estimatedAmount = sumDecimals(
    calculatedItems
      .filter((i) => i.quoteStatus === 'estimated')
      .map((i) => i.subtotal),
  );
  const inquiringAmount = sumDecimals(
    calculatedItems
      .filter((i) => i.quoteStatus === 'inquiring')
      .map((i) => i.subtotal),
  );
  const quotedAmount = sumDecimals(
    calculatedItems
      .filter((i) => i.quoteStatus === 'quoted')
      .map((i) => i.subtotal),
  );
  const confirmedAmount = sumDecimals(
    calculatedItems
      .filter((i) => i.quoteStatus === 'confirmed')
      .map((i) => i.subtotal),
  );
  const formalQuoteAmount = sumDecimals([quotedAmount, confirmedAmount]);
  const estimateOnlyAmount = sumDecimals([estimatedAmount, inquiringAmount]);
  const totalItemsAmount = sumDecimals([formalQuoteAmount, estimateOnlyAmount]);
  const formalQuoteRatioPercent =
    totalItemsAmount > 0
      ? multiplyDecimal(formalQuoteAmount / totalItemsAmount, 100)
      : 0;

  const quoteBreakdown: QuoteStatusBreakdown = {
    estimatedAmount,
    inquiringAmount,
    quotedAmount,
    confirmedAmount,
    formalQuoteAmount,
    estimateOnlyAmount,
    formalQuoteRatioPercent,
  };

  // 9. Budget completion (filled items vs total items, independent of quote status)
  const totalItemCount = calculatedItems.length;
  const filledItemCount = calculatedItems.filter((i) => i.isFilled).length;
  const unfilledItemIds = calculatedItems
    .filter((i) => !i.isFilled)
    .map((i) => i.id);
  const unconfirmedItemIds = calculatedItems
    .filter((i) => !i.isFormalQuote)
    .map((i) => i.id);
  const completionRatePercent =
    totalItemCount > 0
      ? multiplyDecimal(filledItemCount / totalItemCount, 100)
      : 0;

  return {
    items: calculatedItems,
    oneTimeStartupCost,
    depositTotal,
    prepaidTotal,
    initialInventoryTotal,
    otherPreOpeningTotal,
    otherUnclassifiedFunds,
    preOpeningCapitalRequired,
    monthlyWorkingCapital,
    reserveMonths,
    workingCapitalTotal,
    contingencyBase,
    contingencyBaseAmount,
    contingencyType: settings.contingencyType,
    contingencyValue,
    contingencyAmount,
    recommendedTotalFunding,
    fundingSources: {
      equityOwnerTotal,
      bankLoanTotal,
      otherInvestmentTotal,
      totalPlannedFunding,
    },
    fundingGap,
    fundingSurplus,
    fundingGapStatus,
    byModule,
    byCategory,
    quoteBreakdown,
    totalItemCount,
    filledItemCount,
    unfilledItemIds,
    unconfirmedItemIds,
    completionRatePercent,
    validationIssues,
  };
}
