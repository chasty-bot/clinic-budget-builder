import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  Copy,
  Eye,
  EyeOff,
  FolderPlus,
  MoreHorizontal,
  Pencil,
  Plus,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { NumberInput } from "@/components/NumberInput";
import { useWorkspace } from "@/hooks/use-project-workspace";
import {
  canAddItemToCategory,
  CATEGORY_IN_USE_MESSAGE,
  isCategoryInUse,
  removeCustomCategory,
  renameCustomCategory,
  setCategoryDisabled,
} from "@/lib/categoryRules";
import { formatPercent, formatTWD } from "@/lib/format";
import { isItemFieldComplete } from "@/lib/projectStore";
import { EXPENSE_MODULES } from "@/lib/systemCategories";
import { cn } from "@/lib/utils";
import {
  FUNDING_NATURE_LABELS,
  QUOTE_STATUS_LABELS,
  type BudgetItem,
  type ExpenseCategory,
  type FundingNature,
  type KnownModuleGroup,
  type QuoteStatus,
  type ValidationIssue,
} from "@/types/budget";

const FIELD_LABELS: Record<string, string> = { quantity: "數量", unitPrice: "單價" };
const QUOTE_TONE: Record<QuoteStatus, string> = {
  estimated: "bg-muted text-muted-foreground",
  inquiring: "bg-warning/15 text-foreground",
  quoted: "bg-primary/10 text-primary",
  confirmed: "bg-success/15 text-success",
};

function renumber(items: BudgetItem[], categoryId: string, ordered: BudgetItem[]): BudgetItem[] {
  const order = new Map(ordered.map((it, i) => [it.id, (i + 1) * 10]));
  return items.map((it) =>
    it.expenseCategoryId === categoryId && order.has(it.id)
      ? { ...it, sortOrder: order.get(it.id) ?? it.sortOrder }
      : it,
  );
}

function sortedInCategory(items: BudgetItem[], categoryId: string) {
  return items
    .filter((i) => i.expenseCategoryId === categoryId)
    .sort((a, b) => a.sortOrder - b.sortOrder);
}

