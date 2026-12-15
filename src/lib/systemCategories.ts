import type { ExpenseCategory, FundingNature, KnownModuleGroup } from "@/types/budget";

// Mirrors supabase/seed_categories.sql. System categories are shared and never copied per project.
const SEED: Array<[KnownModuleGroup, string, string, FundingNature, number]> = [
  ["M3_space", "M3_DEPOSIT", "租賃押金", "deposit", 10],
  ["M3_space", "M3_PREPAID_RENT", "預付租金", "prepaid", 20],
  ["M3_space", "M3_DESIGN_FEE", "設計費", "one_time", 30],
  ["M3_space", "M3_RENOVATION", "裝潢工程", "one_time", 40],
  ["M3_space", "M3_PARTITION", "隔間工程", "one_time", 50],
  ["M3_space", "M3_PLUMBING_ELEC", "水電工程", "one_time", 60],
  ["M3_space", "M3_FIRE_SAFETY", "消防及相關工程", "one_time", 70],
  ["M3_space", "M3_HVAC", "空調工程", "one_time", 80],
  ["M3_space", "M3_SIGNAGE", "招牌及外觀", "one_time", 90],
  ["M3_space", "M3_SPACE_OTHER", "其他場地費用", "one_time", 100],
  ["M4_equipment", "M4_EXAM_EQUIP", "診療設備", "one_time", 10],
  ["M4_equipment", "M4_DIAGNOSTIC_EQUIP", "檢查設備", "one_time", 20],
  ["M4_equipment", "M4_TREATMENT_EQUIP", "治療設備", "one_time", 30],
  ["M4_equipment", "M4_CLINIC_FURNITURE", "診療家具", "one_time", 40],
  ["M4_equipment", "M4_WAITING_FURNITURE", "候診區家具", "one_time", 50],
  ["M4_equipment", "M4_OFFICE_FURNITURE", "櫃台及辦公家具", "one_time", 60],
  ["M4_equipment", "M4_STERILIZATION", "消毒設備", "one_time", 70],
  ["M4_equipment", "M4_EQUIP_OTHER", "其他設備", "one_time", 80],
  ["M5_admin", "M5_INCORPORATION", "公司或診所設立相關費用", "one_time", 10],
  ["M5_admin", "M5_ADMIN_PERMIT", "行政申請費用", "one_time", 20],
  ["M5_admin", "M5_IT_HARDWARE", "電腦及資訊設備", "one_time", 30],
  ["M5_admin", "M5_NETWORK_PHONE", "網路及電話設備", "one_time", 40],
  ["M5_admin", "M5_HIS_SYSTEM", "診所資訊系統", "one_time", 50],
  ["M5_admin", "M5_EMR_EQUIP", "電子病歷相關設備", "one_time", 60],
  ["M5_admin", "M5_PRINTER_OFFICE", "印表機及事務設備", "one_time", 70],
  ["M5_admin", "M5_ADMIN_OTHER", "其他行政費用", "one_time", 80],
  ["M6_pre_opening", "M6_INIT_DRUGS", "初期藥品備貨", "initial_inventory", 10],
  ["M6_pre_opening", "M6_INIT_MED_SUPPLIES", "初期醫療耗材", "initial_inventory", 20],
  ["M6_pre_opening", "M6_OFFICE_SUPPLIES", "一般辦公耗材", "one_time", 30],
  ["M6_pre_opening", "M6_RECRUITMENT", "員工招募費用", "one_time", 40],
  ["M6_pre_opening", "M6_TRAINING", "教育訓練費用", "one_time", 50],
  ["M6_pre_opening", "M6_OPENING_MARKETING", "開幕行銷", "one_time", 60],
  ["M6_pre_opening", "M6_OPENING_EVENT", "開幕活動", "one_time", 70],
  ["M6_pre_opening", "M6_PREOPEN_OTHER", "其他初期準備費用", "one_time", 80],
];

export const SYSTEM_CATEGORIES: readonly ExpenseCategory[] = SEED.map(
  ([moduleGroup, code, name, defaultFundingNature, sortOrder]) => ({
    id: `sys-${code}`,
    clinicProjectId: null,
    moduleGroup,
    code,
    name,
    defaultFundingNature,
    sortOrder,
    isSystem: true,
  }),
);

export const EXPENSE_MODULES: ReadonlyArray<{
  group: KnownModuleGroup;
  label: string;
  short: string;
}> = [
  { group: "M3_space", label: "場地與裝潢", short: "M3" },
  { group: "M4_equipment", label: "醫療設備與家具", short: "M4" },
  { group: "M5_admin", label: "行政及資訊", short: "M5" },
  { group: "M6_pre_opening", label: "初期營運準備", short: "M6" },
];
