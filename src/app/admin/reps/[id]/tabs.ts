/** The rep profile's tabs; those marked owner are the owner's only and sit under «إدارة». */
export const TABS = [
  { key: "overview", label: "الملف" }, { key: "visits", label: "الزيارات" }, { key: "plans", label: "الخطط" },
  { key: "report", label: "التقرير الشهري" }, { key: "coaching", label: "التطوير" }, { key: "custody", label: "العهدة", owner: true }, { key: "account", label: "الحساب والموارد البشرية", owner: true },
] as const;
export type Tab = typeof TABS[number]["key"];

/** The tab to open: the one asked for when this viewer may open it, else «الملف». */
export const pickTab = (asked: string | undefined, owner: boolean): Tab =>
  TABS.find(t => t.key === asked && (owner || !("owner" in t)))?.key ?? "overview";
