/**
 * Whether a model call has begun answering, read from the CLI events its
 * wrapper streams to `EVAL_STREAM_FILE`.
 *
 * The model starts answering only once it has read the whole prompt, and from
 * then on the prompt is in the CLI's cache. So the first event after the
 * CLI's own start event (the Claude CLI's `system`/`init`, written before the
 * request is sent) means a later call with the same prefix reads it. A wrapper
 * that streams nothing never signals; its call's end is the signal instead
 * (`warm-first.ts`).
 */

import { readFileSync } from "node:fs";

/** How often the stream file is read while the call runs. */
const POLL_MS = 200;

/** Whether one stream line is an event past the CLI's start: any JSON object but `system`/`init`. */
export function showsAnswering(line: string): boolean {
  let event: unknown;
  try {
    event = JSON.parse(line);
  } catch {
    return false;
  }
  if (!event || typeof event !== "object") return false;
  const { type, subtype } = event as { type?: unknown; subtype?: unknown };
  return !(type === "system" && subtype === "init");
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
