# Clinic Builder V1.1 完整執行計畫（僅規劃，未 Build）

## 1. 基準
- 本次修訂基準：`git rev-parse HEAD` = `9f4acf08967a9c7e164807c7e3b8f837d5858537`，`git status --short` 為空。
- `9f4acf0`、`318d06a`、`549c40b`、`91244aa`、`d7591fd` 皆為計畫文件 commit；產品程式碼仍等同 `f57a71f`。
- 本輪未執行測試、型別檢查、lint、build；只改本檔。
- 已裁決事項（不再待批准）：
  - A. 既有測試檔只因 `ProjectBundle`／`OperatingPlan` 新增欄位而需補齊 fixtures／literals 時可補必要欄位；不得改動原測試意圖與既有斷言。
  - B. 編輯既有專案保留縣市／區域與備註；新建表單不顯示這兩項。
  - C. `AGENTS.md` 任何階段都不修改。

## 2. Phase 0 唯讀證據表
行號皆為實際讀取。

| 項目 | 位置與簽名 | 目前行為 | V1.1 影響 |
|---|---|---|---|
| `ProjectBundle` | `src/lib/projectStore.ts` 23–35 | 欄位：schemaVersion、project、settings、customCategories、items、fundingSources、operatingPlan、version? | 加 `disabledCategoryIds` |
| `OperatingPlan` | `src/types/operatingPlan.ts` 29–33；`FixedCostItem` 12–19 | 只有 revenue、fixedCosts、variableCosts | 加兩個人力欄位 |
| `StaffingPlan`／`StaffingRole` | 全 `src` 搜尋 `staffing`、`headcount`、`disabledCategoryIds`（不分大小寫）無結果 | 不存在 | Phase 3 新增 |
| `createProjectBundle(input: NewProjectInput, now = new Date().toISOString()): ProjectBundle` | `projectStore.ts` 359–403；`NewProjectInput` 348–356 | `projectName` 必填，370 行 `projectName: input.projectName` | 改選填，預設取 `clinicName` |
| 新建資料流 | `ProjectFormDialog.tsx` 96–106 → `projects.index.tsx` `handleSubmit` 164–193 → `toInput` 89–100 → `createProjectBundle` 182 → `commitProject(b, 0)` 183 | 每次新建都 `crypto.randomUUID()`（363），不以名稱查重 | 同名診所天然不覆蓋；表單減欄 |
| `validateProjectForm(v: ProjectFormRequired)` | `src/lib/validation.ts` 18–35 | 要求 projectName、clinicName、specialtyName | 移除 projectName 檢查 |
| 專案名稱顯示 | 列表主標 `projects.index.tsx` 323–325、副標 326–329、選單 aria 333、刪除確認 403；工作區 `projects.$projectId.tsx` 151–152、196 | 主標皆為 `projectName` | 改為 `clinicName` |
| 名稱欄位相容 | `src/types/budget.ts` 22–28；`BasicInfoPanel.tsx` 68 只寫 `clinicName` | `projectName` 為必填字串，改診所名稱時不連動 | 型別不動，舊值原樣保留 |
| `duplicateProjectBundle(src: ProjectBundle, now = new Date().toISOString()): ProjectBundle` | `projectStore.ts` 406–444 | 新專案 id；自訂分類換新 id 並建 `catMap`（411–418）；items 換 id 並 remap 分類（435）；`projectName` 加「（複本）」（424）；不會丟錯 | 加停用清單 remap；對應失敗時中止 |
| `duplicateOperatingPlan(src: unknown): OperatingPlan` | `src/lib/operatingPlan.ts` 65–71 | 先 `normalizeOperatingPlan`，再只重產 fixedCost id，未保留新舊對照 | 需建對照表並 remap |
| `normalizeOperatingPlan(raw: unknown): OperatingPlan` | `operatingPlan.ts` 26–62；呼叫點 `projectStore.ts` 160、`use-project-workspace.ts` 100 | 只補 revenue、fixedCosts、variableCosts；`num()`（20 行）只接受有限 number，其餘為 null；fixedCost 缺 id 時用 `fixed-cost-${index}`（44）；不丟錯、不驗證業務規則 | 加人力欄位正規化，沿用同一寫法 |
| 複製入口一：列表 | `projects.index.tsx` 195–201 | `duplicateProjectBundle(b)` → `commitProject({ ...copy, version: 0 }, 0)` | 需處理中止 |
| 複製入口二：`saveAsCopy` | `use-project-workspace.ts` 171–183；按鈕 `projects.$projectId.tsx` 256 | `duplicateProjectBundle({ ...cur, version: 0 })`（174）→ `commitProject`（175）→ 成功後才 `queue.discard`、`deleteDraft` | 需處理中止 |
| 複製入口總數 | 全 `src`（不含測試）搜尋 `duplicateProjectBundle` | 僅上述兩處呼叫 | 兩處都走同一函式，已確認 |
| `update(fn: (b: ProjectBundle) => ProjectBundle)` | `use-project-workspace.ts` 48、134 起 | 以 `current.current`（最新 bundle）呼叫 `fn`，結果一律蓋上新的 `updatedAt` 並排入自動儲存 | 分類刪除的再檢查必須寫在 `fn` 內 |
| `removeCategory` | `src/components/workspace/ExpenseModulePanel.tsx` 182–187 | 186 行 `items: b.items.filter((i) => i.expenseCategoryId !== cat.id)`：**仍會連帶刪除明細** | 必須移除此行為 |
| 分類刪除確認 | `ExpenseModulePanel.tsx` 270–278 | 只對 `!cat.isSystem` 顯示；`window.confirm("刪除分類「…」及其 N 筆明細？")`；N 取自渲染當下的清單 | 改為未使用才可刪，並在寫入時再檢查 |
| 明細引用分類 | `types/budget.ts` 68 `expenseCategoryId: string`；`ExpenseModulePanel.tsx` 83–87、135 | 以 id 引用；畫面只列出 `moduleCats` 內分類的明細 | 停用分類須留在清單內 |
| 自訂分類改名 | `ExpenseModulePanel.tsx` 全檔搜尋 | 只有新增（324–343）與刪除，無改名 | Phase 2 新增 |
| `calculateProjectBudget(params: { settings; categories; items; fundingSources }): BudgetSummaryResult` | `src/engine/budgetCalculator.ts` 152–157 | 小計由 `items` 逐筆計算（162 起）；`categories` 只在 332–335 建名稱對照，344–349 找不到時名稱為「未分類項目」 | 不改；金額不依賴分類是否停用 |
| 引擎呼叫點 | `use-project-workspace.ts` 186–189（分類合併）、195–201 | 傳入全部系統分類加自訂分類 | 停用清單不傳入引擎 |
| 停用後名稱與小計 | 模組頁 `ExpenseModulePanel.tsx` 251、258；總覽 `OverviewPlaceholder.tsx` 551–553、740 | 皆取自 `budget.byCategory` 與分類名稱 | 停用分類仍在 `categories`，名稱與小計不變 |
| `calculateOperatingSummary(params: { operatingPlan: OperatingPlan; workingCapital: OperatingWorkingCapitalInput }): OperatingSummaryResult` | `src/engine/operatingCalculator.ts` 118–121 | 122 行只解構 `revenue, fixedCosts, variableCosts`；132–137 要求至少一筆且每筆有名稱與有效金額，再 `sumDecimals` | 不改；傳入衍生計畫即可 |
| 草稿復原 | `use-project-workspace.ts` 97–101 | 只正規化 settings、operatingPlan | 補停用清單正規化 |

