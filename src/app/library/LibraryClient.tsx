"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useToast } from "@/components/Toast";
import SignStudio, { AssetsManager } from "./SignStudio";
import { Thumb, fileUrl, saveFile, shortName, fmtDate, fmtSize, typeMeta, canSign, SRC_META, type LFile, type Asset } from "./ui";
import { Icon } from "@/components/Icon";
import { ACCENT_SM, AREA, DANGER_SM, Empty, FIELD, Head, LABEL, Note, OVERLAY, Pill, SEG, SEG_BTN, SHEET, SOFT_SM, TH, TONE, Track, type Tone } from "@/components/ui";
import { pdfjs } from "@/components/detailing/pdf";

type Count = { src: string; n: number; signed: number; mine: number; bytes: string };
type Folder = { folder: string; n: number };
type Coll = { key: string; label: string; icon: string; n: number };
type SignReq = { id: string; src: string; item_id: string; file_name: string; note: string; want: string; status: string; admin_note: string; created_at: string; decided_at: string | null; signed_file_id: string | null; requested_by: string; requested_by_name: string; decided_by_name: string | null; ref: string | null };
const WANT: Record<string, string> = { signature: "توقيع", stamp: "ختم", both: "توقيع وختم" };
const REQ_ST: Record<string, [string, Tone]> = { pending: ["قيد الانتظار", "warn"], signed: ["تم التوقيع", "ok"], rejected: ["مرفوض", "bad"], cancelled: ["ملغى", "mute"] };
type TrashItem = { id: string; src: string; item_id: string; name: string; mime: string; size_bytes: string; ctx: string; deleted_at: string; deleted_by_name: string; deleted_by: string; days_left: number; src_label: string };
const card = "rounded-[24px] bg-[var(--surface)]";
const ghost = SOFT_SM, primary = ACCENT_SM, danger = DANGER_SM, field = FIELD;
/** Side navigation row; the current one is tinted. */
const NAV = "flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-right text-[13.5px] font-medium text-[var(--ink-soft)] transition hover:bg-[var(--surface)] aria-[current=true]:bg-[var(--accent-soft)] aria-[current=true]:text-[var(--accent-text)]";

function useDevice() { const [w, setW] = useState(1400); useEffect(() => { const f = () => setW(window.innerWidth); f(); window.addEventListener("resize", f); return () => window.removeEventListener("resize", f); }, []); return w < 768 ? "phone" : w < 1200 ? "tablet" : "desktop"; }

function PdfPages({ f }: { f: LFile }) {
  const box = useRef<HTMLDivElement>(null); const [pages, setPages] = useState(0); const [limit, setLimit] = useState(4); const docRef = useRef<any>(null);
  useEffect(() => { let dead = false; pdfjs().then(m => m.getDocument({ url: fileUrl(f), withCredentials: true }).promise).then(d => { if (dead) { d.loadingTask.destroy(); return; } docRef.current = d; setPages(d.numPages); }).catch(() => setPages(-1)); return () => { dead = true; docRef.current?.loadingTask?.destroy?.(); docRef.current = null; }; }, [f.src, f.id]);
  useEffect(() => {
    const d = docRef.current; const el = box.current; if (!d || !el) return;
    const cs = el.querySelectorAll("canvas"); const W = el.clientWidth;
    cs.forEach(async (c, i) => { if (c.dataset.done) return; c.dataset.done = "1"; const p = await d.getPage(i + 1); const v0 = p.getViewport({ scale: 1 }); const dpr = Math.min(2, window.devicePixelRatio || 1); const vp = p.getViewport({ scale: (W / v0.width) * dpr }); c.width = vp.width; c.height = vp.height; c.style.width = "100%"; await p.render({ canvasContext: c.getContext("2d")!, viewport: vp, canvas: c }).promise; });
  }, [pages, limit]);
  if (pages === -1) return <div className="rounded-2xl bg-[var(--surface)] p-6 text-center text-sm text-[var(--muted)]">تعذر عرض المعاينة، احفظ الملف لفتحه</div>;
  return <div ref={box} className="space-y-2">{pages === 0 && <div className="es-shimmer h-64 rounded-2xl" />}
    {Array.from({ length: Math.min(pages, limit) }, (_, i) => <canvas key={i} className="w-full rounded-xl ring-1 ring-[var(--border)]" />)}
    {pages > limit && <button type="button" onClick={() => setLimit(l => l + 6)} className={`${ghost} w-full`}>عرض المزيد من الصفحات ({pages - limit} متبقية)</button>}
  </div>;
}

