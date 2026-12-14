# Phase 1B 第一輪驗收缺失修正計畫

## 實測依據（本輪唯讀）
`bunx eslint . -f json` 實跑：exit 1，共 421 則 = 414 `prettier/prettier`（352 Replace、56 Insert、6 Delete）+ 6 `react-refresh/only-export-components` + 1 `react-hooks/exhaustive-deps`；0 則 fatal（無語法錯誤），無其他規則錯誤。Prettier 設定：printWidth 100、semi、雙引號、trailingComma all。Git 工作區乾淨。

## A. 問題清單

### A1. Prettier（414，均為純排版：換行、縮排、尾逗號）
| 檔案 | 數量 | 等級 |
|---|---|---|
| src/components/NumberInput.tsx | 2（L13,28） | Low |
| src/components/SpecialtyCombobox.tsx | 7 | Low |
| src/components/projects/ProjectFormDialog.tsx | 24 | Low |
| src/components/workspace/BasicInfoPanel.tsx | 22 | Low |
| src/components/workspace/ExpenseModulePanel.tsx | 75 | Low |
| src/components/workspace/OverviewPlaceholder.tsx | 2 | Low |
| src/components/workspace/WorkingCapitalPanel.tsx | 29 | Low |
| src/routes/projects.$projectId.tsx | 37 | Low |
| src/routes/projects.index.tsx | 43 | Low |
| src/lib/format.ts / systemCategories.ts / validation.ts | 各 1 | Low |
| src/test/phase1b-fixes.test.tsx / projectStore.test.ts / setup.ts | 4 / 7 / 1 | Low |
| **src/engine/budgetCalculator.ts** | 63 | High（人工審查） |
| **src/types/budget.ts** | 28 | High（人工審查） |
| **src/lib/projectStore.ts** | 14 | High（人工審查） |
| **src/lib/autosave.ts** | 1（L136） | High（人工審查） |
| **src/lib/projectDraftStore.ts** | 3 | High（人工審查） |
| **src/hooks/use-project-workspace.ts** | 9 | High（人工審查） |
| **src/test/budget-calculator-reconstructed.test.ts** | 26 | High（人工審查） |
| **src/test/data-protection.test.ts** | 14 | High（人工審查） |

完整行號以 `bunx eslint <檔案>` 逐檔重現（已核對，見技術細節）。Prettier 只重排空白、換行、括號與尾逗號，不改 AST；唯一可能改行為的情況（ASI 分號、註解位移、JSX 文字空白）在本專案已啟用 semi，且無 0 fatal。但 High 檔案屬核心邏輯或使用者授權檔，依規定「無法逐行證明」前列人工審查、獨立批次。

### A2. react-refresh/only-export-components（6，皆 shadcn/ui 產生檔）
| 檔案:行 | 匯出 | 等級 |
|---|---|---|
| ui/badge.tsx:32 | `badgeVariants` | Low |
| ui/button.tsx:49 | `buttonVariants` | Low |
| ui/form.tsx:163 | `useFormField` | Low |
| ui/navigation-menu.tsx:111 | `navigationMenuTriggerStyle` | Low |
| ui/sidebar.tsx:743 | `useSidebar` | Low |
| ui/toggle.tsx:42 | `toggleVariants` | Low |
原因：元件檔同時匯出非元件，僅影響開發時熱更新，不影響正式行為。最小方案：在 eslint.config 對 `src/components/ui/**` 關閉此規則（不拆檔）；替代方案為逐行 `// eslint-disable-next-line`。此為設定檔改動，需使用者擇一。

### A3. react-hooks/exhaustive-deps（1）
src/hooks/use-project-workspace.ts:161，`budget` 的 useMemo 依賴列為 `[bundle?.settings, bundle?.items, bundle?.fundingSources, categories]`，但 callback 讀 `bundle`。`bundle` 為不可變 state，每次 `update()` 產生新物件。改為 `[bundle, categories]` 結果正確；差異只在 bundle 的其他欄位（如 meta 名稱、版本）變動時也會重算一次預算——計算純函式、無副作用，成本可忽略。等級 Medium（唯一 calculateProjectBudget 呼叫點，需人工審查）。