### 2.1 測試檔完整盤點（Phase 0，已完成）
取得方式：`ls -1 src/test`（13 筆，輸出未截斷），並以 `find src e2e -name "*.test.*" -o -name "*.spec.*"` 交叉核對（12 筆測試檔，全部在 `src/test/`；`e2e/` 目錄不存在）。`vitest.config.ts` 11 行只收 `src/**/*.{test,spec}.{ts,tsx}`。

| 完整路徑 | 與 V1.1 相關的內容（實際搜尋結果） | 判定 | 原因 |
|---|---|---|---|
| `src/test/app-routing.test.tsx` | 全文 31 行已讀；斷言 `TABS` 八個 id 的順序 | 不需要修改 | 人力方案掛在既有 `operating` 分頁內，`TABS` 不變 |
| `src/test/budget-calculator-reconstructed.test.ts` | 無 `createProjectBundle`、`ProjectBundle`、`OperatingPlan` | 不需要修改 | 只測預算引擎，引擎不改（依搜尋判定，未全文讀取） |
| `src/test/contingency-settings.test.tsx` | `createProjectBundle(base)` 34、108；80 行以 `ProjectBundle` 轉型讀取 | 不需要修改 | 以工廠建資料，無物件常值；`projectName` 仍可傳入 |
| `src/test/data-protection.test.ts` | `createProjectBundle(base)` 11 處；`duplicateProjectBundle` 213；`ProjectBundle` 僅作型別 | 不需要修改 | 複製來源未採用方案，不會中止；斷言針對 commit 結果與版本 |
| `src/test/number-input.test.tsx` | `createProjectBundle` 143、165、187、194；NF08（163）渲染 `ExpenseModulePanel` | 不需要修改（Phase 2 以實測確認） | 只斷言數字顯示；若分類列版面變動導致查詢失效，停止並回報，不自行改斷言 |
| `src/test/operating-calculator.test.ts` | `basePlan` 以 `createEmptyOperatingPlan()` 建資料（30–31）；**直接讀 `workspace.operating`**：440、441、445、446、447、452、459 | 不需要修改 | 無物件常值；Phase 4 必須讓 `workspace.operating` 維持原始計畫結果與既有 memo 穩定性（452） |
| `src/test/operating-panel.test.tsx` | `OperatingPlan` 常值 `completePlan` 53；258 行 `toEqual(createEmptyOperatingPlan())` | **需要修改（Phase 3）** | `completePlan` 只補 `staffingPlans: []`、`adoptedStaffingPlanId: null`；斷言不動 |
| `src/test/operating-plan.test.tsx` | `OperatingPlan` 常值 `blank` 25、`filled` 34；正規化期望值 126；`toEqual` 於 86、89、93、101、141、152、158、160、192、228；`duplicateProjectBundle` 165、181、186、194 | **需要修改（Phase 3）** | 兩個常值與 126 行期望值各補兩個欄位；斷言邏輯不動 |
| `src/test/overview-dashboard.test.tsx` | `ProjectBundle` 以工廠建立（28）；`OperatingPlan` 常值 `completePlan` 108；以真實 hook 與 `WorkspaceContext` 渲染 Dashboard，檔內無 `.operating` 直接讀取 | **需要修改（Phase 3）**；Phase 4 預計不再改 | `completePlan` 補兩個欄位；未採用時 Dashboard 結果相同 |
| `src/test/phase1b-fixes.test.tsx` | `validateProjectForm` 35、38、39、40，以含 `projectName` 的 `base`（16）呼叫；`createProjectBundle` 47、64、65 | 不需要修改 | 沒有「專案名稱必填」的斷言；多傳的 `projectName` 不影響結果 |
| `src/test/projectStore.test.ts` | `createProjectBundle(base)` 19、43、114、166；自訂／系統分類 fixture 115–134；`duplicateProjectBundle` 152 與分類 remap 斷言 154–156 | 不需要修改 | 複製 remap 行為保留；停用清單為新增欄位，既有斷言不涉及 |
| `src/test/setup.ts` | 測試環境設定，無資料樣板 | 不需要修改 | 不含業務資料 |
| `src/test/workspace-budget-memo.test.tsx` | `createProjectBundle` 16；40、43 行直接改寫並讀取 `project.projectName` | 不需要修改 | `projectName` 欄位保留 |