export default function LibraryClient({ isAdmin, userId, initialFile, initialView, initialFolder, initialQuery = "" }: { isAdmin: boolean; userId: string; initialFile?: string; initialView?: string; initialFolder?: string; initialQuery?: string }) {
  const toast = useToast(); const device = useDevice();
  const [files, setFiles] = useState<LFile[]>([]); const [counts, setCounts] = useState<Count[]>([]); const [folders, setFolders] = useState<Folder[]>([]);
  const [loading, setLoading] = useState(true);
  const [coll, setColl] = useState(initialView || (initialFolder ? `folder:${initialFolder}` : "all")); const [q, setQ] = useState(initialQuery); const [type, setType] = useState(""); const [sort, setSort] = useState("new");
  const [view, setView] = useState<"grid" | "list">("grid");
  const [sel, setSel] = useState<LFile | null>(null); const [detail, setDetail] = useState<any>(null);
  const [signing, setSigning] = useState<LFile | null>(null);
  const [upFiles, setUpFiles] = useState<File[]>([]); const [upFolder, setUpFolder] = useState("عام"); const [upVis, setUpVis] = useState<"team" | "private">("team"); const [upDesc, setUpDesc] = useState(""); const [progress, setProgress] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [assetsOpen, setAssetsOpen] = useState(false); const [assets, setAssets] = useState<Asset[]>([]); const [canStamp, setCanStamp] = useState(false);
  const [edit, setEdit] = useState<{ name: string; folder: string; description: string } | null>(null);
  const [selecting, setSelecting] = useState(false); const [picked, setPicked] = useState<Set<string>>(new Set());
  const [confirmDel, setConfirmDel] = useState<LFile[] | null>(null); const [deleting, setDeleting] = useState(false);
  const [trash, setTrash] = useState<TrashItem[]>([]); const [trashDays, setTrashDays] = useState(30);
  const [reqs, setReqs] = useState<SignReq[]>([]); const [reqFor, setReqFor] = useState<LFile | null>(null); const [reqWant, setReqWant] = useState("signature"); const [reqNote, setReqNote] = useState(""); const [reqBusy, setReqBusy] = useState(false);
  const [signReq, setSignReq] = useState<SignReq | null>(null); const [rejectFor, setRejectFor] = useState<SignReq | null>(null); const [rejectNote, setRejectNote] = useState(""); const [upAskSign, setUpAskSign] = useState(false);
  const qTimer = useRef<ReturnType<typeof setTimeout> | null>(null); const [qLive, setQLive] = useState(initialQuery);

  const params = useMemo(() => {
    const p = new URLSearchParams(); if (qLive) p.set("q", qLive); if (type) p.set("type", type); if (sort !== "new") p.set("sort", sort);
    if (coll === "mine") p.set("scope", "mine"); else if (coll === "trash" || coll === "signreq") { /* separate endpoint */ } else if (coll.startsWith("folder:")) p.set("folder", coll.slice(7)); else if (coll !== "all") p.set("src", coll);
    return p.toString();
  }, [qLive, type, sort, coll]);
  const loadTrash = useCallback(async () => { const j = await fetch("/api/library/trash", { cache: "no-store" }).then(r => r.json()).catch(() => null); if (j) { setTrash(j.items || []); setTrashDays(j.days || 30); } }, []);
  useEffect(() => { void loadTrash(); }, [loadTrash]);
  const loadReqs = useCallback(async () => { const j = await fetch("/api/library/sign-requests", { cache: "no-store" }).then(r => r.json()).catch(() => null); if (j) setReqs(j.requests || []); }, []);
  useEffect(() => { void loadReqs(); }, [loadReqs]);
  const pendingReqs = reqs.filter(r => r.status === "pending");
  async function sendSignRequest(list: Array<{ src: string; id: string }>, note: string, want: string, quiet = false) {
    const r = await fetch("/api/library/sign-requests", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ items: list, note, want }) });
    const j = await r.json().catch(() => null);
    if (!r.ok) { if (!quiet) toast(j?.results?.[0]?.error || j?.error || "تعذر إرسال الطلب", "error"); return false; }
    toast(`أُرسل طلب ${WANT[want] || "التوقيع"} للمدير${j.created < list.length ? ` (${list.length - j.created} ملف غير مدعوم)` : ""}`, "success"); void loadReqs(); return true;
  }
  async function decideReq(r: SignReq, action: "reject" | "cancel", note = "") {
    const resp = await fetch(`/api/library/sign-requests/${r.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, note }) });
    const j = await resp.json().catch(() => null);
    if (!resp.ok) { toast(j?.error || "فشل", "error"); return; }
    toast(action === "reject" ? "رُفض الطلب وأُبلغ المندوب" : "أُلغي الطلب", "success"); setRejectFor(null); setRejectNote(""); void loadReqs();
  }
  const reqFile = (r: SignReq): LFile => ({ src: r.src, id: r.item_id, name: r.file_name, mime: /\.(png)$/i.test(r.file_name) ? "image/png" : /\.(jpe?g)$/i.test(r.file_name) ? "image/jpeg" : "application/pdf", size: 0, created_at: r.created_at, owner_id: r.requested_by, owner_name: r.requested_by_name, folder: "", description: "", visibility: "private", signed: false, source_kind: null, source_id: null, ctx: "", ctx_url: null });
  const load = useCallback(async () => {
    if (coll === "trash" || coll === "signreq") {
      setLoading(true);
      await Promise.all([coll === "trash" ? loadTrash() : loadReqs(), counts.length ? null : fetch("/api/library", { cache: "no-store" }).then(r => r.json()).then(j => { setCounts(j.counts || []); setFolders(j.folders || []); }).catch(() => null)]);
      setLoading(false); return;
    }
    setLoading(true);
    try { const r = await fetch(`/api/library?${params}`, { cache: "no-store" }); const j = await r.json(); setFiles(j.files || []); setCounts(j.counts || []); setFolders(j.folders || []); }
    catch { toast("تعذر تحميل المكتبة", "error"); } finally { setLoading(false); }
  }, [params, coll]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { setPicked(new Set()); setSelecting(false); }, [coll]);
  const loadAssets = useCallback(async () => { const j = await fetch("/api/library/assets", { cache: "no-store" }).then(r => r.json()).catch(() => null); if (j) { setAssets(j.assets || []); setCanStamp(!!j.canStamp); } }, []);
  useEffect(() => { if (assetsOpen) void loadAssets(); }, [assetsOpen, loadAssets]);
  useEffect(() => { if (initialFile) void fetch(`/api/library/${initialFile}`).then(r => r.ok ? r.json() : null).then(j => { if (j?.file) openFile({ ...j.file, src: "lib", size: j.file.size_bytes, ctx: j.file.signed ? "نسخة موقعة / مختومة" : `المكتبة · ${j.file.folder}`, ctx_url: null }); }); }, [initialFile]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { document.body.style.overflow = sel && device !== "desktop" ? "hidden" : ""; return () => { document.body.style.overflow = ""; }; }, [sel, device]);

  const readyRef = useRef<{ key: string; file: File } | null>(null);
  useEffect(() => { readyRef.current = null; if (!sel) return; let dead = false; const key = `${sel.src}:${sel.id}`, name = sel.name;
    fetch(fileUrl(sel)).then(r => r.ok ? r.blob() : null).then(b => { if (b && !dead) readyRef.current = { key, file: new File([b], name, { type: b.type }) }; }).catch(() => {});
    return () => { dead = true; }; }, [sel?.src, sel?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = (f: { src: string; id: string; name: string }) => void saveFile(f, readyRef.current?.key === `${f.src}:${f.id}` ? readyRef.current.file : null).catch(e => toast((e as Error).message || "تعذر حفظ الملف", "error"));
  function openFile(f: LFile) {
    setSel(f); setDetail(null); setEdit(null);
    if (f.src === "lib") fetch(`/api/library/${f.id}`).then(r => r.ok ? r.json() : null).then(j => j && setDetail(j));
  }
  const total = (src?: string) => counts.filter(c => !src || c.src === src).reduce((a, c) => a + c.n, 0);
  const bytes = counts.reduce((a, c) => a + Number(c.bytes || 0), 0);
  const colls: Coll[] = [
    { key: "all", label: "كل الملفات", icon: "all", n: total() },
    { key: "mine", label: "ملفاتي", icon: "account", n: counts.reduce((a, c) => a + c.mine, 0) },
    { key: "signed", label: "المستندات الموقعة", icon: "signature", n: counts.reduce((a, c) => a + c.signed, 0) },
    { key: "signreq", label: isAdmin ? "طلبات التوقيع" : "طلبات توقيعي", icon: "send", n: pendingReqs.length },
    { key: "lib", label: "المكتبة العامة", icon: "library", n: total("lib") },
    { key: "brochure", label: "بروشورات المنتجات", icon: "products", n: total("brochure") },
    { key: "visit", label: "مرفقات الزيارات", icon: "visits", n: total("visit") },
    { key: "task", label: "مرفقات المهام", icon: "tasks", n: total("task") },
    { key: "request", label: "مرفقات الطلبات", icon: "requests", n: total("request") + total("request_signed") },
    { key: "trash", label: "سلة المحذوفات", icon: "trash", n: trash.length },
  ];
  const collLabel = coll.startsWith("folder:") ? coll.slice(7) : colls.find(c => c.key === coll)?.label || "";

  function pickFiles(list: FileList | File[] | null) {
    const arr = Array.from(list || []).slice(0, 10); if (!arr.length) return;
    const big = arr.filter(f => f.size > 15 * 1048576); if (big.length) toast(`${big.length} ملف أكبر من 15MB وتمت إزالته`, "error");
    setUpFiles(arr.filter(f => f.size <= 15 * 1048576)); if (coll.startsWith("folder:")) setUpFolder(coll.slice(7));
  }
  function upload() {
    if (!upFiles.length) return;
    const fd = new FormData(); upFiles.forEach(f => fd.append("file", f)); fd.set("folder", upFolder); fd.set("visibility", upVis); fd.set("description", upDesc);
    const x = new XMLHttpRequest(); x.open("POST", "/api/library"); setProgress(0);
    x.upload.onprogress = e => e.lengthComputable && setProgress(Math.round(e.loaded / e.total * 100));
    x.onload = () => {
      setProgress(null); let j: any = null; try { j = JSON.parse(x.responseText); } catch { /* ignore */ }
      if (x.status >= 400 && !j?.created?.length) { toast(j?.rejected?.map((r: any) => `${r.name}: ${r.error}`).join("\n") || j?.error || "فشل الرفع", "error"); return; }
      toast(`تم رفع ${j.created.length} ملف${j.rejected?.length ? `، ورُفض ${j.rejected.length}` : ""}`, "success");
      if (upAskSign && j.created?.length) { void sendSignRequest(j.created.map((c: { id: string }) => ({ src: "lib", id: c.id })), upDesc, "signature", true); setUpAskSign(false); }
      setUpFiles([]); setUpDesc(""); void load();
    };
    x.onerror = () => { setProgress(null); toast("انقطع الاتصال أثناء الرفع", "error"); };
    x.send(fd);
  }
  async function saveEdit() {
    if (!sel || !edit) return;
    const r = await fetch(`/api/library/${sel.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(edit) });
    if (!r.ok) { const j = await r.json().catch(() => null); toast(j?.error || "فشل الحفظ", "error"); return; }
    toast("تم الحفظ", "success"); setSel({ ...sel, name: edit.name, folder: edit.folder, description: edit.description }); setEdit(null); void load();
  }
  async function setVisibility(v: "team" | "private") {
    if (!sel) return; await fetch(`/api/library/${sel.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ visibility: v }) });
    setSel({ ...sel, visibility: v }); void load();
  }
  const canManage = (f: LFile) => f.src === "lib" && (isAdmin || f.owner_id === userId);
  const canDelete = (f: LFile) => isAdmin || (["lib", "visit", "task"].includes(f.src) && f.owner_id === userId);
  const keyOf = (f: { src: string; id: string }) => `${f.src}:${f.id}`;
  const togglePick = (f: LFile) => setPicked(s => { const n = new Set(s); const k = keyOf(f); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  async function doDelete(list: LFile[]) {
    setDeleting(true);
    try {
      const r = await fetch("/api/library/delete", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ items: list.map(f => ({ src: f.src, id: f.id })) }) });
      const j = await r.json().catch(() => null);
      if (!j?.deleted?.length) { toast(j?.failed?.[0]?.error || j?.error || "تعذر الحذف", "error"); return; }
      toast(`نُقل ${j.deleted.length} ملف إلى سلة المحذوفات${j.failed?.length ? ` — ${j.failed.length} غير مسموح` : ""}`, "success");
      const gone = new Set<string>(j.deleted); setFiles(fs => fs.filter(f => !gone.has(keyOf(f))));
      if (sel && gone.has(keyOf(sel))) setSel(null);
      setPicked(new Set()); setSelecting(false); setConfirmDel(null); void load(); void loadTrash();
    } catch { toast("تعذر الاتصال بالخادم", "error"); } finally { setDeleting(false); }
  }
  async function restore(t: TrashItem) {
    const r = await fetch(`/api/library/trash/${t.id}`, { method: "POST" }); const j = await r.json().catch(() => null);
    if (!r.ok) { toast(j?.error || "تعذر الاسترجاع", "error"); return; }
    toast(`أُعيد «${t.name}» إلى مكانه`, "success"); void loadTrash(); void fetch(`/api/library?${new URLSearchParams()}`).then(r => r.json()).then(j => { setCounts(j.counts || []); setFolders(j.folders || []); }).catch(() => {});
  }
  async function purge(t: TrashItem) {
    if (!confirm(`حذف «${t.name}» نهائيًا؟ لن تتمكن من استرجاعه بعد ذلك.`)) return;
    const r = await fetch(`/api/library/trash/${t.id}`, { method: "DELETE" });
    if (!r.ok) { toast("مسموح لمن حذفه أو للمدير فقط", "error"); return; }
    toast("تم الحذف نهائيًا", "success"); void loadTrash();
  }


  const sidebar = <nav className="space-y-1" aria-label="أقسام المكتبة">
    {colls.map(c => <button key={c.key} type="button" onClick={() => setColl(c.key)} aria-current={coll === c.key ? "true" : undefined} className={NAV}><Icon name={c.icon} size={17} /><span className="flex-1">{c.label}</span><span className="text-[11.5px] tabular-nums text-[var(--muted)]">{c.n}</span></button>)}
    {folders.length > 0 && <div className="pt-3"><div className="px-3 pb-1 text-[11.5px] text-[var(--muted)]">المجلدات</div>
      {folders.map(f => <button key={f.folder} type="button" onClick={() => setColl(`folder:${f.folder}`)} aria-current={coll === `folder:${f.folder}` ? "true" : undefined} className={NAV}><Icon name="file" size={16} /><span className="flex-1 truncate">{f.folder}</span><span className="text-[11.5px] tabular-nums text-[var(--muted)]">{f.n}</span></button>)}</div>}
    <div className="mt-4 rounded-2xl bg-[var(--surface)] p-3 text-[12px] text-[var(--muted)]"><div className="font-medium text-[var(--ink)]">المساحة</div>{fmtSize(bytes)} في {total()} ملف</div>
  </nav>;

  const fileCard = (f: LFile) => { const m = typeMeta(f.mime, f.name); const on = picked.has(keyOf(f)); return <div key={`${f.src}:${f.id}`} onClick={() => selecting ? (canDelete(f) && togglePick(f)) : openFile(f)} className={`group relative cursor-pointer overflow-hidden rounded-[22px] bg-[var(--surface)] transition hover:-translate-y-0.5 ${on ? "ring-2 ring-[var(--danger)]" : sel?.id === f.id && sel.src === f.src ? "ring-2 ring-[var(--accent-strong)]" : ""} ${selecting && !canDelete(f) ? "opacity-40" : ""}`}>
    {selecting && canDelete(f) && <span className={`absolute bottom-[7.2rem] left-2 z-10 grid h-6 w-6 place-items-center rounded-lg ${on ? "bg-[var(--danger)] text-[var(--page)]" : "bg-[var(--surface)] ring-1 ring-[var(--border)]"}`}>{on && <Icon name="check" size={14} />}</span>}
    <Thumb f={f} className="h-36" />
    <span className={`absolute left-2 top-2 rounded-lg px-1.5 py-0.5 text-[10.5px] font-semibold ${m.tone}`}>{m.label}</span>
    {f.signed && <span className={`absolute right-2 top-2 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium ${TONE.ok}`}><Icon name="signature" size={12} />موقّع</span>}
    <div className="p-3">
      <div className="line-clamp-2 min-h-[2.5rem] text-[13.5px] font-medium leading-5 text-[var(--ink)]" dir="auto" title={f.name}>{shortName(f.name)}</div>
      <div className="mt-1 truncate text-[11.5px] text-[var(--muted)]">{f.ctx}</div>
      <div className="mt-2 flex items-center justify-between text-[11px] text-[var(--muted)]"><span>{fmtSize(f.size)}</span><span>{fmtDate(f.created_at)}</span></div>
    </div>
    <div className={`absolute inset-x-2 top-24 justify-center gap-1.5 opacity-0 transition ${selecting ? "hidden" : "hidden group-hover:opacity-100 [@media(hover:hover)]:flex"}`} onClick={e => e.stopPropagation()}>
      <button type="button" onClick={() => save(f)} className="inline-flex h-8 items-center gap-1 rounded-xl bg-[var(--surface)] px-2.5 text-[12px] font-medium text-[var(--ink)]"><Icon name="download" size={14} />حفظ</button>
      {canSign(f.mime) && <button type="button" onClick={() => setSigning(f)} className="inline-flex h-8 items-center gap-1 rounded-xl bg-[var(--accent)] px-2.5 text-[12px] font-semibold text-[var(--accent-ink)]"><Icon name="signature" size={14} />وقّع</button>}
      {canDelete(f) && <button type="button" onClick={() => setConfirmDel([f])} aria-label="حذف" title="حذف" className="grid h-8 w-8 place-items-center rounded-xl bg-[var(--surface)] text-[var(--danger)]"><Icon name="trash" size={14} /></button>}
    </div>
  </div>; };

  const fileRow = (f: LFile) => { const m = typeMeta(f.mime, f.name); const on = picked.has(keyOf(f)); return <tr key={`${f.src}:${f.id}`} onClick={() => selecting ? (canDelete(f) && togglePick(f)) : openFile(f)} className={`cursor-pointer border-t border-[var(--border)] transition hover:bg-[var(--surface-2)] ${on ? "bg-[color-mix(in_oklab,var(--danger)_10%,var(--surface))]" : sel?.id === f.id && sel.src === f.src ? "bg-[var(--accent-soft)]" : ""} ${selecting && !canDelete(f) ? "opacity-40" : ""}`}>
    <td className="p-3"><div className="flex items-center gap-3">{selecting && <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-md ${on ? "bg-[var(--danger)] text-[var(--page)]" : "ring-1 ring-[var(--border)]"} ${canDelete(f) ? "" : "invisible"}`}>{on && <Icon name="check" size={12} />}</span>}<span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl text-[10px] font-semibold ${m.tone}`}>{m.label}</span><div className="min-w-0"><div className="truncate font-medium text-[var(--ink)]" dir="auto">{shortName(f.name)}</div><div className="truncate text-[11.5px] text-[var(--muted)]">{f.ctx}</div></div>{f.signed && <Pill tone="ok">موقّع</Pill>}</div></td>
    {device !== "phone" && <td className="p-3 text-xs text-[var(--muted)]">{f.owner_name || "—"}</td>}
    {device !== "phone" && <td className="p-3 text-xs text-[var(--muted)]">{fmtSize(f.size)}</td>}
    <td className="p-3 text-xs text-[var(--muted)]">{fmtDate(f.created_at)}</td>
    <td className="p-3" onClick={e => e.stopPropagation()}><div className="flex justify-end gap-1"><button type="button" onClick={() => save(f)} aria-label="حفظ أو مشاركة" title="حفظ أو مشاركة" className="es-iconbtn es-iconbtn-sm"><Icon name="download" size={15} /></button>{canSign(f.mime) && <button type="button" onClick={() => setSigning(f)} aria-label="توقيع" title="توقيع" className="es-iconbtn es-iconbtn-sm !bg-[var(--accent-soft)] !text-[var(--accent-text)]"><Icon name="signature" size={15} /></button>}{canDelete(f) && <button type="button" onClick={() => setConfirmDel([f])} aria-label="حذف" title="حذف" className="es-iconbtn es-iconbtn-sm hover:!text-[var(--danger)]"><Icon name="trash" size={15} /></button>}</div></td>
  </tr>; };

  const preview = sel && <div className="space-y-3">
    <div className="flex items-start gap-3"><span className={`grid h-11 w-11 shrink-0 place-items-center rounded-2xl text-xs font-semibold ${typeMeta(sel.mime, sel.name).tone}`}>{typeMeta(sel.mime, sel.name).label}</span>
      <div className="min-w-0 flex-1"><div className="break-words text-[16px] font-semibold text-[var(--ink)]" dir="auto">{shortName(sel.name)}</div><div className="text-xs text-[var(--muted)]">{fmtSize(sel.size)} · {fmtDate(sel.created_at, true)}</div></div>
      <button type="button" onClick={() => setSel(null)} aria-label="إغلاق" className="es-iconbtn es-iconbtn-sm"><Icon name="x" size={17} /></button></div>
    {!isAdmin && canSign(sel.mime) && !sel.signed && <button type="button" onClick={() => { setReqFor(sel); setReqNote(""); setReqWant("signature"); }} className={`${ghost} w-full !h-10`}><Icon name="send" size={15} />اطلب توقيع المدير أو ختمه</button>}
    <div className={`grid gap-2 ${canSign(sel.mime) ? "grid-cols-2" : ""}`}><button type="button" onClick={() => save(sel)} className={`${primary} !h-11`}><Icon name="download" size={15} />حفظ أو مشاركة</button>{canSign(sel.mime) && <button type="button" onClick={() => setSigning(sel)} className={`${ghost} !h-11`}><Icon name="signature" size={15} />توقيع أو ختم</button>}</div>
    {sel.signed && detail?.file?.sign_meta?.ref && <div className={`rounded-2xl p-3 text-xs ${TONE.ok}`}><div className="flex items-center gap-1.5 font-semibold"><Icon name="signature" size={15} />مستند موقّع</div><div className="mt-1 space-y-0.5 text-[var(--ink-soft)]"><div>بواسطة {detail.file.sign_meta.signer} · {fmtDate(detail.file.sign_meta.signed_at, true)}</div><div>الرقم المرجعي: <span className="font-mono font-medium">{detail.file.sign_meta.ref}</span></div><div>الأصل: <span dir="auto">{detail.file.sign_meta.source?.name}</span></div><div className="truncate font-mono text-[10px]" title={detail.file.sha256}>SHA-256: {detail.file.sha256}</div></div><a href={`/verify?ref=${detail.file.sign_meta.ref}`} target="_blank" rel="noreferrer" className="mt-2 inline-block font-medium underline">صفحة التحقق العامة</a></div>}
    <div className="overflow-hidden rounded-2xl bg-[var(--surface-2)] p-2">
      {sel.mime === "application/pdf" ? <PdfPages f={sel} /> : sel.mime.startsWith("image/") && sel.mime !== "image/heic" ? <img src={fileUrl(sel)} alt="" className="mx-auto max-h-[420px] rounded-xl object-contain" /> : <div className="p-8 text-center text-sm text-[var(--muted)]">المعاينة غير متاحة لهذا النوع، احفظ الملف لفتحه</div>}
    </div>
    <div className="divide-y divide-[var(--border)] rounded-2xl bg-[var(--surface-2)] text-[13px]">
      <div className="flex justify-between gap-2 p-3"><span className="text-[var(--muted)]">المصدر</span><span className="inline-flex items-center gap-1.5 text-left font-medium text-[var(--ink)]">{SRC_META[sel.src] && <Icon name={SRC_META[sel.src].icon} size={15} />}{SRC_META[sel.src]?.label}</span></div>
      <div className="flex justify-between gap-2 p-3"><span className="shrink-0 text-[var(--muted)]">مرتبط بـ</span>{sel.ctx_url ? <a href={sel.ctx_url} className="truncate font-medium text-[var(--accent-text)] underline">{sel.ctx}</a> : <span className="truncate font-medium text-[var(--ink)]">{sel.ctx}</span>}</div>
      <div className="flex justify-between gap-2 p-3"><span className="text-[var(--muted)]">رفعه</span><span className="font-medium text-[var(--ink)]">{sel.owner_name || "—"}</span></div>
      {sel.src === "lib" && <div className="flex items-center justify-between gap-2 p-3"><span className="text-[var(--muted)]">الظهور</span>{canManage(sel) ? <div className="flex gap-1 rounded-xl bg-[var(--surface)] p-0.5 text-[12px] font-medium">{(["team", "private"] as const).map(v => <button key={v} type="button" onClick={() => void setVisibility(v)} aria-pressed={sel.visibility === v} className="rounded-lg px-2.5 py-1 text-[var(--muted)] aria-pressed:bg-[var(--surface-3)] aria-pressed:text-[var(--ink)]">{v === "team" ? "الفريق" : "أنا فقط"}</button>)}</div> : <span className="font-medium text-[var(--ink)]">{sel.visibility === "team" ? "الفريق" : "خاص"}</span>}</div>}
      {sel.description && <div className="p-3 text-xs text-[var(--muted)]">{sel.description}</div>}
    </div>
    {detail?.signedCopies?.length > 0 && <div className="rounded-2xl bg-[var(--surface-2)] p-3"><div className="mb-2 text-[13.5px] font-semibold text-[var(--ink)]">النسخ الموقعة ({detail.signedCopies.length})</div>{detail.signedCopies.map((s: any) => <button key={s.id} type="button" onClick={() => openFile({ ...sel, id: s.id, src: "lib", name: s.name, signed: true, mime: "application/pdf", created_at: s.created_at, ctx: "نسخة موقعة / مختومة" })} className="flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-right text-xs text-[var(--ink)] hover:bg-[var(--surface-3)]"><Icon name="signature" size={14} /><span className="flex-1 truncate" dir="auto">{s.name}</span><span className="font-mono text-[10px] text-[var(--muted)]">{s.ref}</span></button>)}</div>}
    {canManage(sel) && (edit ? <div className="space-y-2 rounded-2xl bg-[var(--surface-2)] p-3">
      <input value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} aria-label="اسم الملف" className={field} placeholder="اسم الملف" />
      <input value={edit.folder} onChange={e => setEdit({ ...edit, folder: e.target.value })} list="lib-folders" aria-label="المجلد" className={field} placeholder="المجلد" />
      <textarea value={edit.description} onChange={e => setEdit({ ...edit, description: e.target.value })} rows={2} aria-label="الوصف" className={AREA} placeholder="وصف" />
      <div className="flex gap-2"><button type="button" onClick={() => setEdit(null)} className={`${ghost} flex-1 !h-10`}>إلغاء</button><button type="button" onClick={() => void saveEdit()} className={`${primary} flex-1 !h-10`}>حفظ</button></div>
    </div> : <div className="flex gap-2"><button type="button" onClick={() => setEdit({ name: sel.name, folder: sel.folder, description: sel.description || "" })} className={`${ghost} flex-1 !h-10`}><Icon name="edit" size={15} />تعديل البيانات</button></div>)}
    {canDelete(sel) && <button type="button" onClick={() => setConfirmDel([sel])} className={`${danger} w-full !h-10`}><Icon name="trash" size={15} />حذف الملف</button>}
  </div>;

  const close = (onClose: () => void, disabled = false) => <button type="button" disabled={disabled} onClick={onClose} aria-label="إغلاق" className="es-iconbtn es-iconbtn-sm disabled:opacity-40"><Icon name="x" size={17} /></button>;

  return <div className="space-y-3 pb-20 lg:pb-0" onDragOver={e => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDragOver(true); } }} onDragLeave={e => { if (e.currentTarget === e.target) setDragOver(false); }} onDrop={e => { e.preventDefault(); setDragOver(false); pickFiles(e.dataTransfer.files); }}>
    <datalist id="lib-folders">{["عام", "عقود", "فواتير", "عروض أسعار", "تسجيلات وتراخيص", "مستندات الأطباء", ...folders.map(f => f.folder)].filter((v, i, a) => a.indexOf(v) === i).map(f => <option key={f} value={f} />)}</datalist>
    <div className={`${card} flex flex-wrap items-center gap-2 p-2.5`}>
      <input value={q} onChange={e => { setQ(e.target.value); if (qTimer.current) clearTimeout(qTimer.current); const v = e.target.value; qTimer.current = setTimeout(() => setQLive(v.trim()), 300); }} aria-label="بحث في المكتبة" placeholder="ابحث باسم الملف أو الطبيب أو المهمة أو صاحب الملف" className={`${field} min-w-[200px] flex-1`} />
      <div className="es-tabs">{[["", "الكل"], ["pdf", "PDF"], ["image", "صور"], ["office", "Office"]].map(([k, l]) => <button key={k} type="button" onClick={() => setType(k)} aria-pressed={type === k} className="es-tabpill !h-11">{l}</button>)}</div>
      <select value={sort} onChange={e => setSort(e.target.value)} aria-label="الترتيب" className={`${field} !w-auto`}><option value="new">الأحدث</option><option value="old">الأقدم</option><option value="name">الاسم</option><option value="size">الأكبر</option></select>
      <div className="hidden gap-1 sm:flex">{(["grid", "list"] as const).map(v => <button key={v} type="button" onClick={() => setView(v)} aria-pressed={view === v} aria-label={v === "grid" ? "عرض شبكي" : "عرض قائمة"} title={v === "grid" ? "شبكة" : "قائمة"} className="es-iconbtn !h-11 !w-11 aria-pressed:!bg-[var(--surface-3)] aria-pressed:!text-[var(--ink)]"><Icon name={v === "grid" ? "dashboard" : "tasks"} size={18} /></button>)}</div>
      {coll !== "trash" && coll !== "signreq" && <button type="button" onClick={() => { setSelecting(v => !v); setPicked(new Set()); }} className={`${selecting ? danger : ghost} !h-11`}>{selecting ? "إلغاء التحديد" : <><Icon name="check" size={15} />تحديد</>}</button>}
      <button type="button" onClick={() => setAssetsOpen(true)} className={`${ghost} !h-11`}><Icon name="signature" size={15} />توقيعاتي</button>
      <label className={`${primary} !h-11 cursor-pointer`}><Icon name="upload" size={15} />رفع ملفات<input type="file" multiple className="hidden" onChange={e => { pickFiles(e.target.files); e.target.value = ""; }} /></label>
    </div>
    {device !== "desktop" && <div className={device === "tablet" ? "flex flex-wrap gap-1.5" : "es-tabs -mx-1 px-1 pb-1"}>{[...colls, ...folders.map(f => ({ key: `folder:${f.folder}`, label: f.folder, icon: "file", n: f.n }))].map(c => <button key={c.key} type="button" onClick={() => setColl(c.key)} aria-current={coll === c.key ? "true" : undefined} className="es-tabpill"><Icon name={c.icon} size={15} />{c.label}<span className="tabular-nums text-[var(--muted)]">{c.n}</span></button>)}</div>}
    <div className={device === "desktop" ? `grid items-start gap-3 ${sel ? "grid-cols-[230px_1fr_400px]" : "grid-cols-[230px_1fr]"}` : ""}>
      {device === "desktop" && <aside className="sticky top-3">{sidebar}</aside>}
      <main className="min-w-0 space-y-3">
        <div className="flex items-center justify-between gap-2 px-1"><h2 className="text-[16px] font-semibold text-[var(--ink)]">{collLabel} <span className="text-[13px] font-normal text-[var(--muted)]">· {coll === "trash" ? `${trash.length} ملف` : coll === "signreq" ? `${pendingReqs.length} قيد الانتظار` : `${files.length} ملف`}</span></h2>{loading && <span className="text-xs text-[var(--muted)]">جارٍ التحميل…</span>}</div>
        {coll === "signreq" ? <div className="space-y-2">
          <Note tone="ok">{isAdmin ? "المستندات التي يطلب المندوبون توقيعك أو ختمك عليها. اضغط «وقّع الآن» لتصل النسخة الموقعة إلى المندوب تلقائيًا." : "طلباتك إلى المدير لتوقيع المستندات أو ختمها. لطلب جديد افتح أي ملف واضغط «اطلب توقيع المدير أو ختمه»."}</Note>
          {reqs.map(r => <div key={r.id} className={`rounded-[22px] bg-[var(--surface)] p-3 ${r.status === "pending" ? "ring-1 ring-[color-mix(in_oklab,var(--warn)_40%,transparent)]" : ""}`}>
            <div className="flex flex-wrap items-center gap-3">
              <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl text-[10px] font-semibold ${typeMeta(reqFile(r).mime, r.file_name).tone}`}>{typeMeta(reqFile(r).mime, r.file_name).label}</span>
              <div className="min-w-0 flex-1"><button type="button" onClick={() => openFile(reqFile(r))} className="block max-w-full truncate text-right font-medium text-[var(--ink)] hover:underline" dir="auto">{shortName(r.file_name)}</button>
                <div className="truncate text-[11.5px] text-[var(--muted)]">{isAdmin ? `${r.requested_by_name} · ` : ""}يطلب {WANT[r.want]} · {fmtDate(r.created_at, true)}</div></div>
              <Pill tone={REQ_ST[r.status]?.[1] ?? "mute"}>{REQ_ST[r.status]?.[0]}</Pill>
              <div className="flex gap-1.5">
                {isAdmin && r.status === "pending" && <><button type="button" onClick={() => { setSignReq(r); setSigning(reqFile(r)); }} className={primary}><Icon name="signature" size={15} />وقّع الآن</button><button type="button" onClick={() => { setRejectFor(r); setRejectNote(""); }} className={danger}>رفض</button></>}
                {!isAdmin && r.status === "pending" && <button type="button" onClick={() => void decideReq(r, "cancel")} className={ghost}>إلغاء الطلب</button>}
                {r.status === "signed" && r.signed_file_id && <button type="button" onClick={() => save({ src: "lib", id: r.signed_file_id!, name: r.file_name })} className={primary}><Icon name="download" size={15} />النسخة الموقعة</button>}
              </div>
            </div>
            {r.note && <div className="mt-2 rounded-xl bg-[var(--surface-2)] px-3 py-2 text-xs text-[var(--ink-soft)]">{r.note}</div>}
            {r.status === "rejected" && r.admin_note && <div className={`mt-2 rounded-xl px-3 py-2 text-xs ${TONE.bad}`}>سبب الرفض: {r.admin_note}</div>}
            {r.status === "signed" && <div className="mt-2 text-[11.5px] text-[var(--muted)]">وقّعه {r.decided_by_name} {r.decided_at ? fmtDate(r.decided_at, true) : ""}{r.ref ? <> · <span className="font-mono">Ref {r.ref}</span></> : null}</div>}
          </div>)}
          {!reqs.length && <div className={card}><Empty icon="send" title="لا توجد طلبات توقيع" /></div>}
        </div> : coll === "trash" ? <div className="space-y-2">
          <Note tone="warn">تبقى الملفات المحذوفة هنا {trashDays} يومًا، ويمكنك خلالها إعادتها إلى مكانها الأصلي، ثم تُحذف نهائيًا تلقائيًا.</Note>
          {trash.map(t => { const m = typeMeta(t.mime, t.name); return <div key={t.id} className="flex flex-wrap items-center gap-3 rounded-[22px] bg-[var(--surface)] p-3">
            <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl text-[10px] font-semibold ${m.tone}`}>{m.label}</span>
            <div className="min-w-0 flex-1"><div className="truncate font-medium text-[var(--ink)]" dir="auto">{shortName(t.name)}</div><div className="truncate text-[11.5px] text-[var(--muted)]">{t.src_label} · {t.ctx} · حذفه {t.deleted_by_name} {fmtDate(t.deleted_at, true)}</div></div>
            <Pill tone={t.days_left <= 3 ? "bad" : "mute"}>متبقٍ {t.days_left} يوم</Pill>
            <div className="flex gap-1.5"><button type="button" onClick={() => void restore(t)} className={primary}><Icon name="repeat" size={15} />استرجاع</button>{(isAdmin || t.deleted_by === userId) && <button type="button" onClick={() => void purge(t)} className={danger}>حذف نهائي</button>}</div>
          </div>; })}
          {!trash.length && <div className={card}><Empty icon="trash" title="السلة فارغة" /></div>}
        </div> : !loading && !files.length ? <div className={card}><Empty icon="library" title="لا توجد ملفات هنا. اسحب الملفات وأفلتها في أي مكان في الصفحة، أو استخدم «رفع ملفات»." /></div>
          : view === "grid" ? <div className={`grid gap-3 ${sel && device === "desktop" ? "grid-cols-2 2xl:grid-cols-3" : "grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5"}`}>{loading && !files.length ? Array.from({ length: 8 }, (_, i) => <div key={i} className="es-shimmer h-60 rounded-[22px]" />) : files.map(fileCard)}</div>
            : <div className={`${card} overflow-hidden`}><table className="w-full text-sm"><thead><tr><th className={`${TH} p-3 text-right`}>الملف</th>{device !== "phone" && <th className={`${TH} p-3 text-right`}>صاحبه</th>}{device !== "phone" && <th className={`${TH} p-3 text-right`}>الحجم</th>}<th className={`${TH} p-3 text-right`}>التاريخ</th><th className="p-3" /></tr></thead><tbody>{files.map(fileRow)}</tbody></table></div>}
      </main>
      {device === "desktop" && sel && <aside className={`${card} sticky top-3 max-h-[calc(100vh-24px)] overflow-auto p-4`}>{preview}</aside>}
    </div>

    {device !== "desktop" && sel && <div className={`${OVERLAY} z-50`} onClick={() => setSel(null)}><div onClick={e => e.stopPropagation()} className={`${SHEET} !bg-[var(--surface)] sm:max-w-xl`}>{preview}</div></div>}

    {dragOver && <div className="pointer-events-none fixed inset-0 z-[60] flex items-center justify-center bg-[color-mix(in_oklab,var(--accent)_88%,transparent)] p-4 text-[var(--accent-ink)] backdrop-blur-sm"><div className="rounded-[28px] border-2 border-dashed border-current px-8 py-12 text-center"><Icon name="upload" size={40} className="mx-auto" /><div className="mt-3 text-xl font-semibold">أفلت الملفات هنا</div><div className="mt-1 text-sm opacity-75">PDF وصور وملفات Word وExcel وPowerPoint وCSV، حتى 15MB</div></div></div>}

    {upFiles.length > 0 && <div className={`${OVERLAY} z-[60]`}><div className={`${SHEET} max-w-lg space-y-3`}>
      <Head title={`رفع ${upFiles.length} ملف`}>{close(() => setUpFiles([]), progress !== null)}</Head>
      <div className="max-h-48 space-y-1.5 overflow-auto">{upFiles.map((f, i) => <div key={i} className="flex items-center gap-2 rounded-xl bg-[var(--surface)] px-3 py-2 text-sm"><span className={`rounded-md px-1.5 text-[10px] font-semibold ${typeMeta(f.type, f.name).tone}`}>{typeMeta(f.type, f.name).label}</span><span className="min-w-0 flex-1 truncate text-[var(--ink)]" dir="auto">{f.name}</span><span className="text-[11px] text-[var(--muted)]">{fmtSize(f.size)}</span>{progress === null && <button type="button" onClick={() => setUpFiles(l => l.filter((_, j) => j !== i))} aria-label={`إزالة ${f.name}`} className="grid h-7 w-7 place-items-center rounded-lg text-[var(--muted)] hover:text-[var(--danger)]"><Icon name="x" size={14} /></button>}</div>)}</div>
      <div className="grid gap-2 sm:grid-cols-2"><div><div className={LABEL}>المجلد</div><input value={upFolder} onChange={e => setUpFolder(e.target.value)} list="lib-folders" aria-label="المجلد" className={field} /></div>
        <div><div className={LABEL}>من يمكنه رؤيته</div><div className={SEG}>{(["team", "private"] as const).map(v => <button key={v} type="button" onClick={() => setUpVis(v)} aria-pressed={upVis === v} className={SEG_BTN}>{v === "team" ? "الفريق" : "أنا فقط"}</button>)}</div></div></div>
      <input value={upDesc} onChange={e => setUpDesc(e.target.value)} aria-label="الوصف" placeholder="وصف اختياري، مثل: عقد توريد مستشفى الحبيب 2026" className={field} />
      {!isAdmin && <label className="flex items-center gap-2 rounded-2xl bg-[var(--accent-soft)] p-3 text-[13px] font-medium text-[var(--accent-text)]"><input type="checkbox" checked={upAskSign} onChange={e => setUpAskSign(e.target.checked)} className="h-4 w-4 accent-[var(--accent-strong)]" />اطلب من المدير توقيع هذه الملفات أو ختمها</label>}
      {progress !== null && <div><Track value={progress} /><div className="mt-1 text-center text-xs text-[var(--muted)]">{progress < 100 ? `جارٍ الرفع ${progress}%` : "جارٍ الحفظ…"}</div></div>}
      <button type="button" disabled={progress !== null} onClick={upload} className="es-btn-accent w-full disabled:opacity-50"><Icon name="upload" size={17} />رفع إلى المكتبة</button>
    </div></div>}

    {assetsOpen && <div className={`${OVERLAY} z-[60]`} onClick={() => setAssetsOpen(false)}><div onClick={e => e.stopPropagation()} className={`${SHEET} max-w-xl`}>
      <Head title="توقيعاتي وأختامي" sub="جهّزها مرة واحدة واستخدمها على أي مستند بضغطة" className="mb-4">{close(() => setAssetsOpen(false))}</Head>
      <AssetsManager assets={assets} canStamp={canStamp} reload={loadAssets} />
    </div></div>}

    {selecting && <div className={`fixed left-0 right-0 z-40 px-3 lg:right-[272px] ${device === "phone" ? "bottom-[4.75rem]" : "bottom-4"}`}><div className="mx-auto flex max-w-3xl flex-wrap items-center gap-2 rounded-[22px] bg-[color-mix(in_oklab,var(--surface)_94%,transparent)] p-2.5 shadow-[0_12px_32px_-16px_color-mix(in_oklab,var(--ink)_40%,transparent)] ring-1 ring-[var(--border)] backdrop-blur">
      <span className="px-2 text-sm font-semibold text-[var(--ink)]">{picked.size} محدد</span>
      <button type="button" onClick={() => setPicked(new Set(files.filter(canDelete).map(keyOf)))} className={ghost}>تحديد الكل ({files.filter(canDelete).length})</button>
      {picked.size > 0 && <button type="button" onClick={() => setPicked(new Set())} className={ghost}>مسح التحديد</button>}
      <button type="button" disabled={!picked.size} onClick={() => setConfirmDel(files.filter(f => picked.has(keyOf(f))))} className={`${danger} ms-auto`}><Icon name="trash" size={15} />حذف المحدد</button>
    </div></div>}

    {confirmDel && <div className={`${OVERLAY} z-[65]`} onClick={() => !deleting && setConfirmDel(null)}><div onClick={e => e.stopPropagation()} className={`${SHEET} max-w-md space-y-3`}>
      <div className="flex items-center gap-3"><span className={`grid h-12 w-12 shrink-0 place-items-center rounded-2xl ${TONE.bad}`}><Icon name="trash" size={22} /></span><div><div className="text-[17px] font-semibold text-[var(--ink)]">{confirmDel.length === 1 ? "حذف الملف؟" : `حذف ${confirmDel.length} ملف؟`}</div><div className="text-xs text-[var(--muted)]">سيُنقل إلى سلة المحذوفات ويمكنك استرجاعه خلال {trashDays} يوم</div></div></div>
      {confirmDel.length <= 4 ? <div className="space-y-1">{confirmDel.map(f => <div key={keyOf(f)} className="truncate rounded-xl bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)]" dir="auto">{shortName(f.name)}</div>)}</div> : <div className="rounded-xl bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)]">{confirmDel.slice(0, 3).map(f => shortName(f.name)).join("، ")} و{confirmDel.length - 3} أخرى</div>}
      {(() => { const w: string[] = []; const has = (s: string) => confirmDel.some(f => f.src === s);
        if (has("visit")) w.push("ستُزال مرفقات الزيارات من الزيارة نفسها أيضًا");
        if (has("task")) w.push("ستُزال مرفقات المهام من المهمة نفسها");
        if (has("brochure")) w.push("سيختفي البروشور من صفحة المنتجات ومن عرض المنتج للمندوبين");
        if (has("request") || has("request_signed")) w.push("سيُزال الملف من الطلب المرتبط به");
        return w.length ? <Note tone="warn" className="!text-xs"><ul className="space-y-1">{w.map(x => <li key={x}>{x}</li>)}</ul></Note> : null; })()}
      <div className="flex gap-2"><button type="button" disabled={deleting} onClick={() => setConfirmDel(null)} className="es-btn-soft flex-1">إلغاء</button><button type="button" disabled={deleting} onClick={() => void doDelete(confirmDel)} className={`${danger} !h-11 flex-1 !rounded-[14px] !text-sm`}>{deleting ? "جارٍ الحذف…" : "حذف"}</button></div>
    </div></div>}

    {reqFor && <div className={`${OVERLAY} z-[65]`} onClick={() => !reqBusy && setReqFor(null)}><div onClick={e => e.stopPropagation()} className={`${SHEET} max-w-md space-y-3`}>
      <Head title="اطلب توقيع المدير" sub={<span className="block truncate" dir="auto">{shortName(reqFor.name)}</span>} />
      <div><div className={LABEL}>ما المطلوب؟</div><div className={SEG}>{Object.entries(WANT).map(([k, v]) => <button key={k} type="button" onClick={() => setReqWant(k)} aria-pressed={reqWant === k} className={SEG_BTN}>{v}</button>)}</div></div>
      <textarea value={reqNote} onChange={e => setReqNote(e.target.value)} rows={3} aria-label="ملاحظة للمدير" placeholder="ملاحظة للمدير، مثل: عقد مستشفى الحبيب، والمطلوب الختم في الصفحة الأخيرة قبل الخميس" className={AREA} />
      <div className="flex gap-2"><button type="button" disabled={reqBusy} onClick={() => setReqFor(null)} className="es-btn-soft flex-1">إلغاء</button><button type="button" disabled={reqBusy} onClick={async () => { setReqBusy(true); try { if (await sendSignRequest([{ src: reqFor.src, id: reqFor.id }], reqNote, reqWant)) setReqFor(null); } finally { setReqBusy(false); } }} className="es-btn-accent flex-1 disabled:opacity-50">{reqBusy ? "جارٍ الإرسال…" : "إرسال الطلب"}</button></div>
    </div></div>}

    {rejectFor && <div className={`${OVERLAY} z-[65]`} onClick={() => setRejectFor(null)}><div onClick={e => e.stopPropagation()} className={`${SHEET} max-w-md space-y-3`}>
      <Head title="رفض طلب التوقيع" sub={<span className="block truncate" dir="auto">{rejectFor.requested_by_name} · {shortName(rejectFor.file_name)}</span>} />
      <textarea autoFocus value={rejectNote} onChange={e => setRejectNote(e.target.value)} rows={3} aria-label="سبب الرفض" placeholder="سبب الرفض، ويصل إلى المندوب" className={AREA} />
      <div className="flex gap-2"><button type="button" onClick={() => setRejectFor(null)} className="es-btn-soft flex-1">إلغاء</button><button type="button" onClick={() => void decideReq(rejectFor, "reject", rejectNote)} className={`${danger} !h-11 flex-1 !rounded-[14px] !text-sm`}>رفض</button></div>
    </div></div>}

    {signing && <SignStudio file={signing} requestId={signReq?.id} requestNote={signReq?.note} onClose={() => { setSigning(null); setSignReq(null); }} onDone={() => { void load(); void loadReqs(); }} />}
  </div>;
}
