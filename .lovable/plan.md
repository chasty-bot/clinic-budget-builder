# Clinic Builder V1.1 完整執行計畫（僅規劃，未 Build）

## 1. 基準與已確認證據
- `git rev-parse HEAD` = `f57a71fd2af0c5bcafa3c8a2f0e820af76323812`，`origin/main` 同 SHA，`git status --short` 為空。與指定基準一致。
- 本機工作分支名為 `edit/ast-6ANLXD3R`（不是 `main`），但指向同一 commit；未同步、未重設。
- 本輪未執行測試、型別檢查、lint、build；「105 項 PASS」為上一輪紀錄，本輪未重跑。
- 本輪唯一寫入是這份計畫檔（Plan Mode 的呈現載體），平台可能將它記為一筆計畫 commit（前例 `6f2095b`）；程式碼、測試、設定零異動。
- 已讀取：`projectStore.ts`、`operatingPlan.ts`、`types/operatingPlan.ts`、`use-project-workspace.ts`、`ProjectFormDialog.tsx`、`projects.index.tsx`、`validation.ts`、`ExpenseModulePanel.tsx`（分類段）、`operatingCalculator.ts`（簽名與固定成本段）、`projects.$projectId.tsx`（標題與分頁段）。
- 已證實現況：
  - `removeCategory`（ExpenseModulePanel 182–187）同時過濾 `items`，即連帶刪除明細。
  - 自訂分類目前沒有改名功能。
  - `validateProjectForm` 要求 `projectName`；列表卡片、工作區側欄與標題、刪除確認皆以 `projectName` 為主標。
  - `duplicateOperatingPlan` 只重產 fixedCost id；`calculateOperatingSummary` 只讀 `revenue / fixedCosts / variableCosts`。
  - 草稿復原（hook 97–101）只正規化 `settings` 與 `operatingPlan`。

## 2. 資料模型（最小必要性已驗證）
```text
ProjectBundle      + disabledCategoryIds: string[]
OperatingPlan      + staffingPlans: StaffingPlan[]
                   + adoptedStaffingPlanId: string | null
StaffingPlan       id, name, roles: StaffingRole[], replacedFixedCostIds: string[],
                   hasReplacementReferenceError: boolean
StaffingRole       id, name, headcount: number, monthlyWagePerPerson: number | null
```
- 不新增其他欄位；狀態、薪酬合計、調整後固定成本皆即時計算，不持久化。`schemaVersion` 維持 1，讀取時正規化、不回寫。
- `hasReplacementReferenceError` 必要：規格禁止保留舊 ID，也禁止靜默移除，布林旗標是唯一不靠「殘留失效 ID」就能留下痕跡的最小做法。
- `projectName` 型別不動（`types/budget.ts` 不改）；`NewProjectInput.projectName` 改為選填，未給時以 `clinicName` 初始化。

### 正規化（只保證形狀，不做業務判斷、不自動修復）
- `disabledCategoryIds`：非陣列 → `[]`；只留字串並去重。
- `staffingPlans`：非陣列 → `[]`；缺 id 以 `staffing-plan-<index>` 補；`name` 非字串 → `""`；`roles` 非陣列 → `[]`；`monthlyWagePerPerson` 非有限數 → `null`。超過 3 組不截斷（避免資料遺失），僅 UI 禁止再新增。
- `replacedFixedCostIds`：只留字串，**不去重、不剔除不存在的 ID**（交由驗證顯示異常）。
- `adoptedStaffingPlanId`：非空字串原樣保留（即使找不到方案）；其餘 → `null`。**不因方案不完整或找不到而改為 null**。
- `hasReplacementReferenceError`：非 `true` → `false`；讀取時不自動設定或清除。
- 套用點：`peek()`（正式資料）與 hook 草稿復原，兩處共用同一函式。