盤點結論：
- `OperatingPlan` 物件常值只有三檔：`operating-plan.test.tsx`、`operating-panel.test.tsx`、`overview-dashboard.test.tsx`。
- `ProjectBundle` 物件常值：無（全部經 `createProjectBundle()`）。`StaffingPlan` fixtures：無。
- `duplicateProjectBundle()` 測試：`projectStore.test.ts` 152、`operating-plan.test.tsx` 165／181／186／194、`data-protection.test.ts` 213。
- 分類新增／刪除／停用的測試：目前不存在。
- 直接使用 `workspace.operating` 的測試：只有 `operating-calculator.test.ts`。
- 上表行號取自 `rg` 搜尋輸出；除 `app-routing.test.tsx` 外未逐檔全文閱讀。

尚未確認：`OverviewPlaceholder.tsx` 只讀取營運分析與分類列段落；Phase 4 Build 前做一次唯讀確認。

## 3. 資料模型、正規化、複製
```text
ProjectBundle   + disabledCategoryIds: string[]
OperatingPlan   + staffingPlans: StaffingPlan[]
                + adoptedStaffingPlanId: string | null
StaffingPlan    id, name, roles: StaffingRole[], replacedFixedCostIds: string[],
                hasReplacementReferenceError: boolean
StaffingRole    id, name, headcount: number | null, monthlyWagePerPerson: number | null
```
- 不新增其他欄位；狀態與金額即時計算，不持久化。`schemaVersion` 維持 1，讀取時正規化、不回寫。
- 新職務預設 `headcount: null`、`monthlyWagePerPerson: null`，不自創預設值。
- `INVALID_ADOPTED_STAFFING_PLAN_ID` 是系統保留 ID，不是有效方案 ID：任何新建或編輯 `StaffingPlan` 都不得使用；`duplicateProjectBundle` 產生新方案 ID 時也不得產生此字串。不新增資料欄位。

### 3.1 正規化（只保證形狀，不判斷業務對錯）
三種情況分開處理：
```text
結構損壞          補安全結構，保留可辨識的合法資料
業務資料不合法     原值保留，由驗證判 incomplete／異常
無法修復的 ID 關聯  保留異常標記或進入錯誤狀態，不改寫成看似正常
```

`disabledCategoryIds`：非陣列 → `[]`；只留字串並去重。

`normalizeOperatingPlan` 逐層規則（不丟錯，沿用既有 `isObject`、`num`）：

