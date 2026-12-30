"use client";
import { setUrlParam } from "@/lib/url-state";
import { useEffect, useState } from "react";
import { Icon } from "@/components/Icon";
import RepView from "./RepView";
import TeamTab from "./TeamTab";
import ProductsTab from "./ProductsTab";
import GoalsTab from "./GoalsTab";
import LinksTab from "./LinksTab";
import GrowthTab from "./GrowthTab";
import DoctorsTab from "./DoctorsTab";
import CompetitorsTab from "./CompetitorsTab";

type Tab = "team" | "products" | "growth" | "doctors" | "competitors" | "goals" | "links";
const TABS: Array<[Tab, string, string]> = [["team", "الفريق", "reps"], ["products", "الأصناف", "products"], ["growth", "النمو", "sales"], ["doctors", "الأطباء", "doctors"], ["competitors", "المنافسون", "flag"], ["goals", "الأهداف", "trophy"], ["links", "الربط", "settings"]];
// old deep links (/sales?tab=settings, /daftra-sales?tab=targets…) land on the nearest tab
const OLD: Record<string, Tab> = { settings: "links", items: "links", catalog: "links", targets: "goals", plan: "goals", sales: "team", overview: "team", workspace: "team", approvals: "team" };

/** The sales page. A rep gets his own view; the owner and the sales manager (read-only) get the team tabs. */
export default function SalesApp({ role, owner, today }: { role: "rep" | "admin"; owner: boolean; today: string }) {
  const [tab, setTab] = useState<Tab>("team");
  const [rep, setRep] = useState<{ id: string; name: string } | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("tab") || "";
    const pick = (TABS.some(t => t[0] === q) ? q as Tab : OLD[q]) || null;
    if (pick) { setTab(pick); return; }
    try { const t = sessionStorage.getItem("sales-tab"); if (TABS.some(x => x[0] === t)) setTab(t as Tab); } catch { /* ignore */ }
  }, []);
  if (role === "rep") return <RepView today={today} />;
  const go = (t: Tab) => { setTab(t); setRep(null); setUrlParam("tab", t, ["view"]); try { sessionStorage.setItem("sales-tab", t); } catch { /* ignore */ } };
  return <div className="mt-3 space-y-3">
    <div className="es-tabs max-w-full">{TABS.map(([id, label, icon]) => <button key={id} type="button" aria-pressed={tab === id} onClick={() => go(id)} className="es-tabpill !h-10"><Icon name={icon} size={16} />{label}</button>)}</div>
    {!owner && tab !== "competitors" && <div className="text-[11.5px] text-[var(--muted)]">عرض فقط — الأهداف والربط يحددها المالك.</div>}
    {tab === "team" && (rep ? <RepView rep={rep} today={today} owner={owner} onBack={() => setRep(null)} /> : <TeamTab today={today} owner={owner} onOpen={setRep} />)}
    {tab === "products" && <ProductsTab today={today} />}
    {tab === "growth" && <GrowthTab today={today} />}
    {tab === "doctors" && <DoctorsTab today={today} />}
    {tab === "competitors" && <CompetitorsTab owner={owner} />}
    {tab === "goals" && <GoalsTab today={today} />}
    {tab === "links" && <LinksTab today={today} owner={owner} />}
  </div>;
}
