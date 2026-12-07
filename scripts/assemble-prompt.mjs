#!/usr/bin/env node
// Prints a prompt source with its shared fragments put in
// (`packages/shared/src/prompt-assembly.ts`), as every reader of it sees it.
// The agents' workspace setups write their copy of a prompt with it.
//
//   node scripts/assemble-prompt.mjs <file>
import process from "node:process";

import { readAssembled } from "../packages/shared/src/prompt-assembly.ts";

const [file] = process.argv.slice(2);
if (!file) {
  process.stderr.write("Usage: node scripts/assemble-prompt.mjs <file>\n");
  process.exit(1);
}
process.stdout.write(readAssembled(file));