| 層級／欄位 | 輸入 | 結果 |
|---|---|---|
| `staffingPlans` | 缺欄位、非陣列 | `[]` |
| `staffingPlans` | 陣列 | 非物件元素丟棄（無可辨識資料，同既有 fixedCosts 作法）；超過 3 筆不截斷，UI 禁止再新增 |
| 方案 `id` | 非空字串且不等於 `INVALID_ADOPTED_STAFFING_PLAN_ID` | 原樣；重複不改寫，交由採用狀態與複製判定 |
| 方案 `id` | 等於 `INVALID_ADOPTED_STAFFING_PLAN_ID` | 依無效方案 ID 規則改為 `staffing-plan-${index}`；不得讓 `adoptedStaffingPlanId` 對應到保留字串 |
| 方案 `id` | 其餘 | `staffing-plan-${index}`（固定可重現，同既有 `fixed-cost-${index}`） |
| 方案 `name` | 字串 | 原樣（空白字串保留，驗證判 incomplete） |
| 方案 `name` | 其餘 | `""` |
| 方案 `roles` | 缺欄位、非陣列 | `[]`（驗證判「沒有職務」incomplete） |
| 方案 `roles` | 陣列 | 非物件元素丟棄 |
| 職務 `id` | 非空字串 | 原樣 |
| 職務 `id` | 其餘 | `staffing-role-${planIndex}-${roleIndex}` |
| 職務 `name` | 字串／其餘 | 原樣／`""` |
| 職務 `headcount` | 缺欄位、`null` | `null`，不補 0 |
| 職務 `headcount` | 有限 number（含 0、負數、小數） | 原樣保留；負數與小數由驗證判 incomplete，不四捨五入、不改成 0 |
| 職務 `headcount` | 字串（含 `"2"`）、布林、`NaN`、`Infinity`、其他 | `null`；不做任何型別轉換 |
| 職務 `monthlyWagePerPerson` | 缺欄位、`null` | `null` |
| 職務 `monthlyWagePerPerson` | 有限 number（含明確 `0`、負數） | 原樣保留；`0` 仍是 `0`，負數由驗證判 incomplete |
| 職務 `monthlyWagePerPerson` | 字串、`NaN`、`Infinity`、其他 | `null`；不轉成 0 |
| `replacedFixedCostIds` | 缺欄位 | `[]`，旗標不變 |
| `replacedFixedCostIds` | 存在但非陣列 | `[]`，且 `hasReplacementReferenceError = true`（原關聯已無法辨識） |
| `replacedFixedCostIds` | 陣列 | 非空字串元素原樣保留，不去重、不剔除不存在的 ID；有任何非字串或空字串元素被丟棄時 `hasReplacementReferenceError = true` |
| `hasReplacementReferenceError` | `true` | `true` |
| `hasReplacementReferenceError` | 其餘 | `false`，除非上兩列已設為 `true`；正規化只會設為 true，永不清除 |
| `adoptedStaffingPlanId` | 缺欄位、`undefined`、`null` | `null`（舊資料與未採用） |
| `adoptedStaffingPlanId` | 非空字串 | 原樣保留，不論是否對應得到方案 |
| `adoptedStaffingPlanId` | 空字串、數字、物件等 | 固定常數 `INVALID_ADOPTED_STAFFING_PLAN_ID`（不可能等於任何產生的方案 id）→ 採用狀態 `missing`；不設 null、不指向其他方案 |

- 採用 ID 是否對應到「唯一」方案不在正規化判斷，由採用狀態即時計算（第 4 節）；正規化不因方案異常改動採用 ID。`adoptedStaffingPlanId` 若為 `INVALID_ADOPTED_STAFFING_PLAN_ID`，因方案 ID 不得使用此保留字串，採用狀態必為 `missing`，不得誤判為有效採用。
- 讀取與草稿復原兩個呼叫點行為相同。

### 3.2 複製
全部在記憶體內完成對照與驗證，之後才呼叫 `commitProject`。
- 必須重新產生：Project ID、StaffingPlan ID、StaffingRole ID、fixedCost ID、自訂分類 ID、budget item ID、funding source ID。
- 系統預設分類 ID（`sys-*`）是全域共用識別，保留原值，不重新產生；保留 `sys-*` 不屬於殘留舊專案所屬 ID。
- 替代固定成本關聯依第 3 點 remap，`adoptedStaffingPlanId` 依第 4 點 remap；複製後不得殘留任何舊專案所屬 ID。
1. fixedCost 逐筆產新 id，建 `舊 → 新`。
2. 方案、職務逐筆產新 id，建方案 `舊 → 新`；新方案 ID 不得為 `INVALID_ADOPTED_STAFFING_PLAN_ID`。
3. 替代 ID：能唯一對應者換成新 id；對應不到或不唯一者不寫入複本，該方案 `hasReplacementReferenceError = true`。來源旗標已為 true 時複本維持 true。只有來源旗標為 false 且全數對應成功，複本才是 false。
4. 採用 ID：
   - 來源為 `null` → 複本 `null`。
   - 來源非 `null` → 必須在來源 `staffingPlans` 找到**恰好一筆**，並對應到唯一新 id。
   - 找不到（含 `INVALID_ADOPTED_STAFFING_PLAN_ID`）、來源方案 ID 重複、對照缺失或不唯一 → `duplicateProjectBundle` 丟出 `ProjectDuplicationError`，整份複製中止。不設 null、不留舊 ID、不產生部分複本。
5. 採用方案本身可對應但含失效替代 ID：複製成功，旗標為 true，複本 Dashboard 顯示異常，不回退原始數字。
6. 兩個入口的失敗處理：
   - 列表：捕捉錯誤、顯示訊息，不呼叫 `commitProject`。
   - `saveAsCopy`：捕捉錯誤、加入提示並回傳 `null`；不呼叫 `commitProject`、`queue.discard`、`deleteDraft`，原專案的待存修改與草稿保留。
   - 結果：無 project 紀錄、無 index 項目、無草稿。
7. `disabledCategoryIds`：自訂分類走 `catMap`，系統分類原樣，對應不到的自訂 id 丟棄。
8. `headcount` 的 null 與 0、薪酬的 null 與 0 在複本中逐值保留。

## 4. 驗證、採用、取消採用
### 人數與薪酬
- `headcount`：`null` 尚未填寫；`0` 明確不聘用；正整數為聘用人數。
- `incomplete`：方案名稱空白；沒有職務；職務名稱空白；`headcount` 為 null、負數、非整數或非有限數；`headcount > 0` 且薪酬為 null；薪酬為負或非有限數。
- `headcount = 0` 時薪酬可為 null，該列計 0、不警示。
- `zero_wage_warning`：無不完整，且有 `headcount > 0` 而薪酬明確為 0；可計算並顯示警示。
- 同時不完整與零薪酬：主狀態 `incomplete`，另保留 `hasZeroWageWarning`。
- 清空人數欄即保存 `null`，重新載入顯示空白；輸入 0 重新載入顯示 0。

