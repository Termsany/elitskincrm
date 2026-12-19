"use client";
import { L } from "@/lib/fmt";
import { useEffect, useRef, useState } from "react";
import { saveUrl } from "@/lib/save-file";
import { pdfjs } from "@/components/detailing/pdf";
import { FIELD, SOFT_SM, TONE } from "@/components/ui";

export type LFile = { src: string; id: string; name: string; mime: string; size: number | string | null; created_at: string; owner_id: string | null; owner_name: string | null; folder: string; description: string; visibility: string; signed: boolean; source_kind: string | null; source_id: string | null; ctx: string; ctx_url: string | null };
export type Asset = { id: string; kind: "signature" | "stamp"; name: string; mime_type: string; is_default: boolean };

export const shortName = (n: string) => n.replace(/\.[a-z0-9]{2,5}$/i, "");
export const fileUrl = (f: { src: string; id: string }, dl = false) => `/api/library/file/${f.src}/${f.id}${dl ? "?dl=1" : ""}`;
export const saveFile = (f: { src: string; id: string; name: string }, ready?: File | null) => saveUrl(fileUrl(f), f.name, ready, fileUrl(f, true));
export const assetUrl = (id: string) => `/api/library/assets/${id}`;
export const canSign = (mime: string) => ["application/pdf", "image/png", "image/jpeg"].includes(mime);
export function fmtSize(b: number | string | null) { const n = Number(b || 0); if (n < 1024) return `${n} B`; if (n < 1048576) return `${(n / 1024).toFixed(0)} KB`; return `${(n / 1048576).toFixed(n < 10485760 ? 1 : 0)} MB`; }
export const fmtDate = (d: string, withTime = false) => new Date(d).toLocaleString(L, withTime ? { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" } : { day: "numeric", month: "short", year: "numeric" });

export function typeMeta(mime: string, name = "") {
  const ext = (name.split(".").pop() || "").toUpperCase();
  if (mime === "application/pdf") return { label: "PDF", tone: TONE.bad };
  if (mime.startsWith("image/")) return { label: ext && ext.length <= 4 ? ext : "IMG", tone: TONE.ok };
  if (mime.includes("word")) return { label: "DOC", tone: TONE.mute };
  if (mime.includes("sheet") || mime.includes("excel") || mime === "text/csv") return { label: mime === "text/csv" ? "CSV" : "XLS", tone: TONE.ok };
  if (mime.includes("presentation") || mime.includes("powerpoint")) return { label: "PPT", tone: TONE.warn };
  return { label: ext.slice(0, 4) || "FILE", tone: TONE.mute };
}

/** Where a file comes from; `icon` is an Icon name. */
export const SRC_META: Record<string, { label: string; icon: string }> = {
  lib: { label: "المكتبة", icon: "library" }, brochure: { label: "بروشورات المنتجات", icon: "products" }, visit: { label: "مرفقات الزيارات", icon: "visits" },
  task: { label: "مرفقات المهام", icon: "tasks" }, request: { label: "مرفقات الطلبات", icon: "requests" }, request_signed: { label: "طلبات موقعة", icon: "signature" },
};

/** First-page preview, rendered only when the card scrolls into view (pdf.js doc is destroyed right after). */
export function Thumb({ f, className = "" }: { f: LFile; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<"idle" | "ok" | "fail">("idle");
  const meta = typeMeta(f.mime, f.name);
  const isImg = ["image/png", "image/jpeg", "image/webp"].includes(f.mime);
  const isPdf = f.mime === "application/pdf" && Number(f.size || 0) < 12 * 1048576;
  useEffect(() => {
    if (!isPdf || !ref.current) return;
    let dead = false;
    const io = new IntersectionObserver(async ([e]) => {
      if (!e.isIntersecting) return; io.disconnect();
      try {
        const m = await pdfjs(); const doc = await m.getDocument({ url: fileUrl(f), withCredentials: true }).promise;
        const page = await doc.getPage(1); const base = page.getViewport({ scale: 1 });
        const box = ref.current?.getBoundingClientRect(); const w = (box?.width || 220) * 1.6;
        const vp = page.getViewport({ scale: w / base.width });
        const c = canvas.current; if (!c || dead) { doc.loadingTask.destroy(); return; }
        c.width = vp.width; c.height = vp.height;
        await page.render({ canvasContext: c.getContext("2d")!, viewport: vp, canvas: c }).promise;
        doc.loadingTask.destroy(); if (!dead) setState("ok");
      } catch { if (!dead) setState("fail"); }
    }, { rootMargin: "200px" });
    io.observe(ref.current);
    return () => { dead = true; io.disconnect(); };
  }, [f.src, f.id]); // eslint-disable-line react-hooks/exhaustive-deps
  return <div ref={ref} className={`relative overflow-hidden bg-[var(--surface-2)] ${className}`}>
    {isImg ? <img src={fileUrl(f)} alt="" loading="lazy" className="h-full w-full object-cover" />
      : isPdf ? <canvas ref={canvas} className={`h-full w-full object-cover object-top transition-opacity ${state === "ok" ? "opacity-100" : "opacity-0"}`} /> : null}
    {(!isImg && (!isPdf || state !== "ok")) && <div className="absolute inset-0 flex items-center justify-center"><span className={`rounded-xl px-3 py-2 text-sm font-semibold ${meta.tone} ${isPdf && state === "idle" ? "animate-pulse" : ""}`}>{meta.label}</span></div>}
  </div>;
}

/** Draw-your-signature pad: smooth strokes, auto-trimmed transparent PNG. */
export function SignaturePad({ onSave, onCancel }: { onSave: (dataUrl: string, name: string) => Promise<void>; onCancel: () => void }) {
  const c = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false); const last = useRef<{ x: number; y: number } | null>(null);
  const [ink, setInk] = useState("#0b2545"); const [empty, setEmpty] = useState(true); const [name, setName] = useState("توقيعي"); const [busy, setBusy] = useState(false);
  useEffect(() => {
    const cv = c.current!; const r = cv.getBoundingClientRect(); const dpr = window.devicePixelRatio || 1;
    cv.width = r.width * dpr; cv.height = r.height * dpr; const ctx = cv.getContext("2d")!; ctx.scale(dpr, dpr); ctx.lineCap = "round"; ctx.lineJoin = "round";
  }, []);
  const pos = (e: React.PointerEvent) => { const r = c.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top, p: e.pressure || 0.5 }; };
  const down = (e: React.PointerEvent) => { e.preventDefault(); c.current!.setPointerCapture(e.pointerId); drawing.current = true; last.current = pos(e); };
  const move = (e: React.PointerEvent) => {
    if (!drawing.current || !last.current) return; const p = pos(e); const ctx = c.current!.getContext("2d")!;
    ctx.strokeStyle = ink; ctx.lineWidth = 1.6 + p.p * 2.2; ctx.beginPath(); ctx.moveTo(last.current.x, last.current.y);
    const mx = (last.current.x + p.x) / 2, my = (last.current.y + p.y) / 2; ctx.quadraticCurveTo(last.current.x, last.current.y, mx, my); ctx.lineTo(p.x, p.y); ctx.stroke();
    last.current = p; setEmpty(false);
  };
  const up = () => { drawing.current = false; last.current = null; };
  const clear = () => { const cv = c.current!; cv.getContext("2d")!.clearRect(0, 0, cv.width, cv.height); setEmpty(true); };
  const trimmed = () => {
    const cv = c.current!; const ctx = cv.getContext("2d")!; const { width: W, height: H } = cv; const d = ctx.getImageData(0, 0, W, H).data;
    let x0 = W, y0 = H, x1 = 0, y1 = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (d[(y * W + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
    const pad = 12; x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(W, x1 + pad); y1 = Math.min(H, y1 + pad);
    const out = document.createElement("canvas"); out.width = x1 - x0; out.height = y1 - y0; out.getContext("2d")!.drawImage(cv, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
    return out.toDataURL("image/png");
  };
  return <div className="space-y-3">
    <div className="relative overflow-hidden es-paper rounded-2xl ring-1 ring-[var(--border)]">
      <canvas ref={c} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={up} className="block h-[220px] w-full touch-none cursor-crosshair" />
      <div className="pointer-events-none absolute inset-x-6 bottom-12 border-b border-black/15" />
      {empty && <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-[var(--muted)]">ارسم توقيعك هنا بالماوس أو بإصبعك</div>}
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-[12px] text-[var(--muted)]">لون الحبر</span>
      {["#0b2545", "#111827", "#1d4ed8"].map(x => <button key={x} type="button" onClick={() => setInk(x)} aria-pressed={ink === x} aria-label={`لون الحبر ${x === "#1d4ed8" ? "الأزرق" : x === "#111827" ? "الأسود" : "الكحلي"}`} className={`h-7 w-7 rounded-full ${ink === x ? "ring-2 ring-[var(--accent-strong)] ring-offset-2 ring-offset-[var(--page)]" : ""}`} style={{ background: x }} />)}
      <button type="button" onClick={clear} className={`${SOFT_SM} ms-auto`}>مسح</button>
    </div>
    <input value={name} onChange={e => setName(e.target.value)} placeholder="اسم التوقيع" aria-label="اسم التوقيع" className={FIELD} />
    <div className="flex gap-2"><button type="button" onClick={onCancel} className="es-btn-soft flex-1">إلغاء</button>
      <button type="button" disabled={empty || busy} onClick={async () => { setBusy(true); try { await onSave(trimmed(), name); } finally { setBusy(false); } }} className="es-btn-accent flex-1 disabled:opacity-50">{busy ? "جارٍ الحفظ…" : "حفظ التوقيع"}</button></div>
  </div>;
}