### 複製 remap（`duplicateOperatingPlan`）
1. 逐筆 fixedCost 產新 id，建 `oldId → newId`。
2. 逐方案產新 id，建方案 `oldId → newId`；逐職務產新 id。
3. `replacedFixedCostIds` 逐一查表：查到換新 id；查不到則不寫入新 bundle，並將該方案 `hasReplacementReferenceError` 設為 `true`。全數查到則為 `false`。
4. `adoptedStaffingPlanId` 查方案表換新 id。
5. `disabledCategoryIds`：自訂分類走既有 `catMap` 換新 id，系統分類 `sys-*` 原樣，查不到的自訂 id 丟棄。
- `saveAsCopy` 與列表「複製專案」皆呼叫 `duplicateProjectBundle`，自動涵蓋。

## 3. 驗證規則、採用與取消採用
### 方案狀態（純函式，即時計算）
- `incomplete`：方案名稱空白；沒有任何職務；職務名稱空白；人數不是非負整數；人數 > 0 且薪酬為 null；薪酬為負或非有限數。
- `zero_wage_warning`：無上述問題，且有職務人數 > 0 而薪酬明確為 0。
- `valid`：其餘。人數 0 的職務薪酬可為 null，計 0，不警示。
- 同時不完整與零薪酬：主狀態 `incomplete`，另以 `hasZeroWageWarning` 保留提醒。

### 替代項目驗證（與主狀態獨立的 `replacementErrors`）
- `replacedFixedCostIds = []` 一律合法，不產生任何錯誤。
- 有 ID 才檢查：不存在於本專案 `fixedCosts`（含跨專案 ID）、重複、對應金額為 null／非有限／負數、扣除後固定成本 < 0、`hasReplacementReferenceError === true`。
- 不使用 `Math.max(0, …)`；溢扣直接列為錯誤。
- 可計算可採用 = 主狀態不是 `incomplete` 且 `replacementErrors` 為空。

### 衍生計算
- 薪酬以既有匯出的 `multiplyDecimal`、`sumDecimals`、`subtractDecimals` 計算（只引用，不改 `budgetCalculator.ts`）。
- 衍生 OperatingPlan = 原計畫複本，`fixedCosts` = 未被取代項目 + 一筆合成項目（方案薪酬總額）。原 `bundle.operatingPlan.fixedCosts` 不被寫入。
- 每方案以相同 revenue、variableCosts、週轉金輸入呼叫既有 `calculateOperatingSummary()`。
- 比較表列：原固定成本、扣除替代項目、加入方案薪酬、調整後固定成本、薪酬總額、總人數、營運損益、損益兩平看診人次；不含週轉金支撐月數。固定提示：各方案使用相同營收、看診量與變動成本假設，未反映人力變動可能造成的營收變化。

### 採用狀態（workspace 提供）
```text
none     adoptedStaffingPlanId = null        Dashboard 用原始結果
ok       採用方案可計算                       Dashboard 用該方案衍生結果
invalid  採用方案不完整或替代異常              Dashboard 不顯示營運數字，顯示異常原因 + 「取消採用」
missing  ID 找不到對應方案                    同 invalid
```
- 只有三個動作會寫 `adoptedStaffingPlanId`：按「採用」（僅可計算方案）、按「取消採用」（設 null）、複製 remap。渲染、正規化、計算都不寫。
- 已採用的方案不可刪除，須先取消採用。
- `hasReplacementReferenceError` 清除條件：使用者在該方案按「已重新檢查替代項目」，且當下替代清單全數通過驗證，才在同一次 `update()` 設為 `false`。
- 在營運資料刪除被方案引用的固定成本：不連動改方案，該方案立即呈現「替代項目不存在」異常。

## 4. 分階段檔案清單與相依
相依順序：1 → 2 → 3 → 4 → 5；1 與 2 彼此獨立。所有寫入沿用 workspace `update()` 與 `commitProject`。

### Phase 1 建立專案簡化
- 修改 `ProjectFormDialog.tsx`：新建只顯示診所名稱、科別；編輯顯示診所名稱、科別、狀態、縣市區域、備註。舊專案的專案名稱、案號、顧問不顯示也不清空。
- 修改 `validation.ts`：`validateProjectForm` 只檢查診所名稱與科別。
- 修改 `projectStore.ts`：`NewProjectInput.projectName` 選填，預設取 `clinicName`。
- 修改 `projects.index.tsx`：卡片主標改診所名稱；舊 `projectName` 與診所名稱不同時列為副標（舊專案與複本仍可辨識）；編輯只合併表單有的欄位；搜尋條件不變。
- 修改 `projects.$projectId.tsx`：側欄與標題改用診所名稱。
- 新增 `src/test/project-form-simplify.test.tsx`。
- 複製行為不變：`projectName` 仍加「（複本）」，診所名稱不改。

