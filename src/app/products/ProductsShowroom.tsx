"use client";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import DetailingPresenter from "@/components/detailing/DetailingPresenter";
import { BrochureCover } from "@/components/detailing/BrochureViewer";
import { brochureUrl } from "@/components/detailing/pdf";
import { imageUrl, type DetailProduct, type PresenterResult } from "@/components/detailing/types";
import { Icon } from "@/components/Icon";
import { usePickDoctors } from "@/components/detailing/pick-doctors";
import { Empty, FIELD, Note } from "@/components/ui";

type Doctor = { id: string; name: string; clinic_name: string | null; city: string | null };
const CACHE = "elite-product-detailing-v1";
const FAV = "elite-fav-products";

export default function ProductsShowroom({ doctors, canVisit }: { doctors: Doctor[]; canVisit: boolean }) {
  const router = useRouter();
  const [products, setProducts] = useState<DetailProduct[] | null>(null);
  const [offline, setOffline] = useState("");
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("");
  const [fav, setFav] = useState<string[]>([]);
  const [doctor, setDoctor] = useState<Doctor | null>(null);
  const [dq, setDq] = useState(""); const [dOpen, setDOpen] = useState(false);
  const [present, setPresent] = useState<{ id: string } | null>(null);
  const pick = usePickDoctors(canVisit);
  const [prep, setPrep] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [prepMsg, setPrepMsg] = useState("");

  useEffect(() => {
    try { setFav(JSON.parse(localStorage.getItem(FAV) || "[]")); if (localStorage.getItem("elite-offline-products-ready")) setPrep("done"); } catch { /* ignore */ }
    fetch("/api/products/catalog", { cache: "no-store" }).then(r => r.ok ? r.json() : Promise.reject())
      .then(j => setProducts(j.products))
      .catch(async () => {
        try { const c = await caches.open(CACHE); const r = await c.match("/api/products/catalog"); if (!r) throw 0; setProducts((await r.json()).products); setOffline("أنت غير متصل بالإنترنت. تُعرض آخر نسخة محفوظة على الجهاز."); }
        catch { setProducts([]); setOffline("لا يوجد اتصال ولا نسخة محفوظة. افتح التطبيق مرة وأنت متصل لتُحفظ المنتجات على الجهاز تلقائيًا."); }
      });
  }, []);

  // the app keeps the brochures on the device by itself: the button shows «جاهز» once every file is really there
  useEffect(() => {
    if (!products?.length || typeof caches === "undefined") return;
    let live = true;
    const urls = products.flatMap(p => [...p.brochures.map(b => brochureUrl(b.id)), ...(p.image_available ? [imageUrl(p.id)] : [])]);
    const check = async () => {
      try {
        const c = await caches.open(CACHE);
        const all = (await Promise.all(urls.map(u => c.match(u, { ignoreVary: true })))).every(Boolean);
        if (live) setPrep(p => p === "busy" ? p : all ? "done" : p === "done" ? "idle" : p);
      } catch { /* cache storage blocked */ }
    };
    void check(); const t = setInterval(check, 15000);
    return () => { live = false; clearInterval(t); };
  }, [products]);

  const toggleFav = (id: string) => setFav(f => { const n = f.includes(id) ? f.filter(x => x !== id) : [id, ...f]; try { localStorage.setItem(FAV, JSON.stringify(n)); } catch { /* ignore */ } return n; });
  const cats = useMemo(() => [...new Set((products || []).map(p => p.category).filter(Boolean))], [products]);
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    const xs = (products || []).filter(p => (!cat || p.category === cat) && (!t || `${p.name} ${p.tagline} ${p.category} ${p.description}`.toLowerCase().includes(t)));
    return [...xs.filter(p => fav.includes(p.id)), ...xs.filter(p => !fav.includes(p.id))];
  }, [products, q, cat, fav]);
  const ordered = useMemo(() => [...(products || [])].sort((a, b) => Number(fav.includes(b.id)) - Number(fav.includes(a.id))), [products, fav]);
  const docs = useMemo(() => { const t = dq.trim().toLowerCase(); return (t ? doctors.filter(d => `${d.name} ${d.clinic_name || ""} ${d.city || ""}`.toLowerCase().includes(t)) : doctors).slice(0, 30); }, [dq, doctors]);

  async function prepareOffline() {
    if (!products) return; setPrep("busy"); setPrepMsg("");
    try {
      const c = await caches.open(CACHE);
      const urls = ["/products", "/api/products/catalog", ...products.flatMap(p => [...p.brochures.map(b => brochureUrl(b.id)), ...(p.image_available ? [imageUrl(p.id)] : [])])];
      let i = 0;
      for (const u of urls) { const r = await fetch(u, { cache: "no-store" }); if (r.ok) await c.put(u, r.clone()); setPrepMsg(`${++i} / ${urls.length}`); }
      localStorage.setItem("elite-offline-products-ready", new Date().toISOString()); setPrep("done"); setPrepMsg("");
    } catch { setPrep("error"); setPrepMsg("توقف التحميل. أعد المحاولة وأنت متصل بشبكة واي فاي."); }
  }

  // «يومي» opens a presentation straight away: /products?present=1 (first product) or ?present=<productId>, optionally with ?doctorId=
  useEffect(() => {
    if (!products?.length) return;
    const sp = new URLSearchParams(window.location.search), want = sp.get("present"), did = sp.get("doctorId");
    if (!want) return;
    const d = did ? doctors.find(x => x.id === did) : null; if (d) setDoctor(d);
    const first = products.find(p => p.id === want) || [...products].sort((a, b) => Number(fav.includes(b.id)) - Number(fav.includes(a.id)))[0];
    setPresent({ id: first.id });
    window.history.replaceState(null, "", "/products");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [products]);

  function visitWith(d: { id: string }, r: PresenterResult) {
    const prods = r.shown.map(id => `${id}:${r.reactions[id] || "neutral"}`).join(",");
    const qs = new URLSearchParams({ doctorId: d.id }); if (prods) qs.set("products", prods);
    router.push(`/visits/new?${qs}`);
  }

  return (
    <div className="space-y-4">
      {/* Hero */}
      <div className="es-hero rounded-[28px] p-5 text-[var(--ink)] sm:p-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <div className="text-sm text-[var(--ink-soft)]">وضع العرض للطبيب</div>
            <div className="mt-1 text-[22px] font-semibold leading-tight tracking-tight">اختر المنتج وابدأ الشرح</div>
            <div className="mt-1 text-sm text-[var(--ink-soft)]">تصفّح صفحات البروشور بالسحب، وبدّل بين المنتجات من الأعلى في أي وقت.</div>
          </div>
          {/* doctor picker */}
          <div className="relative w-full sm:w-80">
            <div className="mb-1 text-xs text-[var(--ink-soft)]">العرض لمن؟ (اختياري، ويُسجَّل مع الزيارة)</div>
            {doctor ? <div className="flex min-h-11 items-center justify-between gap-2 rounded-2xl bg-[var(--surface)] px-3.5 py-2"><div className="min-w-0"><div className="truncate font-medium">{doctor.name}</div><div className="truncate text-xs text-[var(--muted)]">{[doctor.clinic_name, doctor.city].filter(Boolean).join(" · ")}</div></div><button onClick={() => setDoctor(null)} aria-label="إزالة الطبيب" className="es-iconbtn es-iconbtn-sm"><Icon name="x" size={15} /></button></div>
              : <input value={dq} onChange={e => { setDq(e.target.value); setDOpen(true); }} onFocus={() => setDOpen(true)} onBlur={() => setTimeout(() => setDOpen(false), 150)} placeholder="ابحث باسم الطبيب أو العيادة" className={`${FIELD} !bg-[var(--surface)]`} />}
            {dOpen && !doctor && <div className="es-menu !top-[calc(100%+4px)] max-h-64 !w-full overflow-auto">
              {docs.map(d => <button key={d.id} onMouseDown={() => { setDoctor(d); setDq(""); setDOpen(false); }} className="es-menu-item !block py-2"><div className="text-sm font-medium">{d.name}</div><div className="text-xs font-normal text-[var(--muted)]">{[d.clinic_name, d.city].filter(Boolean).join(" · ")}</div></button>)}
              {!docs.length && <div className="p-3 text-sm text-[var(--muted)]">لا نتائج</div>}
            </div>}
          </div>
        </div>
      </div>

      {/* Tools */}
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative block w-full sm:w-64"><Icon name="search" size={16} className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-[var(--muted)]" /><input value={q} onChange={e => setQ(e.target.value)} placeholder="ابحث عن منتج" aria-label="ابحث عن منتج" className={`${FIELD} pr-10`} /></label>
        {cats.length > 0 && <div className="es-tabs min-w-0 max-w-full">{["", ...cats].map(c => <button key={c || "all"} onClick={() => setCat(c)} aria-pressed={cat === c} className="es-tabpill">{c || "الكل"}</button>)}</div>}
        <button onClick={prepareOffline} disabled={prep === "busy" || !products?.length} className={`es-btn-soft mr-auto !min-h-10 !text-[13px] disabled:opacity-60 ${prep === "done" ? "!bg-[var(--accent-soft)] !text-[var(--accent-text)]" : "!bg-[var(--surface)]"}`}>
          <Icon name={prep === "done" ? "check" : "download"} size={15} />{prep === "busy" ? `جاري التجهيز… ${prepMsg}` : prep === "done" ? "جاهز بدون إنترنت، اضغط للتحديث" : "تجهيز للعمل بدون إنترنت"}
        </button>
      </div>
      {(offline || (prep === "error" && prepMsg)) && <Note tone="warn">{offline || prepMsg}</Note>}

      {/* Grid */}
      {!products && <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-4">{[0, 1, 2].map(i => <div key={i} className="es-shimmer h-80 rounded-[24px]" />)}</div>}
      <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-4">
        {list.map(p => {
          const b = p.brochures[0]; const pages = p.brochures.reduce((a, x) => a + (x.pages || 1), 0);
          return (
            <div key={p.id} className="es-card group relative min-w-0 overflow-hidden !p-0 transition hover:-translate-y-0.5">
              <button onClick={() => setPresent({ id: p.id })} className="block w-full text-right">
                <div className="relative h-56" style={{ background: `linear-gradient(135deg, ${p.color}, ${p.color}cc)` }}>
                  {b ? <BrochureCover url={brochureUrl(b.id)} mime={b.mime} className="absolute inset-3 rounded-2xl es-paper" />
                    : p.image_available ? <img src={imageUrl(p.id)} alt="" className="absolute inset-3 h-[calc(100%-1.5rem)] w-[calc(100%-1.5rem)] rounded-2xl es-paper object-contain" />
                    : <div className="absolute inset-0 grid place-items-center px-4 text-center text-3xl font-semibold text-[white]">{p.name}</div>}
                  <div className="absolute inset-0 grid place-items-end p-4 opacity-0 transition group-hover:opacity-100"><span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--surface)] px-4 py-2 text-sm font-semibold text-[var(--ink)]"><Icon name="expand" size={15} />ابدأ العرض</span></div>
                </div>
                <div className="p-5">
                  <div className="flex min-w-0 items-center gap-2"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: p.color }} /><div className="truncate text-[17px] font-semibold text-[var(--ink)]">{p.name}</div>{p.category && <span className="shrink-0 rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-[11px] font-medium text-[var(--muted)]">{p.category}</span>}</div>
                  {(p.tagline || p.description) && <div className="text-sm text-[var(--muted)] mt-1 line-clamp-2">{p.tagline || p.description}</div>}
                  <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--muted)]">
                    <span className="inline-flex items-center gap-1"><Icon name="file" size={13} />{p.brochures.length ? `${pages} صفحة` : "بدون بروشور"}</span>
                    {p.brochures.some(x => x.mime === "text/html") && <span>تفاعلي</span>}
                    {p.brochures.length > 1 && <span>{p.brochures.length} بروشور</span>}
                    {p.detailing_points && <span className="inline-flex items-center gap-1"><Icon name="check" size={13} />نقاط شرح</span>}
                  </div>
                </div>
              </button>
              <button onClick={() => toggleFav(p.id)} title="تثبيت في المقدمة" aria-label="تثبيت في المقدمة" aria-pressed={fav.includes(p.id)} className="absolute left-3 top-3 grid h-9 w-9 place-items-center rounded-full bg-[var(--surface)] text-[var(--muted)] transition hover:text-[var(--ink)] aria-pressed:bg-[var(--accent)] aria-pressed:text-[var(--accent-ink)]"><Icon name="star" size={16} fill={fav.includes(p.id) ? "currentColor" : "none"} /></button>
            </div>
          );
        })}
      </div>
      {products && !list.length && <div className="es-card"><Empty icon="products" title="لا توجد منتجات مطابقة" /></div>}

      {present && products && <DetailingPresenter products={ordered} startId={present.id} doctor={doctor} onClose={() => setPresent(null)}
        endPick={canVisit ? { doctors: pick, search: doctors, onPick: visitWith } : undefined} />}

    </div>
  );
}
