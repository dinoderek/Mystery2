// The share of input read from the prompt cache, as a run's summary prints it
// per role and `perf report` shows it per step: the number a cache regression
// moves.

import { describe, expect, it } from "vitest";

import { cacheLines, cacheUse } from "../../../evaluation/perf/cache-share.ts";

const first = { input: 2, output: 900, cache_read: 0, cache_write: 25_000 };
const later = { input: 2, output: 800, cache_read: 21_000, cache_write: 4_000 };

describe("cacheUse", () => {
  it("adds reads and writes, and reads over every input token", () => {
    expect(cacheUse([first, later])).toEqual({ calls: 2, read: 21_000, written: 29_000, input: 50_004, share: 21_000 / 50_004 });
  });

  it("leaves out calls without tokens, or without cache counts", () => {
    const folded = { input: 9_000, output: 10, cache_read: null, cache_write: null };
    expect(cacheUse([null, folded, later])).toEqual({ calls: 1, read: 21_000, written: 4_000, input: 25_002, share: 21_000 / 25_002 });
  });

  it("has no share when no call had input", () => {
    expect(cacheUse([]).share).toBeNull();
    expect(cacheUse([{ input: 0, output: 1, cache_read: 0, cache_write: 0 }]).share).toBeNull();
  });
});

describe("cacheLines", () => {
  it("prints one line per role with cache counts, in role order", () => {
    const lines = cacheLines([
      { role: "narrator", tokens: { input: 100, output: 5, cache_read: null, cache_write: null } },
      { role: "judge", tokens: first },
      { role: "judge", tokens: later },
      { role: "investigator", tokens: { input: 10, output: 1, cache_read: 30, cache_write: 0 } },
    ]);
    expect(lines).toEqual([
      "[eval] cache, investigator: 1 call(s), 30 read, 0 written, 40 input in all; 75% of input read from cache",
      "[eval] cache, judge: 2 call(s), 21,000 read, 29,000 written, 50,004 input in all; 42% of input read from cache",
    ]);
  });
});
