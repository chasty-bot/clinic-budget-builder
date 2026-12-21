# Clinic Builder V1.1 完整執行計畫（僅規劃，未 Build）

## 1. 基準
- `git rev-parse HEAD` = `91244aae371465fe69ef9c7ad5a649268547cef7`，`origin/main` 同 SHA，`git status --short` 為空。
- `91244aa`、`d7591fd` 兩筆 commit 只含 `.lovable/plan.md`；產品程式碼仍等同 `f57a71f`。
- 本機分支名為 `edit/ast-6ANLXD3R`，指向同一 commit；未同步、未重設。
- 本輪未執行測試、型別檢查、lint、build；只改本檔。

## 2. Phase 0 唯讀證據表
行號皆為本輪實際讀取。

| 項目 | 位置與簽名 | 目前行為 | V1.1 影響 |
|---|---|---|---|
| `ProjectBundle` | `src/lib/projectStore.ts` 23–35 | 欄位：schemaVersion、project、settings、customCategories、items、fundingSources、operatingPlan、version? | 加 `disabledCategoryIds` |
| `OperatingPlan` | `src/types/operatingPlan.ts` 29–33；`FixedCostItem` 12–19 | 只有 revenue、fixedCosts、variableCosts | 加兩個人力欄位 |
| `StaffingPlan`／`StaffingRole` | 全 `src` 搜尋 `staffing`、`headcount` 無結果 | 不存在 | Phase 3 新增 |
| `createProjectBundle(input: NewProjectInput, now = new Date().toISOString()): ProjectBundle` | `projectStore.ts` 359–403；`NewProjectInput` 348–356 | `projectName` 必填，370 行 `projectName: input.projectName` | 改選填，預設取 `clinicName` |
| 新建資料流 | `ProjectFormDialog.tsx` 96–106 → `projects.index.tsx` `handleSubmit` 164–193 → `toInput` 89–100 → `createProjectBundle` 182 → `commitProject(b, 0)` 183 | 每次新建都 `crypto.randomUUID()`（363），不以名稱查重 | 同名診所天然不覆蓋；表單減欄 |
| `validateProjectForm(v: ProjectFormRequired)` | `src/lib/validation.ts` 18–35 | 要求 projectName、clinicName、specialtyName | 移除 projectName 檢查 |
| 專案名稱顯示 | 列表主標 `projects.index.tsx` 323–325、副標 326–329、選單 aria 333、刪除確認 403；工作區 `projects.$projectId.tsx` 151–152、196 | 主標皆為 `projectName` | 改為 `clinicName` |
| 名稱欄位相容 | `src/types/budget.ts` 22–28；`BasicInfoPanel.tsx` 68 只寫 `clinicName` | `projectName` 為必填字串，改診所名稱時不連動 | 型別不動，舊值原樣保留 |
| `duplicateProjectBundle(src: ProjectBundle, now = new Date().toISOString()): ProjectBundle` | `projectStore.ts` 406–444 | 新專案 id；自訂分類換新 id 並建 `catMap`（411–418）；items 換 id 並 remap 分類（435）；`projectName` 加「（複本）」（424）；不會丟錯 | 加停用清單 remap；對應失敗時中止 |
| `duplicateOperatingPlan(src: unknown): OperatingPlan` | `src/lib/operatingPlan.ts` 65–71 | 只重產 fixedCost id，未保留新舊對照 | 需建對照表並 remap |
| `normalizeOperatingPlan(raw: unknown): OperatingPlan` | `operatingPlan.ts` 26–62；呼叫點 `projectStore.ts` 160、`use-project-workspace.ts` 100 | 只補 revenue、fixedCosts、variableCosts | 加人力欄位正規化 |
| 複製入口一：列表 | `projects.index.tsx` 195–201 | `duplicateProjectBundle(b)` → `commitProject({ ...copy, version: 0 }, 0)` | 需處理中止 |
| 複製入口二：`saveAsCopy` | `use-project-workspace.ts` 171–183；按鈕 `projects.$projectId.tsx` 256 | `duplicateProjectBundle({ ...cur, version: 0 })`（174）→ `commitProject`（175）→ 成功後才 `queue.discard`、`deleteDraft` | 需處理中止 |
| 複製入口總數 | 全 `src`（不含測試）搜尋 `duplicateProjectBundle` | 僅上述兩處呼叫 | 兩處都走同一函式，已確認 |
| `removeCategory` | `src/components/workspace/ExpenseModulePanel.tsx` 182–187 | 186 行 `items: b.items.filter((i) => i.expenseCategoryId !== cat.id)`：**仍會連帶刪除明細** | 必須移除此行為 |
| 分類刪除確認 | `ExpenseModulePanel.tsx` 270–278 | 只對 `!cat.isSystem` 顯示；`window.confirm("刪除分類「…」及其 N 筆明細？")` | 改為未使用才可刪 |
| 明細引用分類 | `types/budget.ts` 68 `expenseCategoryId: string`；`ExpenseModulePanel.tsx` 83–87、135 | 以 id 引用；畫面只列出 `moduleCats` 內分類的明細 | 停用分類須留在清單內 |
| 自訂分類改名 | `ExpenseModulePanel.tsx` 全檔搜尋 | 只有新增（324–343）與刪除，無改名 | Phase 2 新增 |
| `calculateProjectBudget(params: { settings; categories; items; fundingSources }): BudgetSummaryResult` | `src/engine/budgetCalculator.ts` 152–157 | 小計由 `items` 逐筆計算（162 起）；`categories` 只在 332–335 建名稱對照，344–349 找不到時名稱為「未分類項目」 | 不改；金額不依賴分類是否停用 |
| 引擎呼叫點 | `use-project-workspace.ts` 186–189（分類合併）、195–201 | 傳入全部系統分類加自訂分類 | 停用清單不傳入引擎 |
| 停用後名稱與小計 | 模組頁 `ExpenseModulePanel.tsx` 251、258；總覽 `OverviewPlaceholder.tsx` 551–553、740 | 皆取自 `budget.byCategory` 與分類名稱 | 停用分類仍在 `categories`，名稱與小計不變 |
| `calculateOperatingSummary(params: { operatingPlan: OperatingPlan; workingCapital: OperatingWorkingCapitalInput }): OperatingSummaryResult` | `src/engine/operatingCalculator.ts` 118–121 | 122 行只解構 `revenue, fixedCosts, variableCosts`；132–137 要求至少一筆且每筆有名稱與有效金額，再 `sumDecimals` | 不改；傳入衍生計畫即可 |
| 草稿復原 | `use-project-workspace.ts` 97–101 | 只正規化 settings、operatingPlan | 補停用清單正規化 |

