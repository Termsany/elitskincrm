/* The drawing of «Status»: the beating orb, the ring of sales against target, the lines from the rep cards to it,
   and the dial round each card. Plain canvas and SVG work, outside React so that a frame never re-renders the screen. */
type Pt = [number, number];
const TAU = Math.PI * 2, TK = 40;
const tick = (i: number, a: number, b: number) => { const q = -Math.PI / 2 - (i + .5) / TK * TAU, x = Math.cos(q), y = Math.sin(q); return `M${(x * a).toFixed(1)} ${(y * a).toFixed(1)}L${(x * b).toFixed(1)} ${(y * b).toFixed(1)}`; };

/** The screen says what to draw through data-level, data-need and data-dim on `root`, and data-card / data-level on each rep card. */
export function startOrb(root: HTMLElement) {
  const cv = root.querySelector<HTMLCanvasElement>("canvas")!, c = cv.getContext("2d")!;
  const still = matchMedia("(prefers-reduced-motion:reduce)").matches;
  let W = 0, H = 0, hx = 0, hy = 0, hr = 0, roads: Record<string, Pt[]> = {};
  const sparks: Array<{ x: number; y: number; vx: number; vy: number; l: number; g: boolean; r: number }> = [], rings: number[] = [], drops: Array<{ u: number; r: Pt[] }> = [];
  let last = 0, ph = 0, kick = 0, lv = 0, frame = 0;
  const shown: Record<string, number> = {};

  const measure = () => {
    const a = root.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1), orb = root.querySelector<HTMLElement>(".st-heart");
    if (!orb) return;
    W = a.width; H = a.height;
    cv.width = Math.round(W * d); cv.height = Math.round(H * d); c.setTransform(d, 0, 0, d, 0, 0);
    const h = orb.getBoundingClientRect();
    hx = h.left - a.left + h.width / 2; hy = h.top - a.top + h.height / 2; hr = h.width * .365; roads = {};
    const cards = [...root.querySelectorAll<HTMLElement>("[data-card]")];
    // side by side only: stacked under the orb there is nothing to join
    if (!cards.length || cards[0].getBoundingClientRect().left - a.left < h.right - a.left - 8) return;
    const nearest = Math.min(...cards.map(e => e.getBoundingClientRect().left));
    const firstTop = Math.min(...cards.map(e => e.getBoundingClientRect().top));
    for (const e of cards) {
      const r = e.getBoundingClientRect(), L = r.left - a.left, T = r.top - a.top, inner = r.left - nearest < 8, top = r.top - firstTop < 8;
      const an = top ? (inner ? -.3 : -.52) : (inner ? .42 : .2), ex = hx + hr * 1.37 * Math.cos(an), ey = hy + hr * 1.37 * Math.sin(an);
      if (inner) { const x = L, y = T + r.height / 2; roads[e.dataset.card!] = [[x, y], [x - 60, y], [ex + 60, ey], [ex, ey]]; }
      else { const x = L + r.width / 2, y = top ? T + r.height : T, g = top ? 1 : -1; roads[e.dataset.card!] = [[x, y], [x, y + g * 26], [hx + hr * 2.1, y + g * 6], [ex, ey]]; }
    }
  };
  const at = (r: Pt[], t: number): Pt => { const u = 1 - t; return [0, 1].map(k => u * u * u * r[0][k] + 3 * u * u * t * r[1][k] + 3 * u * t * t * r[2][k] + t * t * t * r[3][k]) as Pt; };
  const blob = (x: number, y: number, r: number, t: number, k: number, o = 0) => {
    c.beginPath();
    for (let i = 0; i <= 120; i++) { const a = i / 120 * TAU, q = r * (1 + k * (Math.sin(a * 3 + t * .45 + o) * .5 + Math.sin(a * 5 - t * .6 + o * 2) * .3 + Math.sin(a * 2 + t * .3 - o) * .45)); c.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q); }
    c.closePath();
  };
  const burst = (n: number, f = 1) => { if (still) return; for (let i = 0; i < n; i++) { const a = Math.random() * TAU, s = (.35 + Math.random()) * f, x = Math.cos(a), y = Math.sin(a); sparks.push({ x: hx + x * hr * 1.3, y: hy + y * hr * 1.3, vx: x * 75 * s, vy: y * 75 * s, l: 1, g: Math.random() < .5, r: 1.2 + Math.random() * 2.6 }); } };

  function draw(now: number) {
    const t = now / 1000, dt = Math.min(.05, t - last || .016); last = t;
    const S = { level: Number(root.dataset.level) || 0, need: Number(root.dataset.need) || 0, dim: root.dataset.dim || null }, night = document.documentElement.dataset.theme === "dark", ease = still ? 1 : 1 - Math.exp(-dt * 3.2);
    const o = ph; ph += dt * 14 / 60; kick = Math.max(0, kick - dt * .6);
    if (Math.floor(ph) > Math.floor(o) && !still) { rings.push(0); burst(4); }
    const f = ph % 1, beat = still ? 0 : Math.exp(-(((f - .3) / .16) ** 2)), r = hr * (1 + beat * .03 + kick * .03), clock = still ? 0 : t;
    lv += (Math.min(1, S.level) - lv) * ease;

    // the dial round each rep card
    root.querySelectorAll<HTMLElement>("[data-card]").forEach((e, i) => {
      const id = e.dataset.card!, to = Number(e.dataset.level) || 0;
      shown[id] = (shown[id] ?? 0) + (to - (shown[id] ?? 0)) * ease;
      const n = Math.round(Math.min(1, shown[id]) * TK); let d = "", off = "";
      for (let k = 0; k < TK; k++) { if (k < n) d += tick(k, 37, 41.5 + (still ? 1.5 : Math.max(0, Math.sin(k * .55 - t * 1.1 + i)) * 4.5) + (k === n - 1 ? 3 : 0)); else off += tick(k, 37, 40); }
      e.querySelector("[data-w]")?.setAttribute("d", d || "M0 0"); e.querySelector("[data-t]")?.setAttribute("d", off || "M0 0");
    });

    c.clearRect(0, 0, W, H);
    for (const [id, R] of Object.entries(roads)) {
      const on = !S.dim || S.dim === id;
      c.beginPath(); c.moveTo(...R[0]); c.bezierCurveTo(...R[1], ...R[2], ...R[3]);
      c.strokeStyle = night ? `rgba(160,210,238,${on ? .26 : .1})` : `rgba(18,55,85,${on ? .2 : .08})`; c.lineWidth = 5 + beat * 2.5; c.lineCap = "round"; c.stroke();
      if (!still && on) for (let k = 0; k < 3; k++) { const u = (t * .09 + k / 3 + id.charCodeAt(0) * .07) % 1, [x, y] = at(R, u); c.beginPath(); c.arc(x, y, 2.6 + beat, 0, 7); c.fillStyle = night ? "#7fdcc8" : "#1a927a"; c.globalAlpha = Math.sin(u * Math.PI); c.fill(); c.globalAlpha = 1; }
    }
    const gl = c.createRadialGradient(hx, hy, hr * .4, hx, hy, hr * 1.75); gl.addColorStop(0, night ? `rgba(95,200,190,${.34 + beat * .2})` : `rgba(110,195,200,${.3 + beat * .2})`); gl.addColorStop(1, "rgba(110,190,210,0)"); c.fillStyle = gl; c.fillRect(hx - hr * 2, hy - hr * 2, hr * 4, hr * 4);
    for (let i = rings.length; i--;) { rings[i] += dt * .35; const a = rings[i]; if (a > 1) { rings.splice(i, 1); continue; } blob(hx, hy, hr * (1.34 + a * .5), t, .03, i); c.strokeStyle = night ? `rgba(226,196,136,${(1 - a) * .5})` : `rgba(168,128,58,${(1 - a) * .45})`; c.lineWidth = 2.6 * (1 - a) + .4; c.stroke(); }
    for (let i = 0; i < 100; i++) {
      const lit = i < Math.round(lv * 100), head = i === Math.round(lv * 100) - 1, a = -Math.PI / 2 - (i + .5) / 100 * TAU, wave = still ? 0 : Math.max(0, Math.sin(i * .42 - t * 1.3)) * .05 + Math.max(0, 1 - Math.abs((i / 100 - f * 1.15) * 9)) * .11 + beat * .035;
      const len = lit ? .1 + wave + (head ? .07 : 0) : .045, a0 = hr * 1.15, a1 = hr * (1.15 + len), x = Math.cos(a), y = Math.sin(a), m = i / Math.max(1, lv * 100);
      c.beginPath(); c.moveTo(hx + x * a0, hy + y * a0); c.lineTo(hx + x * a1, hy + y * a1); c.lineWidth = hr * .033; c.lineCap = "round";
      c.strokeStyle = lit ? head ? (night ? "#ffe2a6" : "#a97c2f") : `hsl(${190 - m * 24} ${50 - m * 2}% ${night ? 58 + m * 8 : 42 - m * 8}%)` : night ? "rgba(170,212,238,.2)" : "rgba(9,35,61,.16)"; c.stroke();
    }
    if (S.need > 0) { const a = -Math.PI / 2 - Math.min(1, S.need) * TAU; c.beginPath(); c.arc(hx + Math.cos(a) * hr * 1.075, hy + Math.sin(a) * hr * 1.075, 4, 0, TAU); c.fillStyle = "#c8a56a"; c.fill(); }
    const orbit = (front: boolean) => {
      for (let k = 0; k < 3; k++) {
        const tl = [-.42, .42, 1.35][k] + (still ? 0 : Math.sin(t * .25 + k) * .12), rx = hr * (1.07 + k * .012), ry = hr * [.34, .3, .36][k], ct = Math.cos(tl), sn = Math.sin(tl);
        const pt = (u: number): Pt => [hx + Math.cos(u) * rx * ct - Math.sin(u) * ry * sn, hy + Math.cos(u) * rx * sn + Math.sin(u) * ry * ct];
        c.beginPath(); const s0 = front ? 0 : Math.PI; for (let i = 0; i <= 40; i++) c.lineTo(...pt(s0 + i / 40 * Math.PI)); c.lineWidth = 1.3; c.strokeStyle = front ? "rgba(255,255,255,.16)" : night ? "rgba(160,210,238,.22)" : "rgba(18,55,85,.16)"; c.stroke();
        const u = ((still ? k : t * (.4 + k * .1) * (k % 2 ? -1 : 1) + k * 2) % TAU + TAU) % TAU;
        if ((u < Math.PI) === front) for (let j = 0; j < 8; j++) { const [x, y] = pt(u - j * .05 * (k % 2 ? -1 : 1)); if (front && Math.abs(y - hy) < r * .34 && Math.abs(x - hx) < r * .9) continue; c.beginPath(); c.arc(x, y, Math.max(.6, 4.4 - j * .5), 0, TAU); c.fillStyle = k === 1 ? `rgba(232,200,140,${1 - j * .12})` : `rgba(${front ? "190,236,232" : "51,160,150"},${1 - j * .12})`; c.fill(); }
      }
    };
    orbit(false);
    const am = still ? .02 : .022 + beat * .03 + kick * .03;
    blob(hx, hy, r, t, am); c.save(); c.shadowColor = night ? "rgba(60,190,180,.55)" : "rgba(9,60,90,.42)"; c.shadowBlur = 34 + beat * 30; c.shadowOffsetY = night ? 0 : 12; c.fillStyle = "#0d3a5a"; c.fill(); c.restore();
    c.save(); blob(hx, hy, r, t, am); c.clip();
    ["#249686", "#123f66", "#3fb0a4", "#1b6385"].forEach((q, i) => { const a = clock * (.2 + i * .05) * (i % 2 ? -1 : 1) + i * 1.7, x = hx + Math.cos(a) * r * .58, y = hy + Math.sin(a * 1.2) * r * .58, G = c.createRadialGradient(x, y, 0, x, y, r * (.95 + beat * .15)); G.addColorStop(0, q); G.addColorStop(1, `${q}00`); c.fillStyle = G; c.fillRect(hx - r * 1.2, hy - r * 1.2, r * 2.4, r * 2.4); });
    if (!still) for (let w = 0; w < 5; w++) { c.beginPath(); for (let x = -1.1; x <= 1.11; x += .05) c.lineTo(hx + x * r, hy + (w - 2) * r * .3 + Math.sin(x * 3.4 + t * (.4 + w * .08) + w) * r * (.1 + beat * .06)); c.strokeStyle = `rgba(255,255,255,${.1 + beat * .08})`; c.lineWidth = 1.4; c.stroke(); }
    const mid = c.createRadialGradient(hx, hy, 0, hx, hy, r * .85); mid.addColorStop(0, "rgba(6,34,58,.5)"); mid.addColorStop(1, "rgba(6,34,58,0)"); c.fillStyle = mid; c.fillRect(hx - r, hy - r, r * 2, r * 2);
    const sh = c.createRadialGradient(hx - r * .35, hy - r * .5, r * .1, hx, hy, r * 1.12); sh.addColorStop(0, "rgba(255,255,255,.3)"); sh.addColorStop(.45, "rgba(255,255,255,0)"); sh.addColorStop(1, "rgba(3,18,34,.5)"); c.fillStyle = sh; c.fillRect(hx - r * 1.2, hy - r * 1.2, r * 2.4, r * 2.4); c.restore();
    blob(hx, hy, r, t, am); c.strokeStyle = "rgba(232,206,150,.9)"; c.lineWidth = 2; c.stroke(); orbit(true);
    for (let i = drops.length; i--;) { const d = drops[i]; d.u += dt * .75; if (d.u >= 1) { drops.splice(i, 1); kick = 1; rings.push(0, .12); burst(46, 2.1); continue; } const e = d.u * d.u * (3 - 2 * d.u); for (let k = 0; k < 9; k++) { const [x, y] = at(d.r, Math.max(0, e - k * .014)); c.beginPath(); c.arc(x, y, 9 - k * .8, 0, 7); c.fillStyle = `rgba(200,165,106,${1 - k * .11})`; c.fill(); } }
    for (let i = sparks.length; i--;) { const s = sparks[i]; s.l -= dt * .75; if (s.l <= 0) { sparks.splice(i, 1); continue; } s.x += s.vx * dt; s.y += s.vy * dt; c.beginPath(); c.arc(s.x, s.y, s.r, 0, 7); c.fillStyle = s.g ? `rgba(200,165,106,${s.l})` : `rgba(51,160,150,${s.l * .8})`; c.fill(); }

    // the light that runs along the 30-day pulse
    const line = root.querySelector<SVGPathElement>("[data-pulse]"), dot = root.querySelector<SVGCircleElement>("[data-dot]");
    if (line && dot) {
      const L = line.getTotalLength(), u = still ? 1 : t * .07 % 1, g = L * .13;
      line.style.strokeDasharray = `${g} ${L}`; line.style.strokeDashoffset = String(-(u * (L + g) - g));
      const q = line.getPointAtLength(Math.min(L, u * (L + g))); dot.setAttribute("cx", String(q.x)); dot.setAttribute("cy", String(q.y));
    }
    frame = requestAnimationFrame(draw);
  }

  const watch = new ResizeObserver(measure);
  watch.observe(root);
  const orb = root.querySelector(".st-heart"); if (orb) watch.observe(orb);
  document.fonts?.ready.then(measure);
  measure(); frame = requestAnimationFrame(draw);
  return {
    stop: () => { cancelAnimationFrame(frame); watch.disconnect(); },
    measure,
    /** new sales: a gold drop runs down the rep's line into the orb */
    drop: (repId: string | null) => { const r = repId ? roads[repId] : undefined; if (r && !still) drops.push({ u: 0, r }); else { kick = 1; burst(30, 1.8); } },
    ripple: () => { kick = 1; rings.push(0); burst(16, 1.4); },
  };
}
