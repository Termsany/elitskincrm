/**
 * The one client-side fetch wrapper: JSON in (or FormData as is), JSON out, never throws.
 * `error` is the server's Arabic message, or a generic Arabic one when the network or the body fails.
 */
export type ApiResult<T = unknown> =
  | { ok: true; status: number; data: T; error: null }
  | { ok: false; status: number; data: T | null; error: string };

export async function api<T = unknown>(url: string, opts: { method?: string; body?: unknown } = {}): Promise<ApiResult<T>> {
  const { method = opts.body === undefined ? "GET" : "POST", body } = opts;
  const init: RequestInit = { method, cache: "no-store" };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) { init.body = JSON.stringify(body); init.headers = { "content-type": "application/json" }; }
  const res = await fetch(url, init).catch(() => null);
  if (!res) return { ok: false, status: 0, data: null, error: "تعذر الاتصال، تحقق من الشبكة وحاول مرة أخرى" };
  const data = await res.json().catch(() => null) as T | null;
  if (res.ok) return { ok: true, status: res.status, data: data as T, error: null };
  const msg = data && typeof data === "object" && "error" in data && typeof (data as { error: unknown }).error === "string" ? (data as { error: string }).error : "";
  return { ok: false, status: res.status, data, error: msg || "تعذر تنفيذ الطلب، حاول مرة أخرى" };
}
