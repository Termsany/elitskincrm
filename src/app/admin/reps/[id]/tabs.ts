/** The rep profile's tabs; those marked owner are the owner's only. */
export const TABS = [
  { key: "overview", label: "نظرة" }, { key: "visits", label: "الزيارات" }, { key: "plans", label: "الخطط" },
  { key: "report", label: "التقرير الشهري" }, { key: "coaching", label: "التطوير" }, { key: "custody", label: "العهدة", owner: true }, { key: "account", label: "الحساب والموارد البشرية", owner: true },
] as const;
export type Tab = typeof TABS[number]["key"];