尚未確認：`src/test/app-routing.test.tsx` 未全文讀取（僅確認沒有畫面文字查詢）；`OverviewPlaceholder.tsx` 只讀取營運分析與分類列段落。Build 前各做一次唯讀確認。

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

### 正規化（只保證形狀）
- `disabledCategoryIds`：非陣列 → `[]`；只留字串並去重。
- `staffingPlans`：非陣列 → `[]`；超過 3 組不截斷，UI 禁止再新增。
- `headcount`：欄位缺少或不是有限數 → `null`，**不補 0**；有限數原樣保留（負數、小數交由驗證判為 incomplete）。
- `monthlyWagePerPerson`：非有限數 → `null`。
- `replacedFixedCostIds`：只留字串，不去重、不剔除不存在的 ID。
- `adoptedStaffingPlanId`：非空字串原樣保留；其餘 → `null`。不因方案異常改為 null。
- `hasReplacementReferenceError`：非 `true` → `false`；讀取時不自動設定或清除。

### 複製
全部在記憶體內完成對照與驗證，之後才呼叫 `commitProject`。
1. fixedCost 逐筆產新 id，建 `舊 → 新`。
2. 方案、職務逐筆產新 id，建方案 `舊 → 新`。
3. 替代 ID：能唯一對應者換成新 id；對應不到或不唯一者不寫入複本，該方案 `hasReplacementReferenceError = true`；全數對應成功為 `false`。
4. 採用 ID：
   - 來源為 `null` → 複本 `null`。
   - 來源非 `null` → 必須在來源 `staffingPlans` 找到**恰好一筆**，並對應到唯一新 id。
   - 找不到、來源方案 ID 重複、對照缺失或不唯一 → `duplicateProjectBundle` 丟出 `ProjectDuplicationError`，整份複製中止。不設 null、不留舊 ID、不產生部分複本。
