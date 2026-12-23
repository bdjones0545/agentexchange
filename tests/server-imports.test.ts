import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

// Vercel runs api/*.ts as plain Node ES modules, which cannot resolve a relative
// import without its extension. Vite and vitest can, so only this test catches it.
// An extensionless "./metaPixel" in src/lib/googleAnalytics.ts took down every
// server-rendered page on 2026-12-09 (ERR_MODULE_NOT_FOUND).
const root = resolve(__dirname, "..");
const relativeImport = /(?:^|[\s;])(?:import|export)\s[^'"]*?from\s*['"](\.{1,2}\/[^'"]+)['"]|import\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/gm;

function sourceFor(specifier: string, from: string): string | null {
  const target = resolve(dirname(from), specifier);
  for (const candidate of [target.replace(/\.js$/, ".ts"), target.replace(/\.js$/, ".tsx"), target]) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function serverGraph(): Map<string, string[]> {
  const entries = readdirSync(join(root, "api")).filter((name) => name.endsWith(".ts")).map((name) => join(root, "api", name));
  const bad = new Map<string, string[]>();
  const seen = new Set<string>();
  const queue = [...entries];
  while (queue.length) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(relativeImport)) {
      const specifier = match[1] ?? match[2];
      if (!/\.(js|mjs|cjs|json)$/.test(specifier)) {
        bad.set(relative(root, file), [...(bad.get(relative(root, file)) ?? []), specifier]);
      }
      const next = sourceFor(specifier, file);
      if (next && /\.(ts|tsx)$/.test(next)) queue.push(next);
    }
  }
  return bad;
}

describe("modules the serverless functions load", () => {
  it("give every relative import a file extension", () => {
    expect(Object.fromEntries(serverGraph())).toEqual({});
  });

  it("reach the analytics modules, so the check covers them", () => {
    const reached = new Set<string>();
    const queue = readdirSync(join(root, "api")).filter((name) => name.endsWith(".ts")).map((name) => join(root, "api", name));
    while (queue.length) {
      const file = queue.pop()!;
      if (reached.has(file)) continue;
      reached.add(file);
      for (const match of readFileSync(file, "utf8").matchAll(relativeImport)) {
        const next = sourceFor(match[1] ?? match[2], file);
        if (next && /\.(ts|tsx)$/.test(next)) queue.push(next);
      }
    }
    const names = [...reached].map((file) => relative(root, file));
    expect(names).toContain("src/content/legal.ts");
    expect(names).toContain("src/lib/googleAnalytics.ts");
    expect(names).toContain("src/lib/metaPixel.ts");
  });
});