### 替代項目（獨立的 `replacementErrors`）
- 空陣列且旗標為 false 一律合法。
- 有 ID 才檢查：不屬於本專案 `fixedCosts`、重複、對應到多筆固定成本、金額 null／非有限／負數、扣除後 < 0。
- `hasReplacementReferenceError === true` 本身就是一項錯誤，與清單內容無關：即使目前 `replacedFixedCostIds` 已無失效 ID（含空陣列）也不通過。
- 以 ID 精確比對，不用名稱；不使用 `Math.max(0, …)`。
- 可計算可採用 = 主狀態非 `incomplete` 且無 `replacementErrors`。

### 替代關聯異常的解除
- 旗標只會在兩個使用者明確動作中清除，其餘任何流程（讀取、正規化、渲染、計算、複製、編輯職務、刪除固定成本）都不清除。
- 不提供「重新檢查」按鈕，也沒有驗證通過就自動清除的路徑。
- 異常期間的畫面：
  - 顯示原因（例如「複製時有替代項目對應不到原固定成本，已排除」或「替代項目資料損毀」）與「尚未解除」狀態。
  - 列出目前仍保留的替代項目供參考。
  - 重新選擇用的勾選清單從空白開始，不預先帶入保留項目；勾選只存在畫面暫存，不寫入資料。
- 解除動作一「確認替代項目」：使用者重新勾選至少一項並按下確認；所選清單通過全部替代驗證時，同一次 `update()` 寫入 `replacedFixedCostIds = 所選清單` 與旗標 `false`。驗證未過則不寫入，旗標維持 true。
- 解除動作二「確認不取代任何固定成本」：使用者明確按下後，同一次 `update()` 寫入 `replacedFixedCostIds = []` 與旗標 `false`。
- 異常未解除前：方案不通過替代驗證、不可採用、不產生正式比較結果；已採用者 Dashboard 顯示異常與「取消採用」。

### 衍生計算
- 薪酬用既有匯出的 `multiplyDecimal`、`sumDecimals`、`subtractDecimals`。
- 衍生計畫 = 未被取代的原固定成本 + 一筆方案薪酬合成項目；原 `fixedCosts` 不寫入。
- 每方案以相同營收、看診量、變動成本呼叫 `calculateOperatingSummary()`。
- 比較表：原固定成本、扣除替代項目、加入方案薪酬、調整後固定成本、薪酬總額、總人數、營運損益、損益兩平看診人次；不含週轉金支撐月數；附「未反映人力變動可能造成的營收變化」提示。

### 採用狀態
```text
none       未採用（ID 為 null）        Dashboard 用原始結果
ok         恰好一筆方案且可計算         Dashboard 用衍生結果
invalid    恰好一筆方案，但不完整或替代異常  不顯示營運數字，顯示原因與「取消採用」
missing    ID 找不到任何方案（含損毀的採用 ID 與系統保留 ID）  同 invalid
ambiguous  ID 對應到多筆方案            同 invalid；不擇一採用
```
- 只有「採用」「取消採用」與複製對照會寫 `adoptedStaffingPlanId`。
- 「採用」只接受在目前清單中 id 唯一且可計算可採用的方案。
- 已採用方案不可刪除，須先取消採用。
- 刪除被引用的固定成本：不連動改方案，方案立即顯示異常。
- `workspace.operating` 維持原始計畫結果；採用後結果另放 `staffing.effectiveOperating`（invalid／missing／ambiguous 為 null）。

## 5. 分類規則（Phase 2）
- 系統分類：永遠不可永久刪除，只能停用／啟用；純函式對系統分類 id 的刪除要求一律拒絕。
- 自訂分類：可新增、改名、停用；未被任何明細引用才可刪除。
- 停用是專案內的 `disabledCategoryIds`，不傳入引擎，不影響其他專案。

### 刪除的競態防護
- 不能只依賴畫面先前的判斷（按鈕是否顯示、確認對話框當下的筆數）：檢查與寫入之間資料可能已改變。
- 實作位置：`src/lib/categoryRules.ts` 的純函式 `removeCustomCategory(bundle, categoryId)`，只在 `update((b) => …)` 的回呼內以最新的 `b` 呼叫。
- 規則（依序）：
  1. 分類不在 `b.customCategories`（含系統分類 id）→ 拒絕，回傳原 `b`。
  2. `b.items` 有任何一筆 `expenseCategoryId === categoryId` → 拒絕，回傳原 `b`；`customCategories`、`disabledCategoryIds`、`items` 全部不動。
  3. 否則從 `customCategories` 移除，並同步從 `disabledCategoryIds` 移除該 id；`items` 原樣帶過。
- 拒絕時畫面顯示「此分類已有明細，只能停用」，不再跳出刪除確認。
- 跨分頁：正式寫入仍經 `commitProject` 的 Web Lock 與 `baseVersion`，舊版本的寫入會被拒絕，不新增機制。
- 待 Build 時唯讀確認：`update()` 目前對回傳原物件也會更新 `updatedAt` 並排入儲存。拒絕刪除時是否略過這次排程，需先確認既有呼叫端沒有依賴此行為；若不能確認則維持現狀（只有 `updatedAt` 變動，分類與明細不變）。

