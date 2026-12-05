/**
 * Whether a model call has begun answering, read from the CLI events its
 * wrapper streams to `EVAL_STREAM_FILE`.
 *
 * The model starts answering only once it has read the whole prompt, and from
 * then on the prompt is in the CLI's cache. The Claude CLI's events that show
 * it answering are listed below: `system`/`thinking_tokens` while it thinks,
 * then `assistant`, `stream_event` or `result`. Its `system`/`init` is written
 * before the request is sent, and any other CLI's events (Codex's
 * `thread.started`, `turn.started`, ...) are not read: a call whose stream
 * never shows one ends instead, and its end is the signal (`warm-first.ts`).
 */

import { readFileSync } from "node:fs";

/** How often the stream file is read while the call runs. */
const POLL_MS = 200;

/** The Claude CLI events that come only once the model is answering. */
const ANSWERING_TYPES = new Set(["assistant", "stream_event", "result"]);
const ANSWERING_SYSTEM_SUBTYPES = new Set(["thinking_tokens"]);

/** Whether one stream line is an event that shows the model answering. */
export function showsAnswering(line: string): boolean {
  let event: unknown;
  try {
    event = JSON.parse(line);
  } catch {
    return false;
  }
  if (!event || typeof event !== "object") return false;
  const { type, subtype } = event as { type?: unknown; subtype?: unknown };
  if (typeof type !== "string") return false;
  if (type === "system") return typeof subtype === "string" && ANSWERING_SYSTEM_SUBTYPES.has(subtype);
  return ANSWERING_TYPES.has(type);
}

/** Whether a stream file's complete lines show the model answering. */
export function streamShowsAnswering(text: string): boolean {
  const complete = text.slice(0, text.lastIndexOf("\n") + 1);
  return complete.split("\n").some((line) => line.trim() !== "" && showsAnswering(line));
}

/**
 * Calls `onStart` once, when `streamFile` first shows the model answering.
 * Returns the function that stops watching; call it when the wrapper ends.
 */
export function watchAnswerStart(streamFile: string, onStart: () => void): () => void {
  const timer = setInterval(() => {
    let text: string;
    try {
      text = readFileSync(streamFile, "utf8");
    } catch {
      return; // not written yet
    }
    if (!streamShowsAnswering(text)) return;
    clearInterval(timer);
    onStart();
  }, POLL_MS);
  return () => clearInterval(timer);
}
