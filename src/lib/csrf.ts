/**
 * Cross-site request check for cookie-authenticated API writes. The session cookie is SameSite=Lax, which
 * still lets sibling subdomains (e.g. finance.eliteskinsa.com) send it, so writes must come from this origin.
 */
const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);
/** Machine routes authenticated by a bearer/x-api-key header, never by the cookie. */
const MACHINE = ["/api/shared/"];

const hostOf = (v: string | null | undefined) => {
  if (!v) return null;
  try { return new URL(v.includes("://") ? v : `https://${v}`).host.toLowerCase(); } catch { return null; }
};

export type CsrfInput = {
  method: string; path: string; hasSession: boolean;
  origin: string | null; secFetchSite: string | null;
  host: string | null; forwardedHost: string | null; publicHost?: string | null;
};

/** true → reject with 403. */
export function csrfBlocked(r: CsrfInput): boolean {
  if (SAFE.has(r.method.toUpperCase())) return false;
  if (!r.path.startsWith("/api/") || !r.hasSession) return false;
  if (MACHINE.some(p => r.path.startsWith(p))) return false;
  if (r.origin != null && r.origin !== "") {
    const o = hostOf(r.origin);
    if (!o) return true; // "null" or malformed origin
    const own = [r.host, r.forwardedHost?.split(",")[0]?.trim(), r.publicHost].map(hostOf).filter(Boolean);
    return !own.includes(o);
  }
  const site = (r.secFetchSite || "").toLowerCase();
  return site === "cross-site" || site === "same-site";
}