### Phase 2 分類停用
- 新增 `src/lib/categoryRules.ts`：是否停用、使用筆數、停用／啟用、可否刪除、安全刪除（不動 items）、改名。
- 修改 `projectStore.ts`：`disabledCategoryIds`（型別、建立預設 `[]`、`peek` 正規化、複製 remap）。
- 修改 `use-project-workspace.ts`：草稿復原補正規化。預算 memo 依賴不變。
- 修改 `ExpenseModulePanel.tsx`：
  - 系統分類只有停用／重新啟用。
  - 自訂分類可改名、停用；未使用才顯示刪除，已使用只顯示停用。
  - 停用且有明細：照常顯示明細與小計，標示「已停用」，不提供新增與複製項目。
  - 停用且無明細：收進「已停用分類」區並可重新啟用。
  - `removeCategory` 不再過濾 `items`，並在 `update()` 內依最新 bundle 再檢查一次使用筆數。
- 新增 `src/test/category-disable.test.tsx`。
- `calculateProjectBudget` 的輸入仍是全部分類，A/S/B/C 不受停用影響。

### Phase 3 人力方案模型、保存、複製、輸入畫面
- 修改 `src/types/operatingPlan.ts`、`src/lib/operatingPlan.ts`（空白預設、正規化、複製 remap、新方案與新職務建立）。
- 新增 `src/engine/staffingCalculator.ts`：職務薪酬、方案總額、狀態、替代驗證（純函式）。
- 新增 `src/components/workspace/StaffingPlansPanel.tsx`：方案上限 3、名稱、職務列、人數、月薪、替代項目勾選、狀態與零薪酬提示。放在既有「營運資料」分頁下方，不新增分頁。
- 修改 `use-project-workspace.ts`（獨立 memo 提供 `staffing`，`operating` 維持原始結果不變）、`projects.$projectId.tsx`（分頁內掛載）。
- 新增 `src/test/staffing-model.test.ts`、`staffing-panel.test.tsx`。

### Phase 4 衍生計算、比較、採用、Dashboard
- 修改 `staffingCalculator.ts`（衍生計畫、逐方案結果、採用狀態）、`use-project-workspace.ts`（`staffing.effectiveOperating`，invalid／missing 時為 null）。
- 修改 `StaffingPlansPanel.tsx`：比較表、採用／取消採用、已重新檢查按鈕。
- 修改 `OverviewPlaceholder.tsx`：營運分析改讀採用後結果，顯示採用方案名稱；異常時顯示原因與「取消採用」。開辦預算區不動。
- 新增 `src/test/staffing-calculator.test.ts`、`staffing-dashboard.test.tsx`。

### Phase 5 回歸
- 不改產品程式；全套 Vitest、型別檢查、lint、build，加瀏覽器實機走查。