5. 採用方案本身可對應但含失效替代 ID：複製成功，旗標為 true，複本 Dashboard 顯示異常，不回退原始數字。
6. 兩個入口的失敗處理：
   - 列表：捕捉錯誤、顯示訊息，不呼叫 `commitProject`。
   - `saveAsCopy`：捕捉錯誤、加入提示並回傳 `null`；不呼叫 `commitProject`、`queue.discard`、`deleteDraft`，原專案的待存修改與草稿保留。
   - 結果：無 project 紀錄、無 index 項目、無草稿。
7. `disabledCategoryIds`：自訂分類走 `catMap`，系統分類原樣，對應不到的自訂 id 丟棄。

## 4. 驗證、採用、取消採用
### 人數與薪酬
- `headcount`：`null` 尚未填寫；`0` 明確不聘用；正整數為聘用人數。
- `incomplete`：方案名稱空白；沒有職務；職務名稱空白；`headcount` 為 null、負數、非整數或非有限數；`headcount > 0` 且薪酬為 null；薪酬為負或非有限數。
- `headcount = 0` 時薪酬可為 null，該列計 0、不警示。
- `zero_wage_warning`：無不完整，且有 `headcount > 0` 而薪酬明確為 0；可計算並顯示警示。
- 同時不完整與零薪酬：主狀態 `incomplete`，另保留 `hasZeroWageWarning`。
- 清空人數欄即保存 `null`，重新載入顯示空白；輸入 0 重新載入顯示 0。

### 替代項目（獨立的 `replacementErrors`）
- 空陣列一律合法。
- 有 ID 才檢查：不屬於本專案 `fixedCosts`、重複、金額 null／非有限／負數、扣除後 < 0、旗標為 true。
- 以 ID 精確比對，不用名稱；不使用 `Math.max(0, …)`。
- 可計算可採用 = 主狀態非 `incomplete` 且無 `replacementErrors`。

### 衍生計算
- 薪酬用既有匯出的 `multiplyDecimal`、`sumDecimals`、`subtractDecimals`。
- 衍生計畫 = 未被取代的原固定成本 + 一筆方案薪酬合成項目；原 `fixedCosts` 不寫入。
- 每方案以相同營收、看診量、變動成本呼叫 `calculateOperatingSummary()`。
- 比較表：原固定成本、扣除替代項目、加入方案薪酬、調整後固定成本、薪酬總額、總人數、營運損益、損益兩平看診人次；不含週轉金支撐月數；附「未反映人力變動可能造成的營收變化」提示。

### 採用狀態
```text
none     未採用                   Dashboard 用原始結果
ok       採用方案可計算            Dashboard 用衍生結果
invalid  採用方案不完整或替代異常   不顯示營運數字，顯示原因與「取消採用」
missing  ID 找不到方案             同 invalid
```
- 只有「採用」「取消採用」與複製對照會寫 `adoptedStaffingPlanId`。
- 已採用方案不可刪除，須先取消採用。
- 旗標清除：使用者按「已重新檢查替代項目」且清單全數通過驗證，同一次 `update()` 設為 `false`。
- 刪除被引用的固定成本：不連動改方案，方案立即顯示異常。

## 5. 各階段檔案與資料流
執行順序固定：Phase 1 → 2 → 3 → 4 → 5，逐階段驗收。

### Phase 1 建立專案簡化
資料流：表單 → `toInput` → `createProjectBundle` → `commitProject(b, 0)`。
- A 新增：`src/test/project-form-simplify.test.tsx`
- B 修改：
  - `src/components/projects/ProjectFormDialog.tsx`：新建只有診所名稱、科別；編輯為診所名稱、科別、狀態、縣市區域、備註
  - `src/lib/validation.ts`
  - `src/lib/projectStore.ts`：`NewProjectInput.projectName` 選填
  - `src/routes/projects.index.tsx`：主標改診所名稱；舊 `projectName` 不同時列副標；編輯只合併表單有的欄位
  - `src/routes/projects.$projectId.tsx`：側欄與標題
- C 既有測試調整：預計無。`src/test/phase1b-fixes.test.tsx` 35–40 以含 `projectName` 的 `base` 呼叫 `validateProjectForm`，期望值不變。
- D 不修改：
  - `src/types/budget.ts`：`projectName` 仍為必填字串
  - `src/components/workspace/BasicInfoPanel.tsx`：只編輯診所名稱
  - 其餘以 `createProjectBundle({ projectName: "P", … })` 建資料的測試檔（`projectStore`、`data-protection`、`contingency-settings`、`number-input`、`operating-*`、`overview-dashboard`、`workspace-budget-memo`）：選填欄位仍可傳入
  - `src/test/app-routing.test.tsx`：待唯讀確認

