export const DOCTOR_REQUEST_FIELDS = ["name", "clinic_name", "city", "specialty", "classification", "phone", "email"] as const;

/** Pure: the doctor fields an approved "update" request really changes — non-empty in the request and different from the doctor now. */
export function doctorUpdateFields(current: Record<string, unknown>, payload: Record<string, unknown>) {
  const out: Record<string, string> = {};
  for (const k of DOCTOR_REQUEST_FIELDS) {
    const next = String(payload?.[k] ?? "").trim();
    if (!next) continue;
    if (next !== String(current?.[k] ?? "").trim()) out[k] = next;
  }
  return out;
}