## 6. 各階段檔案與資料流
執行順序固定：Phase 1 → 2 → 3 → 4 → 5，逐階段驗收。測試檔判定以 2.1 表為準。

### Phase 1 建立專案簡化
資料流：表單 → `toInput` → `createProjectBundle` → `commitProject(b, 0)`。
- A 新增：`src/test/project-form-simplify.test.tsx`
- B 修改：
  - `src/components/projects/ProjectFormDialog.tsx`：新建只有診所名稱、科別；編輯為診所名稱、科別、狀態、縣市／區域、備註
  - `src/lib/validation.ts`
  - `src/lib/projectStore.ts`：`NewProjectInput.projectName` 選填
  - `src/routes/projects.index.tsx`：主標改診所名稱；舊 `projectName` 不同時列副標；編輯只合併表單有的欄位
  - `src/routes/projects.$projectId.tsx`：側欄與標題
- C 既有測試調整：無。
- D 不修改：
  - `src/types/budget.ts`：`projectName` 仍為必填字串
  - `src/components/workspace/BasicInfoPanel.tsx`：只編輯診所名稱
  - `src/test/phase1b-fixes.test.tsx`、`src/test/projectStore.test.ts`、`src/test/data-protection.test.ts`、`src/test/contingency-settings.test.tsx`、`src/test/number-input.test.tsx`、`src/test/operating-calculator.test.ts`、`src/test/operating-panel.test.tsx`、`src/test/operating-plan.test.tsx`、`src/test/overview-dashboard.test.tsx`、`src/test/workspace-budget-memo.test.tsx`：選填的 `projectName` 仍可傳入
  - `src/test/app-routing.test.tsx`、`src/test/budget-calculator-reconstructed.test.ts`、`src/test/setup.ts`：不涉及

### Phase 2 分類停用
資料流：面板 → `categoryRules` 純函式（在 `update()` 回呼內）→ 自動儲存。引擎輸入不變。
- A 新增：`src/lib/categoryRules.ts`、`src/test/category-disable.test.tsx`
- B 修改：
  - `src/lib/projectStore.ts`：型別、建立預設 `[]`、`peek` 正規化、複製 remap
  - `src/hooks/use-project-workspace.ts`：草稿復原補正規化
  - `src/components/workspace/ExpenseModulePanel.tsx`：系統分類停用／啟用；自訂分類改名、停用、未使用才可刪；停用且有明細仍顯示明細與小計並標示已停用、不可新增與複製項目；停用且無明細收進「已停用分類」；`removeCategory` 不再動 `items`
- C 既有測試調整：無（沒有 `ProjectBundle` 物件常值，也沒有分類刪除測試）。
- D 不修改：
  - `src/engine/budgetCalculator.ts`、`src/lib/systemCategories.ts`
  - `src/components/workspace/OverviewPlaceholder.tsx`：分類列取自 `budget.byCategory`
  - `src/lib/projectDraftStore.ts`、`src/lib/autosave.ts`：bundle 整包保存
  - `src/test/number-input.test.tsx`、`src/test/projectStore.test.ts`：以實測確認仍通過
  - 其餘 `src/test/` 檔案：不涉及分類

### Phase 3 人力方案模型、保存、複製、輸入畫面
資料流：面板 → `update()` → `operatingPlan.staffingPlans`；讀取經 `normalizeOperatingPlan`；複製經 `duplicateOperatingPlan`。
- A 新增：
  - `src/engine/staffingCalculator.ts`：職務薪酬、方案總額、狀態、替代驗證
  - `src/components/workspace/StaffingPlansPanel.tsx`：置於既有「營運資料」分頁下方；含替代異常顯示與兩個解除動作
  - `src/test/staffing-model.test.ts`、`src/test/staffing-panel.test.tsx`
- B 修改：
  - `src/types/operatingPlan.ts`
  - `src/lib/operatingPlan.ts`：空白預設、正規化、複製對照、建立方案與職務
  - `src/lib/projectStore.ts`：`ProjectDuplicationError`、複製中止
  - `src/hooks/use-project-workspace.ts`：`staffing` 獨立 memo；`saveAsCopy` 失敗處理
  - `src/routes/projects.index.tsx`：複製失敗訊息
  - `src/routes/projects.$projectId.tsx`：掛載面板
- C 既有測試調整（只補兩個新欄位，測試意圖與斷言不改）：
  - `src/test/operating-plan.test.tsx`：`blank`（25）、`filled`（34）、126 行期望值
  - `src/test/operating-panel.test.tsx`：`completePlan`（53）
  - `src/test/overview-dashboard.test.tsx`：`completePlan`（108）
- D 不修改：
  - `src/engine/operatingCalculator.ts`：只解構三個欄位
  - `src/test/operating-calculator.test.ts`：以 `createEmptyOperatingPlan()` 建資料
  - `src/test/data-protection.test.ts`、`src/test/projectStore.test.ts`：複製來源未採用方案
  - `src/components/workspace/OperatingPlanPanel.tsx`：以展開方式更新，保留新欄位
  - `src/components/NumberInput.tsx`：清空已回傳 null

Phase 3 → 4 關卡：`headcount` 的 null 與 0 在純函式、正規化、畫面重新載入、複製四處測試全數通過後，才開始 Phase 4。

