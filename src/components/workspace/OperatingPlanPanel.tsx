import { useEffect, useState } from "react";
import { CheckCircle2, CircleDashed, Info, Plus, Trash2, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { NumberInput } from "@/components/NumberInput";
import { useWorkspace } from "@/hooks/use-project-workspace";
import { getOperatingPlanCompleteness, type OperatingPlanStatus } from "@/lib/operatingPlan";
import { cn } from "@/lib/utils";
import { nonNegative, nonNegativeInteger, requiredText } from "@/lib/validation";
import type {
  FixedCostItem,
  OperatingPlan,
  OperatingRevenue,
  OperatingVariableCosts,
  VariableCostMode,
} from "@/types/operatingPlan";

const STATUS: Record<
  OperatingPlanStatus,
  { label: string; note: string; className: string; icon: typeof Info }
> = {
  empty: {
    label: "尚未設定",
    note: "尚未填寫任何營運資料。",
    className: "border-border bg-secondary text-secondary-foreground",
    icon: CircleDashed,
  },
  incomplete: {
    label: "資料不完整",
    note: "已填寫部分營運資料，仍有欄位待補。",
    className: "border-warning/50 bg-warning/10 text-foreground",
    icon: TriangleAlert,
  },
  complete: {
    label: "資料完整",
    note: "必要欄位皆已填寫。",
    className: "border-success/40 bg-success/10 text-foreground",
    icon: CheckCircle2,
  },
};

function ErrorText({ msg }: { msg: string | null | undefined }) {
  return msg ? (
    <p className="text-xs text-destructive" role="alert">
      {msg}
    </p>
  ) : null;
}

function FixedCostRow({
  item,
  onPatch,
  onDelete,
}: {
  item: FixedCostItem;
  onPatch: (patch: Partial<FixedCostItem>) => void;
  onDelete: () => void;
}) {
  // Invalid input stays in the field with an error and never reaches the saved bundle.
  const [nameDraft, setNameDraft] = useState(item.name);
  const [amountErr, setAmountErr] = useState<string | null>(null);
  useEffect(() => setNameDraft(item.name), [item.name]);
  const nameErr = requiredText(nameDraft, "成本名稱");

  return (
    <li className="space-y-1.5 rounded-lg border p-3" data-testid="fixed-cost-row">
      <div className="grid gap-3 md:grid-cols-[minmax(0,1.2fr)_12rem_minmax(0,1fr)_auto]">
        <Input
          aria-label="成本名稱"
          placeholder="成本名稱（例：租金）"
          value={nameDraft}
          aria-invalid={!!nameErr || undefined}
          className={nameErr ? "border-destructive" : undefined}
          onChange={(e) => {
            setNameDraft(e.target.value);
            if (!requiredText(e.target.value, "成本名稱")) onPatch({ name: e.target.value });
          }}
        />
        <NumberInput
          aria-label="每月金額"
          placeholder="尚未填寫"
          suffix="NT$"
          value={item.monthlyAmount}
          invalid={!!amountErr}
          onBlur={() => setAmountErr(null)}
          onValueChange={(v) => {
            const err = nonNegative(v, "每月金額");
            setAmountErr(err);
            if (!err) onPatch({ monthlyAmount: v });
          }}
        />
        <Input
          aria-label="備註"
          placeholder="備註（選填）"
          value={item.notes ?? ""}
          onChange={(e) => onPatch({ notes: e.target.value || null })}
        />
        <Button variant="ghost" size="icon" aria-label={`刪除 ${item.name}`} onClick={onDelete}>
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>
      <ErrorText msg={nameErr} />
      <ErrorText msg={amountErr} />
    </li>
  );
}

export function OperatingPlanPanel() {
  const { bundle, update } = useWorkspace();
  const plan = bundle.operatingPlan;
  const { revenue, fixedCosts, variableCosts } = plan;
  const { status, missing } = getOperatingPlanCompleteness(plan);
  const st = STATUS[status];

  // Every change goes through the workspace update(): one bundle, one autosave path.
  const setPlan = (fn: (p: OperatingPlan) => OperatingPlan) =>
    update((b) => ({ ...b, operatingPlan: fn(b.operatingPlan) }));
  const setRevenue = (patch: Partial<OperatingRevenue>) =>
    setPlan((p) => ({ ...p, revenue: { ...p.revenue, ...patch } }));
  const setVariable = (patch: Partial<OperatingVariableCosts>) =>
    setPlan((p) => ({ ...p, variableCosts: { ...p.variableCosts, ...patch } }));
  const patchFixed = (id: string, patch: Partial<FixedCostItem>) =>
    setPlan((p) => ({
      ...p,
      fixedCosts: p.fixedCosts.map((f) => (f.id === id ? { ...f, ...patch } : f)),
    }));

  const [err, setErr] = useState<Record<string, string | null>>({});
  const setNum = (key: string, e: string | null, apply: () => void) => {
    setErr((x) => ({ ...x, [key]: e }));
    if (!e) apply();
  };
  const clearErr = (key: string) => setErr((x) => ({ ...x, [key]: null }));

  const [newName, setNewName] = useState("");
  const [newAmount, setNewAmount] = useState<number | null>(null);
  const [addKey, setAddKey] = useState(0);
  const [addErr, setAddErr] = useState<string | null>(null);
  const addFixed = () => {
    const e = requiredText(newName, "成本名稱") ?? nonNegative(newAmount, "每月金額");
    setAddErr(e);
    if (e) return;
    setPlan((p) => ({
      ...p,
      fixedCosts: [
        ...p.fixedCosts,
        {
          id: crypto.randomUUID(),
          name: newName.trim(),
          monthlyAmount: newAmount,
          notes: null,
          sortOrder: Math.max(-1, ...p.fixedCosts.map((f) => f.sortOrder)) + 1,
        },
      ],
    }));
    setNewName("");
    setNewAmount(null);
    setAddKey((k) => k + 1);
  };

  const mode = variableCosts.variableCostMode;
  const modeLabel = mode === "total" ? "方式 A：每月變動成本總額" : "方式 B：每人次平均變動成本";

  return (
    <div className="space-y-4">
      <div
        className={cn("flex items-start gap-3 rounded-lg border p-4", st.className)}
        data-testid="operating-status"
        data-status={status}
        role="status"
      >
        <st.icon className="mt-0.5 h-5 w-5 shrink-0" />
        <div className="min-w-0 space-y-1 text-sm">
          <p className="font-semibold">營運資料填寫狀態：{st.label}</p>
          <p className="text-muted-foreground">
            {st.note}
            {status === "incomplete" && missing.length > 0 && ` 待補：${missing.join("、")}。`}
          </p>
          <p className="text-xs text-muted-foreground">
            此狀態只反映欄位是否已填寫，不代表已完成財務分析；留白的欄位不會被當作 0 元。
          </p>
        </div>
      </div>

      <Card className="p-6">
        <h2 className="mb-1 font-semibold">營運收入</h2>
        <p className="mb-5 text-sm text-muted-foreground">以單月預估值填寫，變更會自動儲存。</p>
        <div className="grid gap-5 md:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="op-visits">每月預估看診人次</Label>
            <NumberInput
              id="op-visits"
              suffix="人次"
              placeholder="尚未填寫"
              value={revenue.baselineVisitCount}
              invalid={!!err["visits"]}
              onBlur={() => clearErr("visits")}
              onValueChange={(v) =>
                setNum("visits", nonNegativeInteger(v, "每月預估看診人次"), () =>
                  setRevenue({ baselineVisitCount: v }),
                )
              }
            />
            <ErrorText msg={err["visits"]} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="op-nhi">每月健保收入</Label>
            <NumberInput
              id="op-nhi"
              suffix="NT$"
              placeholder="尚未填寫"
              aria-describedby="op-nhi-hint"
              value={revenue.monthlyNhiRevenue}
              invalid={!!err["nhi"]}
              onBlur={() => clearErr("nhi")}
              onValueChange={(v) =>
                setNum("nhi", nonNegative(v, "每月健保收入"), () =>
                  setRevenue({ monthlyNhiRevenue: v }),
                )
              }
            />
            <p id="op-nhi-hint" className="text-xs text-muted-foreground">
              輸入預估實際可收取的健保收入。請自行考量點值浮動、核刪及折讓；系統不會自動套用任何折讓比例。
            </p>
            <ErrorText msg={err["nhi"]} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="op-self">每月自費收入</Label>
            <NumberInput
              id="op-self"
              suffix="NT$"
              placeholder="尚未填寫"
              value={revenue.monthlySelfPayRevenue}
              invalid={!!err["self"]}
              onBlur={() => clearErr("self")}
              onValueChange={(v) =>
                setNum("self", nonNegative(v, "每月自費收入"), () =>
                  setRevenue({ monthlySelfPayRevenue: v }),
                )
              }
            />
            <ErrorText msg={err["self"]} />
          </div>
        </div>
      </Card>

      <Card className="p-6">
        <h2 className="mb-1 font-semibold">固定營運成本</h2>
        <p className="mb-4 text-sm text-muted-foreground">
          每月固定發生的成本，例如租金、人事、水電。名稱必填，金額可先留白之後再補。
        </p>
        {fixedCosts.length === 0 ? (
          <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
            尚未新增固定成本項目
          </p>
        ) : (
          <ul className="space-y-3">
            {fixedCosts.map((f) => (
              <FixedCostRow
                key={f.id}
                item={f}
                onPatch={(patch) => patchFixed(f.id, patch)}
                onDelete={() =>
                  setPlan((p) => ({
                    ...p,
                    fixedCosts: p.fixedCosts.filter((x) => x.id !== f.id),
                  }))
                }
              />
            ))}
          </ul>
        )}
        <div className="mt-4 space-y-1.5 rounded-lg bg-secondary p-3">
          <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_12rem_auto]">
            <Input
              aria-label="新增成本名稱"
              placeholder="新成本名稱"
              className="bg-background"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && addFixed()}
            />
            <NumberInput
              key={addKey}
              aria-label="新增每月金額"
              placeholder="每月金額（可留白）"
              suffix="NT$"
              className="bg-background"
              value={newAmount}
              onValueChange={setNewAmount}
            />
            <Button onClick={addFixed}>
              <Plus className="mr-1 h-4 w-4" />
              新增固定成本
            </Button>
          </div>
          <ErrorText msg={addErr} />
        </div>
      </Card>

      <Card className="p-6">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:flex sm:items-center sm:justify-between">
          <div className="min-w-0">
            <h2 className="font-semibold">變動營運成本</h2>
            <p className="text-sm text-primary" data-testid="variable-active-mode">
              目前啟用：{modeLabel}
            </p>
          </div>
          <ToggleGroup
            type="single"
            variant="outline"
            aria-label="變動成本輸入方式"
            value={mode}
            onValueChange={(v) => v && setVariable({ variableCostMode: v as VariableCostMode })}
          >
            <ToggleGroupItem value="total">方式 A 總額</ToggleGroupItem>
            <ToggleGroupItem value="perVisit">方式 B 每人次</ToggleGroupItem>
          </ToggleGroup>
        </div>
        <div className="mt-4 grid gap-5 md:grid-cols-2">
          <div
            className={cn("space-y-1.5 rounded-lg border p-3", mode !== "total" && "opacity-60")}
          >
            <Label htmlFor="op-var-total">
              方式 A：每月變動成本總額{mode === "total" ? "（啟用中）" : "（未啟用，保留舊值）"}
            </Label>
            <NumberInput
              id="op-var-total"
              suffix="NT$"
              placeholder="尚未填寫"
              disabled={mode !== "total"}
              value={variableCosts.monthlyVariableCost}
              invalid={!!err["varTotal"]}
              onBlur={() => clearErr("varTotal")}
              onValueChange={(v) =>
                setNum("varTotal", nonNegative(v, "每月變動成本總額"), () =>
                  setVariable({ monthlyVariableCost: v }),
                )
              }
            />
            <ErrorText msg={err["varTotal"]} />
          </div>
          <div
            className={cn("space-y-1.5 rounded-lg border p-3", mode !== "perVisit" && "opacity-60")}
          >
            <Label htmlFor="op-var-visit">
              方式 B：每人次平均變動成本
              {mode === "perVisit" ? "（啟用中）" : "（未啟用，保留舊值）"}
            </Label>
            <NumberInput
              id="op-var-visit"
              suffix="NT$"
              placeholder="尚未填寫"
              disabled={mode !== "perVisit"}
              value={variableCosts.variableCostPerVisit}
              invalid={!!err["varVisit"]}
              onBlur={() => clearErr("varVisit")}
              onValueChange={(v) =>
                setNum("varVisit", nonNegative(v, "每人次平均變動成本"), () =>
                  setVariable({ variableCostPerVisit: v }),
                )
              }
            />
            <ErrorText msg={err["varVisit"]} />
          </div>
        </div>
        <p className="mt-3 flex items-start gap-1.5 text-sm text-muted-foreground">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
          如尚未掌握成本資料，可暫時留白，之後再補。留白代表「尚未填寫」，不會被視為 0
          元或沒有成本；兩種方式只有目前啟用的一種生效。
        </p>
      </Card>
    </div>
  );
}
