# Clinic Budget Builder

請為「Clinic Builder — Phase 1：診所開辦成本估算器」建置 **Phase 1B（互動式專案與預算編列介面）**。
技術棧：React + TypeScript + Tailwind CSS + shadcn/ui + lucide-react。

（附件 clinic-builder-phase1-lovable.zip 內含 `src/types/budget.ts`、`src/engine/budgetCalculator.ts`、`clinic_builder_phase1b_plan.md`、`supabase/seed_categories.sql`、`supabase/migrations/0001_phase1_mvp_schema.sql`。）

## 一、核心限制（務必遵守）
1. 請直接使用我提供的 `src/types/budget.ts` 與 `src/engine/budgetCalculator.ts`，所有金額計算（單筆小計、模組小計、週轉金、預備金、完成度、驗證警示）一律透過呼叫 `calculateProjectBudget()` 取得，**嚴禁在任何 React 元件內自行寫 `quantity * unitPrice` 或 `.reduce()` 計算金額**。
2. **不要實作 Phase 1C 開辦預算總覽儀表板與圖表**（總覽分頁請先顯示「Phase 1C 開辦預算總覽將於下一階段啟用」的預留頁面即可）。
3. **不要連接 Supabase 或實作 PDF／列印報告**（本階段使用 `localStorage` 透過 `ProjectRepository` 介面進行資料暫存）。

## 二、頁面與功能需求
1. **`/projects` 專案列表頁（Module 1）**：
   - 支援搜尋（專案名稱／診所名稱／案號）、狀態篩選（planning / in_progress / completed / archived）。
   - 支援新增專案（僅於新建初始化時預設 `reserveMonths: 3`、`contingencyType: 'percent'`、`contingencyValue: 10`、`contingencyBase: 'indicator_a_one_time'`，不得覆蓋既有專案使用者修改值）。
   - 支援編輯專案資訊、複製專案（依 UUID 重映規則深拷貝專案設定、自訂分類、明細與資金來源；**系統預設分類 `isSystem=true` 不得複製**）、封存及刪除（含確認對話框，永久刪除時同步清理 `localStorage` 對應 Key）。
2. **`/projects/:projectId` 預算工作區**：
   - 桌機版左側固定導覽（240px）、平板版頂部可捲動分頁列；頂部顯示自動儲存狀態（已儲存／儲存中／儲存失敗）。
   - **基本資料頁（Module 2）**：診所名稱、科別（ComboBox：支援從 `COMMON_SPECIALTY_TEMPLATES` 選取，也必須支援自由輸入自訂科別）、縣市區域、預計坪數、預計開業日、診間數、員工人數、規模、備註。
   - **費用編列頁（M3 場地與裝潢 / M4 醫療設備與家具 / M5 行政及資訊 / M6 初期營運準備）**：
     - 頂部顯示該模組名稱、資料欄位填寫完整度（純欄位檢查：`itemName`、分類、`unit`、`quantity > 0`、`unitPrice !== null`，允許 0 元贈品／免費項目；`unitPrice === null` 標示「待補單價」）、有金額項目數（沿用 `budgetSummary.byModule` 之 `filledCount / itemCount`）與模組小計（`subtotal`），並與報價狀態徽章（沿用 `quoteStatus` / `quoteBreakdown`）分開呈現。
     - 依 `ExpenseCategory` 顯示可展開的分類折疊卡片，支援「新增自訂分類」。
     - 每筆 `BudgetItem` 支援行內編輯：項目名稱、資金性質（`fundingNature`）、報價狀態（`quoteStatus`）、數量、單位、單價、唯讀小計、備註；支援上移／下移排序（調整 `sortOrder`）、複製、刪除。
     - M4 額外提供抽屜或彈窗編輯：品牌（`brand`）、型號（`model`）、規格（`spec`）、供應商（`supplier`）。
   - **週轉金與預備金頁（Module 7）**：
     - 設定 `monthlyWorkingCapital`、`reserveMonths`、`otherUnclassifiedFunds`，唯讀顯示 `workingCapitalTotal`（標註不計入指標 A/B）。
     - 預備金支援切換「百分比（`percent`）」與「固定金額（`fixed`）」，並明確標示「計算基礎：指標 A（一次性開辦支出）」。
     - 資金來源管理（`FundingSource`：自有資金／銀行借款／其他投資），標註「借款與自有資金不會減少開辦成本」。

## 三、UI/UX、LocalStorage 保護與防呆
- 醫療財務顧問專業風格（醫療藍＋冷灰背景＋純白卡片），金額使用 `tabular-nums` 與 `NT$` 千分位格式。
- `localStorage` 採分專案 Key 隔離（`clinic_builder:v1:projects_index` 與 `clinic_builder:v1:project:${projectId}`，含 `schemaVersion: 1`）、`400ms` debounce 自動儲存、`try/catch` 損壞資料備份降級與 `QuotaExceededError` 空間不足提示。
- 將 `budgetSummary.validationIssues` 對應顯示於欄位旁或頂部警示條；空白／零值不得產生 `NaN`。
- 兼顧桌機（>=1280px）與平板（768px）響應式排版，無水平破版。

## 四、完成回報格式
請回報：1. 建立的頁面與元件清單；2. `calculateProjectBudget()` 整合位置；3. `localStorage` 暫存與雙斷點檢查結果。

This project was built with [Lovable](https://lovable.dev).

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/b4f3bcf0-09d3-41fe-b120-d5edbcb637f6).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```
