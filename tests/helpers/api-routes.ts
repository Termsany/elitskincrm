import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

export const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;
export type Method = (typeof METHODS)[number];
export type ApiRoute = { file: string; pattern: string; params: string[]; methods: Method[] };

const API_DIR = join("src", "app", "api");
const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(join(dir, e.name)) : e.name === "route.ts" ? [join(dir, e.name)] : []);

/** Every API route file with the HTTP methods it exports, read from the source (no handler is loaded). */
export function apiRoutes(): ApiRoute[] {
  return walk(API_DIR).sort().map(file => {
    const dir = relative(API_DIR, join(file, "..")).split(sep).join("/");
    const src = readFileSync(file, "utf8");
    const methods = METHODS.filter(m => new RegExp(`export\\s+(?:async\\s+)?(?:function|const)\\s+${m}\\b|export\\s*\\{[^}]*\\b${m}\\b[^}]*\\}`).test(src));
    return { file, pattern: `/api/${dir}`, params: [...dir.matchAll(/\[([^\]]+)\]/g)].map(x => x[1]), methods };
  });
}
/** "GET /api/plans/[id]" — the key used by the access table. */
export const routeKey = (method: string, pattern: string) => `${method} ${pattern}`;
