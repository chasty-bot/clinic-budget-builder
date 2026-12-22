import { Info } from "lucide-react";
import type { Computed } from "@/engine/operatingCalculator";
import { OPERATING_REASON_LABELS, type StaffingPlanComparison } from "@/engine/staffingComparison";
import { useWorkspace } from "@/hooks/use-project-workspace";
import { formatNumber, formatTWD } from "@/lib/format";

const UNAVAILABLE = "不可計算";

type Finance = StaffingPlanComparison["finance"];
type OkFinance = Extract<Finance, { status: "ok" }>;

function computedText(c: Computed, format: (v: number) => string): string {
  return c.status === "ok"
    ? format(c.value)
    : `${UNAVAILABLE}（${OPERATING_REASON_LABELS[c.reason]}）`;
}

/** Read-only: every value comes from workspace.staffingComparison; nothing is computed here. */
export function StaffingComparisonTable() {
  const { staffingComparison } = useWorkspace();
  const { plans, mode } = staffingComparison;
  if (plans.length === 0) return null;
  const custom = mode === "custom_staffing";

  const financeRow = (label: string, testId: string, value: (f: OkFinance) => string) => (
    <tr className="border-t" data-testid={testId}>
      <th scope="row" className="p-3 text-left font-normal text-muted-foreground">
        {label}
      </th>
      {plans.map((p) => (
        <td key={p.planId} className="p-3 tabular-nums">
          {p.finance.status === "ok" ? (
            value(p.finance)
          ) : (
            <span className="text-muted-foreground">{UNAVAILABLE}</span>
          )}
        </td>
      ))}
    </tr>
  );
  const groupRow = (label: string) => (
    <tr className="border-t bg-muted/50">
      <th scope="colgroup" colSpan={plans.length + 1} className="p-3 text-left font-semibold">
        {label}
      </th>
    </tr>
  );

  return (
    <section className="mt-6 space-y-3" data-testid="staffing-comparison" data-mode={mode}>
      <div>
        <h3 className="font-semibold">方案比較</h3>
        <p className="text-sm text-muted-foreground">
          {custom
            ? "各方案以相同的營收、看診人次與變動成本計算，只有固定成本不同。此表僅供檢視，不會修改任何資料。"
            : "目前為「沿用既有固定成本」，各方案只比較職務與人數，不產生財務數字。"}
        </p>
      </div>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full min-w-[36rem] text-sm">
          <thead>
            <tr>
              <th scope="col" className="p-3 text-left font-normal text-muted-foreground">
                項目
              </th>
              {plans.map((p) => (
                <th
                  key={p.planId}
                  scope="col"
                  className="p-3 text-left font-semibold"
                  data-testid="comparison-plan"
                >
                  {p.name.trim() || "（未命名方案）"}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {groupRow("人力配置")}
            <tr className="border-t align-top" data-testid="comparison-roles">
              <th scope="row" className="p-3 text-left font-normal text-muted-foreground">
                職務與人數
              </th>
              {plans.map((p) => (
                <td key={p.planId} className="p-3">
                  {p.roles.length === 0 ? (
                    <span className="text-muted-foreground">尚未新增職務</span>
                  ) : (
                    <ul className="space-y-1">
                      {p.roles.map((r) => (
                        <li key={r.roleId}>
                          {r.name.trim() || "（未命名職務）"}：
                          <span className="tabular-nums">
                            {r.headcount === null ? "未填寫" : `${formatNumber(r.headcount)} 人`}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </td>
              ))}
            </tr>
            <tr className="border-t" data-testid="comparison-role-count">
              <th scope="row" className="p-3 text-left font-normal text-muted-foreground">
                職務數
              </th>
              {plans.map((p) => (
                <td key={p.planId} className="p-3 tabular-nums">
                  {formatNumber(p.roleCount)}
                </td>
              ))}
            </tr>
            <tr className="border-t" data-testid="comparison-headcount">
              <th scope="row" className="p-3 text-left font-normal text-muted-foreground">
                合計人數
              </th>
              {plans.map((p) => (
                <td key={p.planId} className="p-3 tabular-nums">
                  {p.totalHeadcount === null ? (
                    <span className="text-muted-foreground">人數尚未填寫完整</span>
                  ) : (
                    `${formatNumber(p.totalHeadcount)} 人`
                  )}
                </td>
              ))}
            </tr>
            {custom && (
              <>
                <tr className="border-t align-top" data-testid="comparison-wage">
                  <th scope="row" className="p-3 text-left font-normal text-muted-foreground">
                    方案每月薪酬總額
                  </th>
                  {plans.map((p) => (
                    <td key={p.planId} className="p-3 tabular-nums">
                      {p.totalMonthlyWage === null ? (
                        <span className="text-muted-foreground">尚無法計算</span>
                      ) : (
                        formatTWD(p.totalMonthlyWage)
                      )}
                      {p.hasZeroWageWarning && <p className="text-xs text-warning">含零薪酬職務</p>}
                    </td>
                  ))}
                </tr>
                {groupRow("固定成本與營運結果")}
                <tr className="border-t align-top" data-testid="comparison-finance-status">
                  <th scope="row" className="p-3 text-left font-normal text-muted-foreground">
                    計算狀態
                  </th>
                  {plans.map((p) => (
                    <td key={p.planId} className="p-3" data-status={p.finance.status}>
                      {p.finance.status === "unavailable" ? (
                        <div>
                          <p className="font-medium">{UNAVAILABLE}</p>
                          <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">
                            {p.finance.reasons.map((r) => (
                              <li key={r}>{r}</li>
                            ))}
                          </ul>
                        </div>
                      ) : (
                        "可計算"
                      )}
                    </td>
                  ))}
                </tr>
                {financeRow("原固定成本", "comparison-original-fixed", (f) =>
                  formatTWD(f.originalFixedCost),
                )}
                {financeRow("扣除替代固定成本", "comparison-replaced-fixed", (f) =>
                  formatTWD(f.replacedFixedCost),
                )}
                {financeRow("加入方案薪酬", "comparison-added-wage", (f) => formatTWD(f.addedWage))}
                {financeRow("調整後固定成本", "comparison-adjusted-fixed", (f) =>
                  formatTWD(f.adjustedFixedCost),
                )}
                {financeRow("每月營運損益", "comparison-balance", (f) =>
                  formatTWD(f.operatingBalance),
                )}
                {financeRow("損益兩平營收", "comparison-break-even-revenue", (f) =>
                  computedText(f.breakEvenRevenue, formatTWD),
                )}
                {financeRow("損益兩平看診人次", "comparison-break-even-visits", (f) =>
                  computedText(f.breakEvenVisitCount, (v) => `${formatNumber(v)} 人次`),
                )}
              </>
            )}
          </tbody>
        </table>
      </div>
      {custom && (
        <p
          className="flex items-start gap-1.5 text-sm text-muted-foreground"
          data-testid="comparison-assumption-note"
        >
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
          所有方案使用相同的營收、看診人次與變動成本假設，未反映人力變動可能造成的營收變化；增加人力不會自動增加營收。
        </p>
      )}
    </section>
  );
}
