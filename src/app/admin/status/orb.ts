/* The drawing of «Status»: the beating orb, the ring of sales against target, the lines from the rep cards to it,
   and the dial round each card. Plain canvas and SVG work, outside React so that a frame never re-renders the screen. */
type Pt = [number, number];
const TAU = Math.PI * 2, TK = 40;
/** Where the lines meet the ring, in orb radii: just outside its ticks. */
const JOIN = 1.34;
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
    const a = root.getBoundingClientRect(), orb = root.querySelector<HTMLElement>(".st-heart"), main = root.querySelector<HTMLElement>(".st-main");
    if (!orb || !main) return;
    const h = orb.getBoundingClientRect(), cards = [...root.querySelectorAll<HTMLElement>("[data-card]")];
    hx = h.left - a.left + h.width / 2; hy = h.top - a.top + h.height / 2; hr = h.width * .365; roads = {};
    // side by side only: stacked under the orb there is nothing to join
    const one = cards[0]?.getBoundingClientRect(), beside = !!one && one.left >= h.right - 8 && one.top < h.bottom;
    // as sharp as the screen (phones have 3 dots to the pixel), and no taller than what is drawn
    const d = Math.min(3, devicePixelRatio || 1);
    W = a.width; H = Math.min(a.height, Math.ceil(beside ? Math.max(main.getBoundingClientRect().bottom - a.top, hy + hr * 2) : hy + hr * 2));
    cv.style.height = `${H}px`; cv.width = Math.round(W * d); cv.height = Math.round(H * d); c.setTransform(d, 0, 0, d, 0, 0);
    if (!beside) return;
    const box = cards.map(e => { const r = e.getBoundingClientRect(); return { id: e.dataset.card!, l: r.left - a.left, t: r.top - a.top, w: r.width, h: r.height }; });
    const inner = Math.min(...box.map(b => b.l)), end = (an: number): Pt => [hx + hr * JOIN * Math.cos(an), hy + hr * JOIN * Math.sin(an)];
    const gap = parseFloat(getComputedStyle(root.querySelector(".st-rack")!).rowGap) || 24;
    for (const b of box) {
      const mid = b.t + b.h / 2, near = b.l - inner < 8, above = mid < hy;
      // the further a card is from the orb's middle, the further round the ring it joins
      const an = Math.max(-.62, Math.min(.62, (mid - hy) / (hr * 2.6))), e = end(an);
      if (near) { const s: Pt = [b.l, mid], k = Math.max(14, (s[0] - e[0]) * .5); roads[b.id] = [s, [s[0] - k, s[1]], [e[0] + k, e[1]], e]; }
      // a card of the outer column runs along the gap between the rows, never behind another card
      else { const s: Pt = [b.l + b.w / 2, above ? b.t + b.h : b.t], y = s[1] + (above ? 1 : -1) * gap / 2, q = Math.max(-.9, Math.min(.9, (y - hy) / (hr * JOIN))), e2 = end(Math.asin(q)); roads[b.id] = [s, [s[0], y], [s[0] - b.w * .3, y], [inner, y], e2]; }
    }
  };
  // four points are one curve; a fifth adds a straight run to the ring
  const at = (r: Pt[], t: number): Pt => { if (r[4]) { if (t > .6) { const k = (t - .6) / .4; return [r[3][0] + (r[4][0] - r[3][0]) * k, r[3][1] + (r[4][1] - r[3][1]) * k]; } t /= .6; } const u = 1 - t; return [0, 1].map(k => u * u * u * r[0][k] + 3 * u * u * t * r[1][k] + 3 * u * t * t * r[2][k] + t * t * t * r[3][k]) as Pt; };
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
      const on = !S.dim || S.dim === id, tip = R[R.length - 1], teal = night ? "127,220,200" : "26,146,122", G = c.createLinearGradient(R[0][0], R[0][1], tip[0], tip[1]);
      G.addColorStop(0, `rgba(${teal},${on ? .25 : .08})`); G.addColorStop(1, `rgba(${teal},${on ? .75 : .18})`);
      c.beginPath(); c.moveTo(...R[0]); c.bezierCurveTo(...R[1], ...R[2], ...R[3]); if (R[4]) c.lineTo(...R[4]); c.strokeStyle = G; c.lineWidth = S.dim === id ? 3 : 2; c.lineCap = "round"; c.stroke();
      // a small socket where the line leaves the card and where it meets the ring
      for (const [p, q] of [[R[0], 4], [tip, 4.5 + beat]] as Array<[Pt, number]>) { c.beginPath(); c.arc(p[0], p[1], q, 0, TAU); c.fillStyle = night ? "#0d2f4b" : "#fff"; c.fill(); c.lineWidth = 2; c.strokeStyle = `rgba(${teal},${on ? .95 : .3})`; c.stroke(); }
      if (!still && on) for (let k = 0; k < 2; k++) { const u = (t * .16 + k / 2 + id.charCodeAt(0) * .07) % 1, [x, y] = at(R, u); c.beginPath(); c.arc(x, y, 2.8, 0, TAU); c.fillStyle = "#c8a56a"; c.globalAlpha = Math.sin(u * Math.PI); c.fill(); c.globalAlpha = 1; }
    }
    const gl = c.createRadialGradient(hx, hy, hr * .4, hx, hy, Math.max(hr, Math.min(hr * 1.75, hx, W - hx))); /* fades out before the edge of a narrow page */ gl.addColorStop(0, night ? `rgba(95,200,190,${.34 + beat * .2})` : `rgba(110,195,200,${.3 + beat * .2})`); gl.addColorStop(1, "rgba(110,190,210,0)"); c.fillStyle = gl; c.fillRect(hx - hr * 2, hy - hr * 2, hr * 4, hr * 4);
    for (let i = rings.length; i--;) { rings[i] += dt * .35; const a = rings[i]; if (a > 1) { rings.splice(i, 1); continue; } blob(hx, hy, hr * (1.34 + a * .5), t, .03, i); c.strokeStyle = night ? `rgba(226,196,136,${(1 - a) * .5})` : `rgba(168,128,58,${(1 - a) * .45})`; c.lineWidth = 2.6 * (1 - a) + .4; c.stroke(); }
    for (let i = 0; i < 100; i++) {
      const lit = i < Math.round(lv * 100), head = i === Math.round(lv * 100) - 1, a = -Math.PI / 2 - (i + .5) / 100 * TAU, wave = still ? 0 : Math.max(0, Math.sin(i * .42 - t * 1.3)) * .05 + Math.max(0, 1 - Math.abs((i / 100 - f * 1.15) * 9)) * .07 + beat * .02;
      const len = lit ? .1 + wave + (head ? .07 : 0) : .045, a0 = hr * 1.15, a1 = hr * (1.15 + len), x = Math.cos(a), y = Math.sin(a), m = i / Math.max(1, lv * 100);
      c.beginPath(); c.moveTo(hx + x * a0, hy + y * a0); c.lineTo(hx + x * a1, hy + y * a1); c.lineWidth = hr * (lit ? .03 : .018); c.lineCap = "round";
      c.strokeStyle = lit ? head ? (night ? "#ffe2a6" : "#a97c2f") : `hsl(${190 - m * 24} ${50 - m * 2}% ${night ? 58 + m * 8 : 42 - m * 8}%)` : night ? "rgba(170,212,238,.28)" : "rgba(9,35,61,.2)"; c.stroke();
    }
    if (S.need > 0) { const a = -Math.PI / 2 - Math.min(1, S.need) * TAU; c.beginPath(); c.arc(hx + Math.cos(a) * hr * 1.075, hy + Math.sin(a) * hr * 1.075, 4, 0, TAU); c.fillStyle = "#c8a56a"; c.fill(); }
    // the sphere: a deep glass ball lit from above, in a fine gold bezel with a light running round it
    const am = still ? 0 : .006 + beat * .008 + kick * .03;
    blob(hx, hy, r, t, am); c.save(); c.shadowColor = night ? "rgba(60,190,180,.5)" : "rgba(9,50,80,.38)"; c.shadowBlur = 40 + beat * 24; c.shadowOffsetY = night ? 0 : 18; c.fillStyle = "#0b3350"; c.fill(); c.restore();
    c.save(); blob(hx, hy, r, t, am); c.clip();
    const fill = (G: CanvasGradient) => { c.fillStyle = G; c.fillRect(hx - r * 1.1, hy - r * 1.1, r * 2.2, r * 2.2); };
    const base = c.createLinearGradient(hx, hy - r, hx, hy + r); base.addColorStop(0, "#1c6f86"); base.addColorStop(.5, "#0f4768"); base.addColorStop(1, "#0a2b49"); fill(base);
    ["#2aa08f", "#3fb0a4", "#1b6385"].forEach((q, i) => { const a = clock * (.16 + i * .04) * (i % 2 ? -1 : 1) + i * 2.1, x = hx + Math.cos(a) * r * .55, y = hy + Math.sin(a * 1.2) * r * .5, G = c.createRadialGradient(x, y, 0, x, y, r * (.9 + beat * .1)); G.addColorStop(0, `${q}b0`); G.addColorStop(1, `${q}00`); fill(G); });
    const mid = c.createRadialGradient(hx, hy, 0, hx, hy, r * .9); mid.addColorStop(0, "rgba(5,30,52,.55)"); mid.addColorStop(1, "rgba(5,30,52,0)"); fill(mid);
    // the lines that move inside it (the owner asked for them back): waves that swell with the beat, and three orbits with a light on each
    for (let w = 0; w < 6; w++) { c.beginPath(); for (let x = -1.05; x <= 1.06; x += .04) c.lineTo(hx + x * r, hy + (w - 2.5) * r * .29 + Math.sin(x * 3.4 + clock * (.55 + w * .09) + w) * r * (.1 + beat * .06)); c.strokeStyle = `rgba(214,244,246,${.17 + beat * .12})`; c.lineWidth = Math.max(1.2, hr * .008); c.stroke(); }
    for (let k = 0; k < 3; k++) {
      const tl = [-.42, .42, 1.35][k] + Math.sin(clock * .25 + k) * .12, rx = r * .97, ry = r * [.36, .32, .38][k], ct = Math.cos(tl), sn = Math.sin(tl), way = k % 2 ? -1 : 1;
      const pt = (u: number): Pt => [hx + Math.cos(u) * rx * ct - Math.sin(u) * ry * sn, hy + Math.cos(u) * rx * sn + Math.sin(u) * ry * ct];
      c.beginPath(); for (let i = 0; i <= 80; i++) c.lineTo(...pt(i / 80 * TAU)); c.strokeStyle = k === 1 ? "rgba(240,214,160,.3)" : "rgba(190,236,232,.24)"; c.lineWidth = Math.max(1.1, hr * .007); c.stroke();
      const u = clock * (.4 + k * .1) * way + k * 2;
      for (let j = 0; j < 12; j++) { const [x, y] = pt(u - j * .045 * way), quiet = Math.abs(y - hy) < r * .34 && Math.abs(x - hx) < r * .6 ? .25 : 1; c.beginPath(); c.arc(x, y, Math.max(.6, hr * .024 * (1 - j / 13)), 0, TAU); c.fillStyle = k === 1 ? `rgba(244,216,158,${quiet * (1 - j / 12)})` : `rgba(200,244,238,${quiet * (1 - j / 12)})`; c.fill(); }
    }
    const edge = c.createRadialGradient(hx, hy, r * .7, hx, hy, r * 1.01); edge.addColorStop(0, "rgba(3,18,34,0)"); edge.addColorStop(.82, "rgba(3,18,34,.38)"); edge.addColorStop(1, "rgba(3,18,34,.55)"); fill(edge);
    const rim = c.createRadialGradient(hx, hy + r * 1.02, 0, hx, hy + r * 1.02, r * .8); rim.addColorStop(0, `rgba(120,225,210,${.5 + beat * .2})`); rim.addColorStop(1, "rgba(120,225,210,0)"); fill(rim);
    c.save(); c.translate(hx, hy - r * .63); c.scale(1, .42); const top = c.createRadialGradient(0, -r * .25, 0, 0, 0, r * .68); top.addColorStop(0, "rgba(190,238,246,.42)"); top.addColorStop(.6, "rgba(170,228,240,.1)"); top.addColorStop(1, "rgba(170,228,240,0)"); c.fillStyle = top; c.beginPath(); c.arc(0, 0, r * .68, 0, TAU); c.fill(); c.restore();
    c.restore();
    const gold = c.createLinearGradient(hx - r, hy - r, hx + r, hy + r); gold.addColorStop(0, "#fbeecb"); gold.addColorStop(.35, "#c8a56a"); gold.addColorStop(.6, "#f3deae"); gold.addColorStop(1, "#a97c2f");
    blob(hx, hy, r, t, am); c.strokeStyle = gold; c.lineWidth = Math.max(2, hr * .017); c.stroke();
    if (!still) { const a = t * .5; c.lineCap = "butt"; for (let j = 0; j < 30; j++) { const q = a - j * .03; c.beginPath(); c.arc(hx, hy, r, q - .031, q); c.lineWidth = Math.max(2, hr * .02); c.strokeStyle = `rgba(255,252,240,${.95 * (1 - j / 30)})`; c.stroke(); } }
    for (let i = drops.length; i--;) { const d = drops[i]; d.u += dt * .75; if (d.u >= 1) { drops.splice(i, 1); kick = 1; rings.push(0, .12); burst(46, 2.1); continue; } const e = d.u * d.u * (3 - 2 * d.u); for (let k = 0; k < 9; k++) { const [x, y] = at(d.r, Math.max(0, e - k * .014)); c.beginPath(); c.arc(x, y, 9 - k * .8, 0, 7); c.fillStyle = `rgba(200,165,106,${1 - k * .11})`; c.fill(); } }
    for (let i = sparks.length; i--;) { const s = sparks[i]; s.l -= dt * .75; if (s.l <= 0) { sparks.splice(i, 1); continue; } s.x += s.vx * dt; s.y += s.vy * dt; c.beginPath(); c.arc(s.x, s.y, s.r, 0, 7); c.fillStyle = s.g ? `rgba(200,165,106,${s.l})` : `rgba(51,160,150,${s.l * .8})`; c.fill(); }

    // the light that runs along the 30-day pulse
    const line = root.querySelector<SVGPathElement>("[data-pulse]"), dot = root.querySelector<SVGPathElement>("[data-dot]");
    if (line && dot) {
      const L = line.getTotalLength(), u = still ? 1 : t * .07 % 1, g = L * .13;
      line.style.strokeDasharray = `${g} ${L}`; line.style.strokeDashoffset = String(-(u * (L + g) - g));
      const q = line.getPointAtLength(Math.min(L, u * (L + g))); dot.setAttribute("d", `M${q.x} ${q.y}h.01`);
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
