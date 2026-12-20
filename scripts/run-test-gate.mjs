/**
 * The test gate: `npm test`, `./dev test [step ...]`. The runner, its phases
 * and its outputs are described in `scripts/lib/test-gate.mjs`.
 */

import { runGate } from "./lib/test-gate.mjs";

process.exit(await runGate({ names: process.argv.slice(2) }));