## B. 修正方案
1. 批次 1（Low）：對 A1 Low 清單檔案執行 `prettier --write <列舉檔案>`（不使用整個目錄）。
2. 批次 2（Low 註解）：修正兩處不實註解，改為「真實跨分頁行為尚未以 Playwright 驗證（NOT IMPLEMENTED，留待獨立階段）」：
   - src/test/setup.ts:24
   - src/test/data-protection.test.ts:4（僅改註解，不動測試邏輯）
3. 批次 3（A2）：依使用者選擇的方式處理 6 個 warning。
4. 批次 4（Medium）：A3 依賴改為 `[bundle, categories]`。
5. 批次 5（High，獨立）：對 8 個 High 檔案格式化，每檔逐一檢視 `git diff -w`（忽略空白後應為空）證明零語意改動；`budgetCalculator.ts`、`budget.ts` 需使用者另行明確授權（AGENTS.md 規定）。

## C. 影響範圍
預計異動約 26 個 src 檔 + 可能 1 個 eslint 設定檔；核心邏輯檔僅改格式，A3 為唯一語意改動。不改 package.json、bun.lock。

## D. 回歸測試計畫
每批次後執行：`bun run test`（33 PASS／0 FAIL／0 SKIP，含 TC01–TC08、DP01–DP10 verbose 確認）、`oj typecheck -b --noEmit`、`bun run lint`（最終 0 errors／0 warnings）、`bun run build`。任一失敗：停止，以 `git restore` 還原該批次並回報，不自動修補。High 批次另加 `git diff -w --stat` 必須為空。

## E. 風險評估
- 財務公式／資料保存／Autosave／Web Locks／版本仲裁：僅格式改動，以 `git diff -w` 空結果 + 33 項測試保證不變。
- 使用者操作：A3 只多出無副作用的重算；A2 僅影響開發熱更新。

## F. 執行前確認
不需改 package.json、bun.lock、新增依賴、資料庫、GitHub。財務引擎與型別檔僅格式化，需另行授權。資料保存架構不變。

## G. 最終建議
可安全進入 Build，需使用者確認：
1. 是否授權格式化 `budgetCalculator.ts`、`budget.ts`（否則 lint 無法達 0 errors，或需在 eslint 設定排除兩檔）。
2. A2 採「設定檔關閉 ui 目錄規則」或「逐行 disable 註解」。
3. 是否同意 A3 改為 `[bundle, categories]`。
Playwright E2E 列為後續獨立工作，本輪不納入。

## 技術細節
各檔行號（Prettier）：ProjectFormDialog 3,6,25,29,44-46,52,61,68,73,74,78,79,83,84,88,92,96,102,104,111,113,115；BasicInfoPanel 5,18,19,30,35,44,49,54-57,62,66,67,72,76,77,82,83,89,90,95；WorkingCapitalPanel 6,32,34,43,47,51,53,63,64,71-73,83-88,90,93,95-99,101-104；use-project-workspace 1,14,34,51,65,75,102,165,168；projectStore 47,98,121,162,168,204,250,262,271,286,309,350,378,383；projectDraftStore 45,125,136；autosave 136；data-protection 10,12,16,17,19,110,111,124-126,136,149,161,167；projectStore.test 3,14,20,21,23,32,57；phase1b-fixes 3,4,66,80；setup 40；SpecialtyCombobox 4,9,24,25,31,37,44；OverviewPlaceholder 7,9；format 21；systemCategories 54；validation 24。ExpenseModulePanel、budgetCalculator、budget.ts、projects.* 行號過多，執行前以 eslint 逐檔重新輸出。
