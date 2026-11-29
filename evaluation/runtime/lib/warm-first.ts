/**
 * Warm-first: within one run, the first model call with a given system prompt
 * finishes before any other call with that system prompt starts.
 *
 * The model CLI caches a system prompt it is sent, so the calls after the first
 * read it from cache. Started together, every one of them would write it
 * instead. So the first call with a system prompt goes alone, and the others
 * wait until it has finished, passed or failed, then run freely. Calls with
 * other system prompts are never held.
 *
 * One gate serves a whole run; it keeps nothing between runs. It is logged
 * twice at most per system prompt: when the first call is first waited on, and
 * when that call failed, since the calls waiting on it then start cold.
 */

import { createHash } from "node:crypto";

/** A call's outcome as the gate reads it: whether it finished well. */
interface Outcome {
  ok: boolean;
}

export class WarmFirst {
  /** By system prompt hash: the first call's end, which later calls wait for. */
  private readonly first = new Map<string, { done: Promise<void>; waitedOn: boolean }>();
  private readonly log: (line: string) => void;

  constructor(log: (line: string) => void = () => {}) {
    this.log = log;
  }

  /** Runs `call` as the first with this system prompt, or once the first has finished. `label` names it in the log. */
  async run<T extends Outcome>(label: string, systemPrompt: string, call: () => Promise<T>): Promise<T> {
    const key = createHash("sha256").update(systemPrompt).digest("hex");
    const first = this.first.get(key);
    if (first) {
      if (!first.waitedOn) {
        first.waitedOn = true;
        this.log(`${label}: waiting for the first call with its system prompt to fill the cache`);
      }
      await first.done;
      return call();
    }

    let release = () => {};
    const entry = { done: new Promise<void>((resolve) => (release = resolve)), waitedOn: false };
    this.first.set(key, entry);
    try {
      const outcome = await call();
      if (!outcome.ok && entry.waitedOn) this.log(`${label}: the first call with its system prompt failed; the calls waiting on it start cold`);
      return outcome;
    } finally {
      release();
    }
  }
}
