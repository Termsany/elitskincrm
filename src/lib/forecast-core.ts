/**
 * «التوقعات» (pure part). F = the approved forecast, A = the actual sales before VAT.
 *   forecast_pct = 100 × A ÷ F (needs F > 0) · gap_i = F_i − A_i per clinic (a negative gap is «تجاوز»)
 *   priority_pct = 100 × the top positive gaps ÷ (F − A), needs a positive net gap; it may pass 100% when other
 *     clinics made up part of the shortfall
 *   after the month closes: WAPE = 100 × Σ|F_i − A_i| ÷ Σ|A_i| and bias = 100 × Σ(F_i − A_i) ÷ Σ|A_i| (positive = forecast
 *     too high). A clinic with no forecast is not treated as a forecast of zero: it is left out and counted apart.
 */
export type ClinicF = { clinic_id: string | null; clinic: string; forecast: number };
export type GapRow = { clinic_id: string | null; clinic: string; forecast: number; actual: number; gap: number };

export function gaps(frozen: ClinicF[], actual: Map<string, number>): { rows: GapRow[]; unforecast: number } {
  const key = (id: string | null) => id ?? "-";
  const rows = frozen.map(f => { const a = actual.get(key(f.clinic_id)) ?? 0; return { ...f, actual: Math.round(a), gap: Math.round(f.forecast - a) }; });
  const seen = new Set(frozen.map(f => key(f.clinic_id)));
  let unforecast = 0;
  for (const [k, v] of actual) if (!seen.has(k)) unforecast += v;
  return { rows: rows.sort((a, b) => b.gap - a.gap), unforecast: Math.round(unforecast) };
}

export function summary(F: number, A: number, rows: GapRow[], top = 5) {
  const net = F - A, positive = rows.filter(r => r.gap > 0);
  const topSum = positive.slice(0, top).reduce((s, r) => s + r.gap, 0);
  return {
    forecast_pct: F > 0 ? Math.round(A / F * 1000) / 10 : null,
    gap: Math.round(net),
    top_gap: Math.round(topSum),
    priority_pct: net > 0 ? Math.round(topSum / net * 100) : null,
    over: rows.filter(r => r.gap < 0).reduce((s, r) => s - r.gap, 0),
  };
}

/** Accuracy after the month closed, on the forecast clinics only. Null when nothing was sold to them. */
export function accuracy(rows: GapRow[]) {
  const den = rows.reduce((s, r) => s + Math.abs(r.actual), 0);
  if (!(den > 0)) return null;
  return { wape: Math.round(rows.reduce((s, r) => s + Math.abs(r.gap), 0) / den * 1000) / 10, bias: Math.round(rows.reduce((s, r) => s + r.gap, 0) / den * 1000) / 10 };
}
