import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { csrfBlocked } from "@/lib/csrf";
/** Scheduled jobs called by the server timers (each route checks CRON_SECRET or an admin session itself). */
const CRON_PATHS = ["/api/admin/morning-summary", "/api/admin/smart-daily", "/api/plans/auto", "/api/admin/daftra/sync", "/api/push/dispatch", "/api/reports/monthly/notify",
  "/api/admin/visits/daily-report", "/api/admin/reports/executive", "/api/competitors/research", "/api/admin/owner-alerts", "/api/admin/system-watch"];
export function proxy(req: NextRequest) {
  const path = req.nextUrl.pathname;
  const token = req.cookies.get("elite_session")?.value;
  const isAuth = !!token;
  if (csrfBlocked({ method: req.method, path, hasSession: isAuth, origin: req.headers.get("origin"), secFetchSite: req.headers.get("sec-fetch-site"),
    host: req.headers.get("host"), forwardedHost: req.headers.get("x-forwarded-host"), publicHost: process.env.PUBLIC_HOST || "crm.eliteskinsa.com" }))
    return NextResponse.json({ error: "طلب مرفوض" }, { status: 403 });
  // the path/method let the session apply the sales-manager scope (see lib/manager-scope); always set here, so a
  // client can never send its own values, public paths included
  const h = new Headers(req.headers); h.set("x-es-path", path); h.set("x-es-method", req.method);
  const next = () => NextResponse.next({ request: { headers: h } });
  const isLogin = path.startsWith("/login");
  const isPublic = path === "/sw.js" || path === "/manifest.webmanifest" || path.startsWith("/icons/") || path.startsWith("/brand/") || path.startsWith("/api/health") || path.startsWith("/api/auth") || path.startsWith("/api/shared/") || path === "/api/tasks/reminders" || path === "/api/calendar/reminders" || path === "/verify" || path === "/api/verify" || path === "/api/admin/visits/weekly-report" || CRON_PATHS.includes(path);
  if (isPublic) return next();
  // a cookie alone doesn't mean a live session (the account was stopped or its password changed): /login checks it itself
  if (!isAuth && !isLogin && path !== "/") return NextResponse.redirect(new URL("/login", req.url));
  return next();
}
export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