### Phase 2 分類停用
資料流：面板 → `categoryRules` 純函式 → `update()` → 自動儲存。引擎輸入不變。
- A 新增：`src/lib/categoryRules.ts`、`src/test/category-disable.test.tsx`
- B 修改：
  - `src/lib/projectStore.ts`：型別、建立預設 `[]`、`peek` 正規化、複製 remap
  - `src/hooks/use-project-workspace.ts`：草稿復原補正規化
  - `src/components/workspace/ExpenseModulePanel.tsx`：系統分類停用／啟用；自訂分類改名、停用、未使用才可刪；停用且有明細仍顯示明細與小計並標示已停用、不可新增與複製項目；停用且無明細收進「已停用分類」；`removeCategory` 不再動 `items`
- C 既有測試調整：預計無（測試中沒有 `ProjectBundle` 物件常值，也沒有分類刪除的測試）。
- D 不修改：
  - `src/engine/budgetCalculator.ts`、`src/lib/systemCategories.ts`
  - `src/components/workspace/OverviewPlaceholder.tsx`：分類列取自 `budget.byCategory`
  - `src/lib/projectDraftStore.ts`、`src/lib/autosave.ts`：bundle 整包保存

### Phase 3 人力方案模型、保存、複製、輸入畫面
資料流：面板 → `update()` → `operatingPlan.staffingPlans`；讀取經 `normalizeOperatingPlan`；複製經 `duplicateOperatingPlan`。
- A 新增：
  - `src/engine/staffingCalculator.ts`：職務薪酬、方案總額、狀態、替代驗證
  - `src/components/workspace/StaffingPlansPanel.tsx`：置於既有「營運資料」分頁下方
  - `src/test/staffing-model.test.ts`、`src/test/staffing-panel.test.tsx`
- B 修改：
  - `src/types/operatingPlan.ts`
  - `src/lib/operatingPlan.ts`：空白預設、正規化、複製對照、建立方案與職務
  - `src/lib/projectStore.ts`：`ProjectDuplicationError`、複製中止
  - `src/hooks/use-project-workspace.ts`：`staffing` 獨立 memo；`saveAsCopy` 失敗處理
  - `src/routes/projects.index.tsx`：複製失敗訊息
  - `src/routes/projects.$projectId.tsx`：掛載面板
- C 既有測試調整（只補兩個新欄位，斷言邏輯不改）：
  - `src/test/operating-plan.test.tsx`：`blank`（25）、`filled`（34）、126 行期望值
  - `src/test/operating-panel.test.tsx`：`completePlan`（53）
  - `src/test/overview-dashboard.test.tsx`：`completePlan`（108）
- D 不修改：
  - `src/engine/operatingCalculator.ts`：只解構三個欄位
  - `src/test/operating-calculator.test.ts`：以 `createEmptyOperatingPlan()` 建資料
  - `src/components/workspace/OperatingPlanPanel.tsx`：以展開方式更新，保留新欄位
  - `src/components/NumberInput.tsx`：清空已回傳 null

Phase 3 → 4 關卡：`headcount` 的 null 與 0 在純函式、正規化、畫面重新載入、複製四處測試全數通過後，才開始 Phase 4。

### Phase 4 衍生計算、比較、採用、Dashboard
資料流：hook memo → `staffingCalculator` 建衍生計畫 → `calculateOperatingSummary` → `staffing.effectiveOperating`（invalid／missing 為 null）→ 面板與總覽。
- A 新增：`src/test/staffing-calculator.test.ts`、`src/test/staffing-dashboard.test.tsx`
- B 修改：
  - `src/engine/staffingCalculator.ts`：衍生計畫、逐方案結果、採用狀態
  - `src/hooks/use-project-workspace.ts`
  - `src/components/workspace/StaffingPlansPanel.tsx`：比較表、採用／取消採用、已重新檢查
  - `src/components/workspace/OverviewPlaceholder.tsx`：營運分析改讀採用後結果；異常區塊與「取消採用」