export function ExpenseModulePanel({ moduleGroup }: { moduleGroup: KnownModuleGroup }) {
  const { bundle, categories, budget, update } = useWorkspace();
  const meta = EXPENSE_MODULES.find((m) => m.group === moduleGroup);
  const [newCatOpen, setNewCatOpen] = useState(false);
  const [detailItemId, setDetailItemId] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<ExpenseCategory | null>(null);
  const [catNotice, setCatNotice] = useState<{ id: string; message: string } | null>(null);

  const moduleCats = useMemo(
    () =>
      categories
        .filter((c) => c.moduleGroup === moduleGroup)
        .sort(
          (a, b) =>
            Number(a.isSystem === false) - Number(b.isSystem === false) ||
            a.sortOrder - b.sortOrder,
        ),
    [categories, moduleGroup],
  );
  const catIds = useMemo(() => new Set(categories.map((c) => c.id)), [categories]);
  // Disabled categories stay in `categories` (names and totals still resolve); this only decides
  // where they are listed and whether new items may be added.
  const disabledIds = useMemo(
    () => new Set(bundle.disabledCategoryIds),
    [bundle.disabledCategoryIds],
  );
  const usedCatIds = new Set(bundle.items.map((i) => i.expenseCategoryId));
  const listedCats = moduleCats.filter((c) => !disabledIds.has(c.id) || usedCatIds.has(c.id));
  const parkedCats = moduleCats.filter((c) => disabledIds.has(c.id) && !usedCatIds.has(c.id));
  const moduleItems = bundle.items.filter((i) => i.moduleGroup === moduleGroup);
  const completeCount = moduleItems.filter((i) => isItemFieldComplete(i, catIds)).length;
  const pendingPriceCount = moduleItems.filter((i) => i.unitPrice === null).length;
  const moduleSummary = budget.byModule.find((m) => m.moduleGroup === moduleGroup);
  const calcById = useMemo(() => new Map(budget.items.map((i) => [i.id, i])), [budget.items]);
  const issuesByItem = useMemo(() => {
    const m = new Map<string, ValidationIssue[]>();
    for (const iss of budget.validationIssues)
      if (iss.itemId) m.set(iss.itemId, [...(m.get(iss.itemId) ?? []), iss]);
    return m;
  }, [budget.validationIssues]);
  const moduleIssueCount = moduleItems.flatMap((i) => issuesByItem.get(i.id) ?? []).length;
  const quoteCounts = (Object.keys(QUOTE_STATUS_LABELS) as QuoteStatus[]).map(
    (q) => [q, moduleItems.filter((i) => i.quoteStatus === q).length] as const,
  );

  const patchItem = (id: string, patch: Partial<BudgetItem>) =>
    update((b) => ({
      ...b,
      items: b.items.map((it) => (it.id === id ? { ...it, ...patch } : it)),
    }));

  const addItem = (cat: ExpenseCategory) =>
    update((b) => {
      // Checked against the latest bundle, not the button that happened to be on screen.
      if (!canAddItemToCategory(b, cat.id)) return b;
      const existing = sortedInCategory(b.items, cat.id);
      const item: BudgetItem = {
        id: crypto.randomUUID(),
        clinicProjectId: b.project.id,
        expenseCategoryId: cat.id,
        moduleGroup,
        itemName: "",
        fundingNature: cat.defaultFundingNature,
        quoteStatus: "estimated",
        quantity: 1,
        unit: "式",
        unitPrice: null,
        brand: null,
        model: null,
        spec: null,
        supplier: null,
        notes: null,
        sortOrder: (existing.at(-1)?.sortOrder ?? 0) + 10,
      };
      return { ...b, items: [...b.items, item] };
    });

  const move = (item: BudgetItem, dir: -1 | 1) =>
    update((b) => {
      const list = sortedInCategory(b.items, item.expenseCategoryId);
      const i = list.findIndex((x) => x.id === item.id);
      const j = i + dir;
      const a = list[i];
      const c = list[j];
      if (!a || !c) return b;
      list[i] = c;
      list[j] = a;
      return { ...b, items: renumber(b.items, item.expenseCategoryId, list) };
    });

  const duplicate = (item: BudgetItem) =>
    update((b) => {
      if (!canAddItemToCategory(b, item.expenseCategoryId)) return b;
      const list = sortedInCategory(b.items, item.expenseCategoryId);
      const copy: BudgetItem = {
        ...item,
        id: crypto.randomUUID(),
        itemName: `${item.itemName}（複本）`,
      };
      const idx = list.findIndex((x) => x.id === item.id);
      list.splice(idx + 1, 0, copy);
      return { ...b, items: renumber([...b.items, copy], item.expenseCategoryId, list) };
    });

  const remove = (id: string) =>
    update((b) => ({ ...b, items: b.items.filter((x) => x.id !== id) }));

  const toggleCategory = (cat: ExpenseCategory, disabled: boolean) => {
    setCatNotice(null);
    update((b) => setCategoryDisabled(b, cat.id, disabled));
  };

  /** Deleting never removes items: a category that has any can only be disabled. */
  const requestDeleteCategory = (cat: ExpenseCategory) => {
    const inUse = { id: cat.id, message: CATEGORY_IN_USE_MESSAGE };
    if (isCategoryInUse(bundle, cat.id)) {
      setCatNotice(inUse);
      return;
    }
    if (!window.confirm(`刪除分類「${cat.name}」？`)) return;
    let refusedInUse = false;
    update((b) => {
      // Re-checked on the latest bundle: items may have been added since the screen was drawn.
      const next = removeCustomCategory(b, cat.id);
      refusedInUse = next === b && isCategoryInUse(b, cat.id);
      return next;
    });
    setCatNotice(refusedInUse ? inUse : null);
  };

  const detailItem = bundle.items.find((i) => i.id === detailItemId) ?? null;

  return (
    <div className="space-y-4">
      <Card className="p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lg font-semibold">
            {meta?.short}｜{meta?.label}
          </h2>
          <p className="text-sm text-muted-foreground">
            模組小計{" "}
            <span
              className="ml-1 text-xl font-semibold tabular-nums text-foreground"
              data-testid="module-subtotal"
            >
              {formatTWD(moduleSummary?.subtotal)}
            </span>
          </p>
        </div>
        <div className="mt-4 grid gap-3 md:grid-cols-3">
          <div className="rounded-lg bg-secondary p-3">
            <p className="text-xs text-muted-foreground">欄位填寫完整度</p>
            <p className="mt-1 font-semibold tabular-nums">
              {completeCount} / {moduleItems.length} 筆
            </p>
            {pendingPriceCount > 0 && (
              <p className="mt-0.5 text-xs text-warning">{pendingPriceCount} 筆待補單價</p>
            )}
          </div>
          <div className="rounded-lg bg-secondary p-3">
            <p className="text-xs text-muted-foreground">有金額項目</p>
            <p className="mt-1 font-semibold tabular-nums">
              {moduleSummary?.filledCount ?? 0} / {moduleSummary?.itemCount ?? 0} 筆
            </p>
          </div>
          <div className="rounded-lg bg-secondary p-3">
            <p className="text-xs text-muted-foreground">
              報價狀態（全專案正式報價比例{" "}
              {formatPercent(budget.quoteBreakdown.formalQuoteRatioPercent)}）
            </p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {quoteCounts.map(([q, n]) => (
                <Badge key={q} variant="secondary" className={QUOTE_TONE[q]}>
                  {QUOTE_STATUS_LABELS[q]} {n}
                </Badge>
              ))}
            </div>
          </div>
        </div>
        {moduleIssueCount > 0 && (
          <div
            className="mt-3 flex items-center gap-2 rounded-lg border border-warning/50 bg-warning/10 p-2.5 text-sm"
            role="alert"
          >
            <AlertTriangle className="h-4 w-4 shrink-0 text-warning" />
            本模組有 {moduleIssueCount} 項數值提醒，請檢查標示的欄位。
          </div>
        )}
      </Card>

      {listedCats.map((cat) => {
        const list = sortedInCategory(bundle.items, cat.id);
        const catSum = budget.byCategory.find((c) => c.expenseCategoryId === cat.id);
        const disabled = disabledIds.has(cat.id);
        return (
          // Categories that already hold items start collapsed; an empty one starts open so the
          // first item can be added right away. Only the initial state: the user toggles freely.
          <Collapsible key={cat.id} defaultOpen={list.length === 0}>
            <Card
              className="overflow-hidden"
              data-testid="category-card"
              data-category-id={cat.id}
              data-disabled={disabled}
            >
              <div className="grid grid-cols-1 items-center gap-x-2 gap-y-1 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_auto]">
                <CollapsibleTrigger className="group flex min-w-0 items-center gap-2 overflow-hidden text-left">
                  <ChevronDown className="h-4 w-4 shrink-0 transition-transform group-data-[state=closed]:-rotate-90" />
                  <span className="truncate font-medium">{cat.name}</span>
                  {!cat.isSystem && (
                    <Badge variant="outline" className="shrink-0">
                      自訂
                    </Badge>
                  )}
                  {disabled && (
                    <Badge variant="secondary" className="shrink-0">
                      已停用
                    </Badge>
                  )}
                  <span className="shrink-0 text-xs text-muted-foreground">{list.length} 筆</span>
                </CollapsibleTrigger>
                <div className="flex min-w-0 items-center justify-end">
                  <span
                    className="mr-1 text-sm font-medium tabular-nums"
                    data-testid="category-subtotal"
                  >
                    {formatTWD(catSum?.subtotal)}
                  </span>
                  {!cat.isSystem && (
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`重新命名分類 ${cat.name}`}
                      onClick={() => setRenaming(cat)}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`${disabled ? "重新啟用分類" : "停用分類"} ${cat.name}`}
                    onClick={() => toggleCategory(cat, !disabled)}
                  >
                    {disabled ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
                  </Button>
                  {!cat.isSystem && (
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`刪除分類 ${cat.name}`}
                      onClick={() => requestDeleteCategory(cat)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </div>
              </div>
              {catNotice?.id === cat.id && (
                <p className="border-t px-4 py-2 text-sm text-destructive" role="alert">
                  {catNotice.message}
                </p>
              )}
              <CollapsibleContent>
                <div className="space-y-2 border-t bg-background/50 p-3">
                  {list.map((item, idx) => (
                    <ItemRow
                      key={item.id}
                      item={item}
                      subtotal={calcById.get(item.id)?.subtotal ?? 0}
                      issues={issuesByItem.get(item.id) ?? []}
                      isFirst={idx === 0}
                      isLast={idx === list.length - 1}
                      showDetails={moduleGroup === "M4_equipment"}
                      onPatch={(p) => patchItem(item.id, p)}
                      onMove={(d) => move(item, d)}
                      canDuplicate={!disabled}
                      onDuplicate={() => duplicate(item)}
                      onDelete={() => remove(item.id)}
                      onDetails={() => setDetailItemId(item.id)}
                    />
                  ))}
                  {disabled ? (
                    <p className="px-1 text-sm text-muted-foreground">
                      此分類已停用：既有明細照常計入，無法新增或複製項目。
                    </p>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      className="w-full border-dashed"
                      onClick={() => addItem(cat)}
                    >
                      <Plus className="mr-1 h-4 w-4" />
                      新增項目
                    </Button>
                  )}
                </div>
              </CollapsibleContent>
            </Card>
          </Collapsible>
        );
      })}

      <Button variant="outline" onClick={() => setNewCatOpen(true)}>
        <FolderPlus className="mr-1 h-4 w-4" />
        新增自訂分類
      </Button>

      {parkedCats.length > 0 && (
        <Card className="p-4" data-testid="disabled-categories">
          <h3 className="text-sm font-semibold">已停用分類</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            只在此專案停用，沒有明細；重新啟用後即可再新增項目。
          </p>
          <ul className="mt-2 divide-y">
            {parkedCats.map((cat) => (
              <li
                key={cat.id}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 py-1.5"
                data-category-id={cat.id}
              >
                <span className="flex min-w-0 items-center gap-2 text-sm">
                  <span className="truncate">{cat.name}</span>
                  {!cat.isSystem && (
                    <Badge variant="outline" className="shrink-0">
                      自訂
                    </Badge>
                  )}
                </span>
                <span className="flex shrink-0 items-center">
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`重新啟用分類 ${cat.name}`}
                    onClick={() => toggleCategory(cat, false)}
                  >
                    <Eye className="mr-1 h-4 w-4" />
                    重新啟用
                  </Button>
                  {!cat.isSystem && (
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`刪除分類 ${cat.name}`}
                      onClick={() => requestDeleteCategory(cat)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </span>
                {catNotice?.id === cat.id && (
                  <p className="col-span-2 text-sm text-destructive" role="alert">
                    {catNotice.message}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <RenameCategoryDialog
        category={renaming}
        onClose={() => setRenaming(null)}
        onRename={(id, name) => {
          update((b) => renameCustomCategory(b, id, name));
          setRenaming(null);
        }}
      />

      <NewCategoryDialog
        open={newCatOpen}
        onOpenChange={setNewCatOpen}
        onCreate={(name, nature) => {
          update((b) => ({
            ...b,
            customCategories: [
              ...b.customCategories,
              {
                id: crypto.randomUUID(),
                clinicProjectId: b.project.id,
                moduleGroup,
                code: `CUSTOM_${Date.now()}`,
                name,
                defaultFundingNature: nature,
                sortOrder: 1000 + b.customCategories.length * 10,
                isSystem: false,
              },
            ],
          }));
          setNewCatOpen(false);
        }}
      />

      <Sheet open={!!detailItem} onOpenChange={(o) => !o && setDetailItemId(null)}>
        <SheetContent className="w-full sm:max-w-md">
          <SheetHeader>
            <SheetTitle>設備規格</SheetTitle>
            <SheetDescription>{detailItem?.itemName || "未命名項目"}</SheetDescription>
          </SheetHeader>
          {detailItem && (
            <div className="mt-4 space-y-4 px-4">
              {(["brand", "model", "supplier"] as const).map((k) => (
                <div key={k} className="space-y-1.5">
                  <Label htmlFor={`d-${k}`}>
                    {{ brand: "品牌", model: "型號", supplier: "供應商" }[k]}
                  </Label>
                  <Input
                    id={`d-${k}`}
                    value={detailItem[k] ?? ""}
                    onChange={(e) => patchItem(detailItem.id, { [k]: e.target.value || null })}
                  />
                </div>
              ))}
              <div className="space-y-1.5">
                <Label htmlFor="d-spec">規格</Label>
                <Textarea
                  id="d-spec"
                  rows={4}
                  value={detailItem.spec ?? ""}
                  onChange={(e) => patchItem(detailItem.id, { spec: e.target.value || null })}
                />
              </div>
            </div>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function ItemRow({
  item,
  subtotal,
  issues,
  isFirst,
  isLast,
  showDetails,
  canDuplicate,
  onPatch,
  onMove,
  onDuplicate,
  onDelete,
  onDetails,
}: {
  item: BudgetItem;
  subtotal: number;
  issues: ValidationIssue[];
  isFirst: boolean;
  isLast: boolean;
  showDetails: boolean;
  canDuplicate: boolean;
  onPatch: (p: Partial<BudgetItem>) => void;
  onMove: (d: -1 | 1) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onDetails: () => void;
}) {
  const bad = (f: string) => issues.some((i) => i.field === f && i.severity === "error");
  const specLine = [item.brand, item.model, item.supplier].filter(Boolean).join("・");
  return (
    <div className="rounded-lg border bg-card p-3" data-testid="budget-item">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 md:grid-cols-[minmax(0,1fr)_9.5rem_8.5rem_auto]">
        <Input
          aria-label="項目名稱"
          placeholder="項目名稱"
          value={item.itemName}
          onChange={(e) => onPatch({ itemName: e.target.value })}
          className={cn(!item.itemName.trim() && "border-warning")}
        />
        <Select
          value={item.fundingNature}
          onValueChange={(v) => onPatch({ fundingNature: v as FundingNature })}
        >
          <SelectTrigger
            aria-label="資金性質"
            className="col-span-2 row-start-2 md:col-span-1 md:row-start-auto"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Object.entries(FUNDING_NATURE_LABELS).map(([k, l]) => (
              <SelectItem key={k} value={k}>
                {l}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={item.quoteStatus}
          onValueChange={(v) => onPatch({ quoteStatus: v as QuoteStatus })}
        >
          <SelectTrigger aria-label="報價狀態" className="col-span-2 md:col-span-1">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Object.entries(QUOTE_STATUS_LABELS).map(([k, l]) => (
              <SelectItem key={k} value={k}>
                {l}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="col-start-2 row-start-1 flex items-center md:col-start-auto md:row-start-auto">
          <Button
            variant="ghost"
            size="icon"
            aria-label="上移"
            disabled={isFirst}
            onClick={() => onMove(-1)}
          >
            <ArrowUp className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label="下移"
            disabled={isLast}
            onClick={() => onMove(1)}
          >
            <ArrowDown className="h-4 w-4" />
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label="更多操作">
                <MoreHorizontal className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {showDetails && (
                <DropdownMenuItem onSelect={onDetails}>
                  <SlidersHorizontal className="mr-2 h-4 w-4" />
                  品牌／型號／規格
                </DropdownMenuItem>
              )}
              {canDuplicate && (
                <DropdownMenuItem onSelect={onDuplicate}>
                  <Copy className="mr-2 h-4 w-4" />
                  複製
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem className="text-destructive" onSelect={onDelete}>
                <Trash2 className="mr-2 h-4 w-4" />
                刪除
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-2 md:grid-cols-[6.5rem_5.5rem_10rem_minmax(0,1fr)] xl:grid-cols-[6.5rem_5.5rem_10rem_10rem_minmax(0,1fr)]">
        <NumberInput
          aria-label="數量"
          placeholder="數量"
          value={item.quantity}
          invalid={bad("quantity")}
          onValueChange={(v) => onPatch({ quantity: v })}
        />
        <Input
          aria-label="單位"
          placeholder="單位"
          value={item.unit}
          onChange={(e) => onPatch({ unit: e.target.value })}
          className={cn(!item.unit.trim() && "border-warning")}
        />
        <div className="space-y-1">
          <NumberInput
            aria-label="單價"
            placeholder="待補單價"
            suffix="NT$"
            value={item.unitPrice}
            invalid={bad("unitPrice")}
            onValueChange={(v) => onPatch({ unitPrice: v })}
          />
        </div>
        <div
          className="flex h-9 items-center justify-end rounded-md bg-secondary px-3 text-sm font-semibold tabular-nums"
          aria-label="小計"
          data-testid="item-subtotal"
        >
          {formatTWD(subtotal)}
        </div>
        <Input
          aria-label="備註"
          placeholder="備註"
          value={item.notes ?? ""}
          onChange={(e) => onPatch({ notes: e.target.value || null })}
          className="col-span-2 md:col-span-4 xl:col-span-1"
        />
      </div>
      {(item.unitPrice === null || specLine || issues.length > 0) && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
          {item.unitPrice === null && (
            <Badge variant="secondary" className="bg-warning/15 text-foreground">
              待補單價
            </Badge>
          )}
          {specLine && (
            <button
              type="button"
              onClick={onDetails}
              className="text-muted-foreground hover:text-primary"
            >
              {specLine}
            </button>
          )}
          {issues.map((iss, i) => (
            <span
              key={i}
              className={cn(
                "flex items-center gap-1",
                iss.severity === "error" ? "text-destructive" : "text-warning",
              )}
            >
              <AlertTriangle className="h-3.5 w-3.5" />
              {FIELD_LABELS[iss.field] ?? iss.field}：{iss.message}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function RenameCategoryDialog({
  category,
  onClose,
  onRename,
}: {
  category: ExpenseCategory | null;
  onClose: () => void;
  onRename: (id: string, name: string) => void;
}) {
  return (
    <Dialog open={!!category} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>重新命名分類</DialogTitle>
        </DialogHeader>
        {category && (
          <form
            key={category.id}
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              const name = String(new FormData(e.currentTarget).get("name") ?? "").trim();
              if (name) onRename(category.id, name);
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="rc-name">分類名稱</Label>
              <Input id="rc-name" name="name" defaultValue={category.name} required />
            </div>
            <DialogFooter>
              <Button type="submit">儲存名稱</Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function NewCategoryDialog({
  open,
  onOpenChange,
  onCreate,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onCreate: (name: string, n: FundingNature) => void;
}) {
  const [name, setName] = useState("");
  const [nature, setNature] = useState<FundingNature>("one_time");
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) {
          setName("");
          setNature("one_time");
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>新增自訂分類</DialogTitle>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) {
              onCreate(name.trim(), nature);
              setName("");
            }
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="nc-name">分類名稱</Label>
            <Input id="nc-name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>預設資金性質</Label>
            <Select value={nature} onValueChange={(v) => setNature(v as FundingNature)}>
              <SelectTrigger aria-label="預設資金性質">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(FUNDING_NATURE_LABELS).map(([k, l]) => (
                  <SelectItem key={k} value={k}>
                    {l}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button type="submit" disabled={!name.trim()}>
              新增分類
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