### Phase 4 衍生計算、比較、採用、Dashboard
資料流：hook memo → `staffingCalculator` 建衍生計畫 → `calculateOperatingSummary` → `staffing.effectiveOperating` → 面板與總覽。
- A 新增：`src/test/staffing-calculator.test.ts`、`src/test/staffing-dashboard.test.tsx`
- B 修改：
  - `src/engine/staffingCalculator.ts`：衍生計畫、逐方案結果、採用狀態
  - `src/hooks/use-project-workspace.ts`
  - `src/components/workspace/StaffingPlansPanel.tsx`：比較表、採用／取消採用
  - `src/components/workspace/OverviewPlaceholder.tsx`：營運分析改讀採用後結果；異常區塊與「取消採用」
- C 既有測試調整：預計無；`src/test/overview-dashboard.test.tsx` 與 `src/test/operating-calculator.test.ts` 以實測確認，若失敗則停止回報。
- D 不修改：`src/engine/operatingCalculator.ts`、`src/engine/budgetCalculator.ts`、`src/components/workspace/WorkingCapitalPanel.tsx`、`src/components/workspace/OperatingPlanPanel.tsx`。

### Phase 5 驗收與回歸
- A、B、C：無。
- D：全部檔案不修改；執行全套 Vitest、型別檢查、lint、build 與瀏覽器走查。

### 跨階段核對
| 檔案 | 階段 |
|---|---|
| `src/lib/projectStore.ts` | 1、2、3 |
| `src/hooks/use-project-workspace.ts` | 2、3、4 |
| `src/routes/projects.index.tsx` | 1、3 |
| `src/routes/projects.$projectId.tsx` | 1、3 |
| `src/engine/staffingCalculator.ts`、`src/components/workspace/StaffingPlansPanel.tsx` | 3 新增、4 修改 |
| `src/test/overview-dashboard.test.tsx` | 3（欄位補齊） |
- 依賴：Phase 4 依賴 Phase 3 的型別與驗證；Phase 3 的複製依賴 Phase 2 的 `disabledCategoryIds` remap 已在同一函式內。
- 測試樣板：所有測試都用真實 `useProjectWorkspaceState`，沒有 Workspace mock。

