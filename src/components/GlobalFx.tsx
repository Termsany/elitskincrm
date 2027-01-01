"use client";
import { useEffect } from "react";

/**
 * App-wide micro-interaction: a soft ripple from the tap point on any button / button-like link.
 * Drawn in a fixed overlay clipped to the element's box, so it never changes layout, overflow or stacking of the element itself.
 */
const SEL = 'button:not(:disabled), [role="button"], a.rounded-xl, a.rounded-lg, a.rounded-full, a.rounded-2xl, summary';
export default function GlobalFx() {
  useEffect(() => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const down = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const el = (e.target as Element | null)?.closest?.(SEL) as HTMLElement | null;
      if (!el || el.closest("[data-no-ripple]")) return;
      const r = el.getBoundingClientRect(); if (r.width < 16 || r.height < 16 || r.width * r.height > 260000) return;
      const cs = getComputedStyle(el);
      const box = document.createElement("span");
      box.className = "es-ripple-box";
      Object.assign(box.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, borderRadius: cs.borderRadius });
      const d = Math.hypot(Math.max(e.clientX - r.left, r.right - e.clientX), Math.max(e.clientY - r.top, r.bottom - e.clientY)) * 2;
      const dot = document.createElement("span");
      dot.className = "es-ripple";
      Object.assign(dot.style, { width: `${d}px`, height: `${d}px`, left: `${e.clientX - r.left - d / 2}px`, top: `${e.clientY - r.top - d / 2}px`, background: cs.color });
      box.appendChild(dot); document.body.appendChild(box);
      setTimeout(() => box.remove(), 650);
    };
    document.addEventListener("pointerdown", down, { passive: true });
    const stop = countUp();
    return () => { document.removeEventListener("pointerdown", down); stop(); };
  }, []);
  return null;
}

/**
 * The big numbers (.es-num) count up to their value when they arrive, as on the home's tree. Only the text node's own value is
 * written, so React keeps its node; if React changes the number meanwhile, the count stops and React's value stands.
 */
function countUp() {
  const seen = new WeakSet<Element>(), DIGITS = /\d[\d,]*(?:\.\d+)?/;
  const run = (el: Element) => {
    if (seen.has(el)) return; seen.add(el);
    const node = [...el.childNodes].find(n => n.nodeType === 3 && DIGITS.test(n.nodeValue || "")) as Text | undefined; if (!node) return;
    const full = node.nodeValue!, m = full.match(DIGITS)!, raw = m[0], to = Number(raw.replace(/,/g, "")); if (!(to > 0) || raw.length > 12) return;
    const dec = raw.includes(".") ? raw.split(".")[1].length : 0, comma = raw.includes(","), t0 = performance.now(); let last = full;
    const show = (v: number) => { const x = v.toFixed(dec), [a, b] = x.split("."); return full.replace(raw, (comma ? a.replace(/\B(?=(\d{3})+$)/g, ",") : a.padStart(raw.split(".")[0].length > 1 && raw.startsWith("0") ? raw.split(".")[0].length : 1, "0")) + (b ? `.${b}` : "")); };
    const step = (now: number) => {
      if (!node.isConnected || node.nodeValue !== last) return; // gone, or React wrote a newer number
      const k = Math.min(1, (now - t0) / 900), e = 1 - Math.pow(1 - k, 3);
      node.nodeValue = last = k >= 1 ? full : show(to * e);
      if (k < 1) requestAnimationFrame(step);
    };
    node.nodeValue = last = show(0); requestAnimationFrame(step);
  };
  const scan = (root: ParentNode) => root.querySelectorAll?.("main .es-num, main .es-num-md, main .es-num-xl, main .es-num-fit").forEach(run);
  scan(document);
  const mo = new MutationObserver(ms => { for (const m of ms) m.addedNodes.forEach(n => { if (n.nodeType === 1) { const e = n as Element; if (e.matches?.(".es-num, .es-num-md, .es-num-xl, .es-num-fit") && e.closest("main")) run(e); scan(e); } }); });
  mo.observe(document.body, { childList: true, subtree: true });
  return () => mo.disconnect();
}
