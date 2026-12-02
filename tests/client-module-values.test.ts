import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

/**
 * A server component that imports a plain value (a string, a constant, a helper) from a "use client" module gets a
 * client reference instead of the value. THEME_BOOT did this in app/layout.tsx: <head> then waited on a JS chunk
 * while hydrating, and every page failed with "Minified React error #418 (HTML)". Components (PascalCase) are fine.
 */
const SRC = path.resolve(__dirname, '../src');
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = path.join(d, f); return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(f) ? [p] : []; });
const isClient = (p: string) => /^\s*(\/\/[^\n]*\n\s*)*["']use client["']/.test(readFileSync(p, 'utf8'));
const resolve = (spec: string, from: string) => {
  const base = spec.startsWith('@/') ? path.join(SRC, spec.slice(2)) : spec.startsWith('.') ? path.resolve(path.dirname(from), spec) : null;
  if (!base) return null;
  return ['', '.ts', '.tsx', '/index.ts', '/index.tsx'].map((e) => base + e).find((p) => existsSync(p) && statSync(p).isFile()) ?? null;
};

describe('server files and "use client" modules', () => {
  it('import only components from client modules, never plain values', () => {
    const files = walk(SRC), client = new Set(files.filter(isClient)), bad: string[] = [];
    for (const f of files) {
      if (client.has(f)) continue;
      for (const m of readFileSync(f, 'utf8').matchAll(/import\s+(type\s+)?([^;]*?)\s+from\s+["']([^"']+)["']/g)) {
        const target = m[1] ? null : resolve(m[3], f);
        if (!target || !client.has(target)) continue;
        const named = /\{([^}]*)\}/.exec(m[2])?.[1].split(',') ?? [];
        for (const raw of named) {
          const n = raw.trim().split(/\s+as\s+/)[0].trim();
          if (n && !n.startsWith('type ') && !/^[A-Z][a-z]/.test(n)) bad.push(`${path.relative(SRC, f)} imports ${n} from ${path.relative(SRC, target)}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });
});
