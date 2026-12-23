// Repeatable random numbers from an attempt's secret seed. The same seed always
// builds the same task, so only the seed is stored. SHA-256 rather than a small
// generator: this code is public, and nobody should be able to work back from a
// task to its seed.
import { createHash } from "node:crypto";

export type Random = ReturnType<typeof randomFrom>;

export function randomFrom(seed: string) {
  let block = Buffer.alloc(0);
  let at = 0;
  let count = 0;
  const next = (): number => {
    if (at + 6 > block.length) {
      block = createHash("sha256").update(`${seed}:${count++}`).digest();
      at = 0;
    }
    const value = block.readUIntBE(at, 6);
    at += 6;
    return value / 2 ** 48;
  };
  /** A whole number from low to high, both included. */
  const int = (low: number, high: number) => low + Math.floor(next() * (high - low + 1));
  const pick = <T>(items: readonly T[]): T => items[int(0, items.length - 1)];
  const chance = (p: number) => next() < p;
  function shuffle<T>(items: readonly T[]): T[] {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i -= 1) {
      const j = int(0, i);
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }
  const sample = <T>(items: readonly T[], size: number): T[] => shuffle(items).slice(0, size);
  return { next, int, pick, chance, shuffle, sample };
}
