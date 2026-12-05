/**
 * Warm-first: within one run, the first model call with a given system prompt
 * goes alone, and the other calls with that system prompt start once it has
 * filled the model CLI's cache.
 *
 * The Claude CLI caches the prompt up to the end of its system prompt, and up
 * to the end of its user message. Calls started together would each write the
 * system prompt; a call started once it is cached reads it instead. The
 * prompt is cached as soon as the model starts answering, which the call
 * signals by calling the `warmed` function it is handed (the runner's
 * `onAnswering`, `runner.ts`). A call that never signals releases the others
 * when it finishes, passed or failed. Calls with other system prompts are
 * never held.
 *
 * One gate serves a whole run; it keeps nothing between runs. It is logged
 * twice at most per system prompt: when the first call is first waited on, and
 * when that call failed before it signalled, since the calls waiting on it
 * then start cold.
 */

import { createHash } from "node:crypto";

/** A call's outcome as the gate reads it: whether it finished well. */
interface Outcome {
  ok: boolean;
}

interface First {
  done: Promise<void>;
  waitedOn: boolean;
  warmed: boolean;
}

export class WarmFirst {
  /** By system prompt hash: the first call's warm cache, which later calls wait for. */
  private readonly first = new Map<string, First>();
  private readonly log: (line: string) => void;

  constructor(log: (line: string) => void = () => {}) {
    this.log = log;
  }

  /**
   * Runs `call` as the first with this system prompt, or once the first has
   * warmed the cache. `call` is handed the function that says the cache is
   * warm; a call that is not the first is handed one that does nothing.
   * `label` names it in the log.
   */
  async run<T extends Outcome>(label: string, systemPrompt: string, call: (warmed: () => void) => Promise<T>): Promise<T> {
    const key = createHash("sha256").update(systemPrompt).digest("hex");
    const first = this.first.get(key);
    if (first) {
      if (!first.waitedOn && !first.warmed) {
        first.waitedOn = true;
        this.log(`${label}: waiting for the first call with its system prompt to fill the cache`);
      }
      await first.done;
      return call(() => {});
    }

    let release = () => {};
    const entry: First = { done: new Promise<void>((resolve) => (release = resolve)), waitedOn: false, warmed: false };
    this.first.set(key, entry);
    const warmed = () => {
      entry.warmed = true;
      release();
    };
    try {
      const outcome = await call(warmed);
      if (!outcome.ok && entry.waitedOn && !entry.warmed) {
        this.log(`${label}: the first call with its system prompt failed; the calls waiting on it start cold`);
      }
      return outcome;
    } finally {
      release();
    }
  }
}
