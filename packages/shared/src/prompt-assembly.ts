/**
 * Wording a prompt shares with other prompts or code, stated once and put in
 * when the prompt is read: the case format (`case-format`), the bar
 * (`the-bar`) and the story principles (`story-principles.ts`).
 *
 * A prompt source names a fragment on a line of its own: `{{fragment: name}}`
 * for its text, `{{quote: name}}` for its text as a Markdown quote. A fragment
 * is `packages/shared/prompts/<name>.md`, or one stated in code that the
 * narrator's prompts also quote (`the-bar`). `{{principle: id}}`,
 * `{{principles: all|<judge id>}}` and `{{questions: all}}` put in the
 * principles (`story-principles.ts`).
 * Every reader of these prompts reads them assembled: the loaders, the word
 * budgets, the judge versions and the agents' workspaces
 * (`scripts/assemble-prompt.mjs`).
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { THE_BAR } from "./clue-graph-bar.ts";
import { principlesFragment } from "./story-principles.ts";

/** Where the Markdown fragments live, one `<name>.md` each. */
export const FRAGMENT_DIR = fileURLToPath(new URL("../prompts/", import.meta.url));

/** Fragments stated in code, because a prompt built in code quotes them too. */
const CODE_FRAGMENTS: Readonly<Record<string, string>> = { "the-bar": THE_BAR };

/** A fragment line: `{{fragment: name}}`, `{{quote: name}}`, or a principles marker. */
const MARKER = /^\{\{(fragment|quote|principle|principles|questions): ([a-z0-9_]+(?:-[a-z0-9_]+)*)\}\}$/;

/** The width a quoted fragment is wrapped to, `> ` included. */
const QUOTE_WIDTH = 78;

/** A fragment's text, without its trailing newline. Throws for a name with no fragment. */
export function fragment(name: string): string {
  if (Object.hasOwn(CODE_FRAGMENTS, name)) return CODE_FRAGMENTS[name];
  const file = path.join(FRAGMENT_DIR, `${name}.md`);
  if (!fs.existsSync(file)) throw new Error(`No prompt fragment "${name}": expected ${file}`);
  return fs.readFileSync(file, "utf8").replace(/\n+$/, "");
}

/** Text as a Markdown quote, each paragraph wrapped to QUOTE_WIDTH. */
export function quote(text: string): string {
  return text
    .split(/\n\s*\n/)
    .map((paragraph) => {
      const lines: string[] = [];
      let line = ">";
      for (const word of paragraph.split(/\s+/).filter(Boolean)) {
        if (line !== ">" && line.length + 1 + word.length > QUOTE_WIDTH) {
          lines.push(line);
          line = ">";
        }
        line += ` ${word}`;
      }
      lines.push(line);
      return lines.join("\n");
    })
    .join("\n>\n");
}

/** A prompt source with each fragment line replaced by the fragment. Throws for an unknown fragment. */
export function assemblePrompt(source: string): string {
  return source
    .split("\n")
    .map((line) => {
      const marker = MARKER.exec(line);
      if (!marker) return line;
      const [, kind, name] = marker;
      if (kind === "principle" || kind === "principles" || kind === "questions") return principlesFragment(kind, name);
      const text = fragment(name);
      return kind === "quote" ? quote(text) : text;
    })
    .join("\n");
}

/** The shared fragments a prompt source names, put in or quoted, in order; a principles marker is none. */
export function fragmentsNamed(source: string): string[] {
  return source.split("\n").flatMap((line) => {
    const marker = MARKER.exec(line);
    return marker && (marker[1] === "fragment" || marker[1] === "quote") ? [marker[2]] : [];
  });
}

/** A prompt file, read and assembled. */
export function readAssembled(file: string): string {
  return assemblePrompt(fs.readFileSync(file, "utf8"));
}
