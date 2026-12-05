/**
 * How much of the calls' input the model CLI read from its prompt cache, the
 * number a cache regression moves: a run's summary prints it per role
 * (`cacheLines`), and `perf report` shows it per step (`report-data.ts`).
 *
 * A call's input is its uncached input, its cache reads and its cache writes
 * added. Calls without cache counts (no tokens, or a CLI that folds the cache
 * into input) are left out.
 */

import type { Tokens } from "../core/result.ts";
import type { CallRow } from "./record.ts";

export interface CacheUse {
  calls: number;
  read: number;
  written: number;
  /** Every input token: uncached, read and written. */
  input: number;
  /** `read` over `input`; null when no call had input. */
  share: number | null;
}

type Cached = Tokens & { cache_read: number; cache_write: number };

/** The cache use of calls, from their token counts; a call without cache counts is skipped. */
export function cacheUse(tokens: ReadonlyArray<Tokens | null>): CacheUse {
  const counted = tokens.filter((each): each is Cached => each !== null && each.cache_read !== null && each.cache_write !== null);
  const read = counted.reduce((total, each) => total + each.cache_read, 0);
  const written = counted.reduce((total, each) => total + each.cache_write, 0);
  const input = counted.reduce((total, each) => total + each.input + each.cache_read + each.cache_write, 0);
  return { calls: counted.length, read, written, input, share: input === 0 ? null : read / input };
}

/** One line per role of a run's calls that reported tokens, in role order. */
export function cacheLines(calls: readonly Pick<CallRow, "role" | "tokens">[]): string[] {
  const roles = [...new Set(calls.map((call) => call.role))].sort();
  return roles.flatMap((role) => {
    const use = cacheUse(calls.filter((call) => call.role === role).map((call) => call.tokens));
    if (use.share === null) return [];
    const number = (value: number) => value.toLocaleString("en-US");
    return [
      `[eval] cache, ${role}: ${use.calls} call(s), ${number(use.read)} read, ${number(use.written)} written, ` +
        `${number(use.input)} input in all; ${Math.round(use.share * 100)}% of input read from cache`,
    ];
  });
}