## 7. 測試矩陣
| 編號 | 情境 | 預期 |
|---|---|---|
| H01 | 人數 null | incomplete |
| H02 | 人數 0、薪酬 null | 合法，計 0 |
| H03 | 人數 -1、1.5、非有限數 | incomplete |
| H04 | 人數 2、薪酬 null | incomplete，無財務結果 |
| H05 | 人數 2、薪酬 0 | zero_wage_warning，可計算 |
| H06 | H04 與 H05 並存 | incomplete 且保留零薪酬提醒 |
| H07 | 舊資料職務缺 `headcount` | 正規化為 null，不是 0 |
| H08 | 畫面清空人數後重新載入 | 欄位空白，資料為 null |
| H09 | 畫面輸入 0 後重新載入 | 顯示 0，狀態與 H08 不同 |
| H10 | 複製含 null 與 0 的職務 | 複本分別仍為 null 與 0 |
| N01 | `staffingPlans` 缺欄位、為字串或物件 | `[]` |
| N02 | 方案陣列含 null、數字 | 非物件丟棄，其餘保留 |
| N03 | 方案缺 id、name、roles | 固定 id、`""`、`[]`；狀態 incomplete |
| N04 | `headcount` 為 `"2"`、`true`、`NaN` | `null`，不是 2 或 0 |
| N05 | `headcount` 為 -1、1.5 | 原值保留；驗證 incomplete |
| N06 | 薪酬缺欄位／null／`0`／`"0"` | null／null／0／null |
| N07 | `replacedFixedCostIds` 非陣列或含非字串 | 可辨識字串保留，旗標 true |
| N08 | 清單含不存在的 ID | 正規化保留；驗證列錯 |
| N09 | 旗標為 true 的資料重新讀取、草稿復原 | 仍為 true |
| N10 | `adoptedStaffingPlanId` 缺欄位／null | null，狀態 none |
| N11 | `adoptedStaffingPlanId` 為數字或空字串 | 固定常數，狀態 missing；不是 null |
| N12 | 採用 ID 對應兩筆同 id 方案 | 狀態 ambiguous，無營運數字 |
| N13 | 正規化同一輸入兩次 | 結果深度相等；不回寫儲存 |
| N14 | 方案 ID 或損毀的採用 ID 為 `INVALID_ADOPTED_STAFFING_PLAN_ID` | 新建／編輯不得接受保留字串為方案 ID；正規化依無效方案 ID 規則處理；採用狀態為 missing，不得誤判為有效採用 |
| R01 | 替代陣列為空、旗標 false | 合法；調整後 = 原固定成本 + 薪酬 |
| R02–R07 | 替代 ID 不存在／重複／跨專案／金額 null／負值／溢扣 | 各自列錯，不可計算與採用 |
| R08 | 固定 600,000、取代 200,000、薪酬 250,000 | 調整後 650,000 |
| R09 | 計算前後的原 `fixedCosts` | 深度相等 |
| E01 | 旗標 true、清單為空 | 仍為替代異常，不可採用，無比較結果 |
| E02 | 旗標 true、清單全為有效 ID | 同 E01 |
| E03 | 異常時只勾選、未按確認 | 資料與旗標不變 |
| E04 | 重新勾選有效項目並按「確認替代項目」 | 清單為所選、旗標 false，可計算 |
| E05 | 重新勾選後驗證不過（溢扣）再按確認 | 不寫入，旗標仍 true |
| E06 | 按「確認不取代任何固定成本」 | 清單 `[]`、旗標 false |
| E07 | 異常時畫面 | 顯示原因與尚未解除；沒有「重新檢查」按鈕 |
| E08 | 異常期間改職務、刪固定成本、重新載入 | 旗標仍 true |
| A01 | 採用後改成不完整 | ID 保留；Dashboard 顯示異常與取消採用，無原始數字 |
| A02 | 取消採用 | ID 為 null，恢復原始結果 |
| A03 | 補齊方案 | 恢復採用結果 |
| A04 | 重新載入與草稿復原 | 採用 ID 不變 |
| A05 | 已採用方案出現替代異常 | 同 A01；解除異常後恢復 |
| D01 | 正常複製已採用方案 | Project、方案、職務、fixedCost、自訂分類、budget item、funding source ID 均重新產生，且序列化後不含舊專案所屬 ID；`sys-*` 必須保留原值；替代 ID 與採用 ID 正確 remap；新方案 ID 不得為保留字串 |
| D02 | 來源採用 ID 找不到方案 | 丟錯；localStorage 無新專案鍵、index 筆數不變、無草稿 |
| D03 | 來源方案 ID 重複且被採用 | 同 D02 |
| D04 | `saveAsCopy` 遇 D02 | 回傳 null；原專案待存修改與草稿仍在 |
| D05 | 替代 ID 正常 | 全數換成新 fixedCost id，旗標 false |
| D06 | 替代 ID 失效 | 複本不含該 ID，旗標 true，方案異常；經 E04 或 E06 才解除 |
| D07 | 修改複本 | 來源不變 |
| D08 | 來源旗標已為 true | 複本旗標 true |
| C01 | 停用已使用分類 | 明細仍在；A/S/B/C 與分類小計逐項相等 |
| C02 | 已使用自訂分類 | 無刪除；明細筆數不變 |
| C03 | 未使用自訂分類刪除 | 分類移除，items 不變，停用清單同步移除該 id |
| C04 | 系統分類 | 無刪除；純函式拒絕；停用不影響其他專案 |
| C05 | 舊 bundle、舊草稿 | 新欄位正規化，版本不變 |
| C06 | 畫面顯示可刪後新增一筆明細，再執行刪除 | 拒絕；分類、停用清單、明細與回傳物件皆與刪除前相同 |
| C07 | 以最新 bundle 呼叫時分類已不存在 | 回傳原物件，不丟錯 |
| P01 | 新建只填診所與科別 | `projectName` = 診所名稱 |
| P02 | 同名診所建兩次 | 兩個 ID，互不覆蓋 |
| P03 | 舊專案編輯 | 專案名稱、案號、顧問原值保留；縣市／區域與備註可編輯 |
| P04 | 新建表單 | 沒有縣市／區域、備註、案號、專案名稱、顧問欄位 |

## 8. 各階段驗收
- 共通：既有測試全數 PASS 加本階段新測試；型別檢查、lint 0／0、build PASS；只動該階段清單內檔案；完成後停止。
- 手動：
  - Phase 1：新建表單只有兩欄；舊專案卡片可辨識；同名診所並存。
  - Phase 2：停用後明細與總覽金額不變；已使用自訂分類無法刪除。
  - Phase 3：第 3 組後不能再新增；人數空白與 0 重新載入後不同；複製互不影響；替代異常需明確動作才解除。
  - Phase 4：比較表四個固定成本數字可人工核對；採用、弄壞、取消採用、修復。
  - Phase 5：桌面與手機寬度各走一次完整流程。

## 9. Credits
無法可靠估算，標示為未知。實績參考：營運輸入畫面約 6.5、Dashboard 營運整合約 6.0、預備金小修約 4.7。

## 10. 不修改清單與待確認事項
不修改：`src/types/budget.ts`、`src/engine/budgetCalculator.ts`、`src/engine/operatingCalculator.ts`、`src/components/NumberInput.tsx`、`src/lib/autosave.ts`、`src/lib/projectDraftStore.ts`、Web Locks 與 `commitProject`／`deleteProjectLocked` 邏輯、`AGENTS.md`（任何階段）、`src/components/workspace/BasicInfoPanel.tsx`、`src/lib/systemCategories.ts`、`package.json`、lockfile。目前沒有任何一個非改不可。

待審查確認（本計畫的設計選擇，非既定規格）：
1. 採用狀態新增 `ambiguous`（採用 ID 對應多筆方案）。
2. `headcount` 為有限的負數或小數時原值保留並判 incomplete；非 number 一律為 null。
3. 替代清單損毀（非陣列或含非字串）時設 `hasReplacementReferenceError = true`。
4. 異常解除時的重新勾選從空白開始，不預帶保留項目。
5. 拒絕刪除分類時 `update()` 是否略過排程，Build 前唯讀確認（第 5 節）。
6. `OverviewPlaceholder.tsx` 全文於 Phase 4 Build 前唯讀確認。