## 5. 風險、邊界與測試矩陣
| 編號 | 情境 | 預期 |
|---|---|---|
| S01 | 人數 2、薪酬空白 | incomplete，無財務結果，不可採用 |
| S02 | 人數 2、薪酬 0 | zero_wage_warning，可計算，顯示警示 |
| S03 | 同時 S01 與 S02 | incomplete 且保留零薪酬提醒 |
| S04 | 人數 0、薪酬空白 | 該列合法，計 0 |
| S05 | 替代陣列為空 | 合法；調整後 = 原固定成本 + 薪酬 |
| S06–S11 | 替代 ID 不存在／重複／跨專案／金額 null／負值／溢扣 | 各自列錯，不可計算、不可採用，不以 0 遮蓋 |
| S12 | 例：固定 600,000、取代 200,000、薪酬 250,000 | 調整後 650,000，其餘結果等於直接呼叫既有引擎 |
| S13 | 原 `fixedCosts` 在方案計算前後 | 深度相等 |
| A01 | 採用後改成不完整 | ID 保留，Dashboard 顯示異常與取消採用，不出現原始數字 |
| A02 | 按取消採用 | ID 為 null，恢復原始結果 |
| A03 | 補齊方案 | 自動恢復採用結果 |
| A04 | 重新載入與草稿復原後 | 採用 ID 不變 |
| D01 | 正常複製 | 專案、方案、職務、固定成本 ID 全新；替代與採用正確 remap；旗標 false；新 bundle 序列化後不含任何舊 ID |
| D02 | 來源含失效替代 ID | 新 bundle 不含該 ID，旗標 true，方案異常；按已重新檢查後解除 |
| D03 | 修改複本 | 來源不變 |
| C01 | 停用已使用分類 | 明細仍在，A/S/B/C 與停用前逐項相等 |
| C02 | 已使用自訂分類 | 無刪除，只能停用；明細筆數不變 |
| C03 | 未使用自訂分類刪除 | 分類移除，items 不變 |
| C04 | 系統分類 | 無刪除；停用只影響本專案 |
| C05 | 舊 bundle 與舊草稿無新欄位 | 正規化為 `[]`／`null`／`false`，版本不變 |
| P01 | 新建只填診所與科別 | `projectName` = 診所名稱 |
| P02 | 同名診所建兩次 | 兩個不同 ID，互不覆蓋 |
| P03 | 舊專案編輯後 | 專案名稱、案號、顧問原值保留 |

主要風險：`OperatingPlan` 新增必填欄位會使既有測試的物件常值需補欄位；Dashboard 改讀採用後結果可能影響既有 TC01–TC09；`ExpenseModulePanel.tsx` 改動面較大。

## 6. 各階段驗收
- 每階段共通：既有測試全數 PASS 加本階段新測試、型別檢查、lint 0／0、build PASS；只動該階段清單內檔案；完成後停止等待驗收。
- 手動驗收建議：
  - Phase 1：新建表單只有兩欄；舊專案卡片仍可辨識；同名診所並存。
  - Phase 2：停用後明細與總覽金額不變；重新啟用可再新增；已使用自訂分類沒有刪除。
  - Phase 3：建到第 3 組後無法再新增；空白薪酬與 0 薪酬提示不同；複製後兩專案互不影響。
  - Phase 4：比較表四個固定成本欄位數字可人工核對；採用、弄壞、取消採用、修復四步驟。
  - Phase 5：桌面與手機寬度各走一次完整流程。

## 7. Credits
無法可靠估算，標示為未知。僅有的實績參考：營運輸入畫面約 6.5、Dashboard 營運整合約 6.0、預備金小修約 4.7。Phase 3、4 範圍大於上述各次。

## 8. 不修改清單與需另行批准事項
不修改：`types/budget.ts`、`budgetCalculator.ts`、`operatingCalculator.ts`、`NumberInput.tsx`、`autosave.ts`、`projectDraftStore.ts`、Web Locks 與 `commitProject`／`deleteProjectLocked` 邏輯、`AGENTS.md`、`BasicInfoPanel.tsx`、`systemCategories.ts`、`package.json`、lockfile。目前判斷沒有任何一個非改不可。

需批准或裁決：
1. 既有測試僅做欄位補齊：`operating-plan.test.tsx`、`operating-panel.test.tsx`、`overview-dashboard.test.tsx` 的 OperatingPlan 常值與空白預設期望值加入 `staffingPlans: []`、`adoptedStaffingPlanId: null`；斷言邏輯不改。
2. 人數欄空白：規格為 `headcount: number`。計畫採「空白不寫入，保留上一個有效值並顯示錯誤」（沿用基本資料既有規則）；損壞資料中的非數字人數會被判為 incomplete。若希望空白可保存，需改為 `number | null`。
3. 複製時來源的採用 ID 找不到對應方案（僅損壞資料會發生）：計畫為複本設 null。若要保留痕跡需再加欄位，計畫不加。
4. 編輯對話框保留縣市區域與備註（新建不顯示）。
5. `AGENTS.md` 不更新；人力方案規則是否記入，由使用者另行指示。