- C 既有測試調整：`src/test/overview-dashboard.test.tsx` 預計不需改（未採用時結果相同）；待 Build 時以測試結果確認。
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
| `src/engine/staffingCalculator.ts`、`StaffingPlansPanel.tsx` | 3 新增、4 修改 |
| `src/test/overview-dashboard.test.tsx` | 3（欄位補齊）、4（待確認） |
- 依賴：Phase 4 依賴 Phase 3 的型別與驗證；Phase 3 的複製依賴 Phase 2 的 `disabledCategoryIds` remap 已在同一函式內。
- 測試樣板：所有測試都用真實 `useProjectWorkspaceState`，沒有 Workspace mock；`OperatingPlan` 物件常值僅上列三檔。

## 6. 測試矩陣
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
| R01 | 替代陣列為空 | 合法；調整後 = 原固定成本 + 薪酬 |
| R02–R07 | 替代 ID 不存在／重複／跨專案／金額 null／負值／溢扣 | 各自列錯，不可計算與採用 |
| R08 | 固定 600,000、取代 200,000、薪酬 250,000 | 調整後 650,000 |
| R09 | 計算前後的原 `fixedCosts` | 深度相等 |
| A01 | 採用後改成不完整 | ID 保留；Dashboard 顯示異常與取消採用，無原始數字 |
| A02 | 取消採用 | ID 為 null，恢復原始結果 |
| A03 | 補齊方案 | 恢復採用結果 |
| A04 | 重新載入與草稿復原 | 採用 ID 不變 |
| D01 | 正常複製已採用方案 | 採用 ID 指向新方案；所有 ID 全新；序列化後不含任何舊 ID |
| D02 | 來源採用 ID 找不到方案 | 丟錯；localStorage 無新專案鍵、index 筆數不變、無草稿 |
| D03 | 來源方案 ID 重複且被採用 | 同 D02 |
| D04 | `saveAsCopy` 遇 D02 | 回傳 null；原專案待存修改與草稿仍在 |
| D05 | 替代 ID 正常 | 全數換成新 fixedCost id，旗標 false |
| D06 | 替代 ID 失效 | 複本不含該 ID，旗標 true，方案異常；重新檢查後解除 |
| D07 | 修改複本 | 來源不變 |
| C01 | 停用已使用分類 | 明細仍在；A/S/B/C 與分類小計逐項相等 |
| C02 | 已使用自訂分類 | 無刪除；明細筆數不變 |
| C03 | 未使用自訂分類刪除 | 分類移除，items 不變 |
| C04 | 系統分類 | 無刪除；停用不影響其他專案 |
| C05 | 舊 bundle、舊草稿 | 新欄位正規化，版本不變 |
| P01 | 新建只填診所與科別 | `projectName` = 診所名稱 |
| P02 | 同名診所建兩次 | 兩個 ID，互不覆蓋 |
| P03 | 舊專案編輯 | 專案名稱、案號、顧問原值保留 |

## 7. 各階段驗收
- 共通：既有測試全數 PASS 加本階段新測試；型別檢查、lint 0／0、build PASS；只動該階段清單內檔案；完成後停止。
- 手動：
  - Phase 1：新建表單只有兩欄；舊專案卡片可辨識；同名診所並存。
  - Phase 2：停用後明細與總覽金額不變；已使用自訂分類無刪除。
  - Phase 3：第 3 組後不能再新增；人數空白與 0 重新載入後不同；複製互不影響。
  - Phase 4：比較表四個固定成本數字可人工核對；採用、弄壞、取消採用、修復。
  - Phase 5：桌面與手機寬度各走一次完整流程。

## 8. Credits
無法可靠估算，標示為未知。實績參考：營運輸入畫面約 6.5、Dashboard 營運整合約 6.0、預備金小修約 4.7。

## 9. 不修改清單與待批准事項
不修改：`src/types/budget.ts`、`src/engine/budgetCalculator.ts`、`src/engine/operatingCalculator.ts`、`src/components/NumberInput.tsx`、`src/lib/autosave.ts`、`src/lib/projectDraftStore.ts`、Web Locks 與 `commitProject`／`deleteProjectLocked` 邏輯、`AGENTS.md`、`src/components/workspace/BasicInfoPanel.tsx`、`src/lib/systemCategories.ts`、`package.json`、lockfile。目前沒有任何一個非改不可。

待批准：
1. Phase 3 對三個既有測試檔只補 `staffingPlans: []`、`adoptedStaffingPlanId: null`。
2. 編輯對話框保留縣市區域與備註（新建不顯示）。
3. `AGENTS.md` 不更新；是否記入人力方案規則由使用者另行指示。
