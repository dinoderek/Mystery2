# Testing Strategy

## Layers

Unit tests cover logic; integration, against the built server under the mock
provider, covers endpoints, ownership, profiles, schema, content; E2E covers
journeys, over HTTP (`tests/api/e2e`), through the launcher on `prod`
(`tests/api/launcher`) and in the browser (`web/e2e`). Prefer
integration for backend behaviour. A change updates every suite it affects; helpers: `tests/testkit`.

**Browser projects.** `chromium` is Desktop Chrome and runs everything except
`web/e2e/touch/`. `phone` and `tablet` are Chromium with touch emulation
(`hasTouch`, `isMobile`) and run only `web/e2e/touch/`: those journeys `tap`,
never `click` or press a key. The browser runs without 3D; a file
proving a scene opts in at its top level
(`graphical-cases.test.ts`, `touch/scene-resize.test.ts`).

## The gate

`npm test` runs the steps in `scripts/lib/gate-steps.mjs`; `./dev test <step>...`
runs only those named.

**Every step runs everywhere.** The gate needs nothing beyond this repo. No
suite may be reported skipped; one that cannot start is a bug.

Integration and API E2E run against a production build (each server's own,
in `web/.test-builds/`), so a bundling failure shows; the build fails if it opens a database.

**Every test file runs in the gate, or is declared opt-in.** Each step names
its `roots` and `files` pattern; keep them in step with the runner's include
(and the `e2e-browser` root with `testDir` in `web/playwright.config.ts`).
Real-model suites sit in `live-ai/` folders, declared in `OPT_IN_SUITES` and
listed after the verdict. `gate-coverage` fails on a test file (untracked too)
nothing collects, or a step and `OPT_IN_SUITES` both do.

**Baselines only shrink.** `quality-baseline.json` and `imports-baseline.json`
hold today's offenders against the `quality` limits and
`scripts/lib/import-rules.mjs`: a new or stale entry fails. After a fix, prune with `npm run check:quality -- --prune` or
`npm run check:imports -- --prune`.

**One case format.** `tests/api/unit/one-case-format.test.ts` fails when any
file or path, untracked included, names a retired case format.

**Doc checks** fail the gate:

- `check:doc-refs` fails when any `AGENTS.md`, `QUICKSTART.md`, `docs/` or
  README names a path, `npm run` script or relative link that does not exist.
  A code span counts as a path only when its first segment is a real directory. Gitignored
  paths and harness templates are skipped.
- `check:word-budgets` fails when a Markdown file is over its row in
  `docs/word-budgets.tsv`, has no row, or a row names a missing file. Every
  `.md` but `docs/diary.md` counts, by `wc -w`.
  Symlinks such as `CLAUDE.md` answer to their target's row. A doc agents
  read (`AGENTS.md`, `QUICKSTART.md`, `docs/`, READMEs) is raised to about
  115% of its count when the operator agrees, and the check warns from 90%: plan the split then, in a
  docs-only change. A prompt, judge or template a run reads sits at its count
  rounded up to 50, since every run pays for its length. Raising a budget is
  the operator's decision.

A documentation-only change needs the doc checks green and its commands checked
by hand; the code suites are optional locally.

## Running

Integration and E2E suites share the worktree's port: run one at a
time ([`docs/local-infrastructure.md`](local-infrastructure.md)).

Live AI runs are optional: `test:*:live` scripts, judges, self-play,
generation and the break libraries. The authors choose which, if any, a change
earns; the PR says which ran and why. None replaces the gate; each calls only
an AI named in `ai.json` ([`docs/ai-configuration.md`](ai-configuration.md)),
and tolerates retriable `503`s.

## Reading results

Each `npm test` writes `test-results/<timestamp>/`: a log per step,
`summary.log` and `coverage.log`. The `Total` line in `summary.log` is the
verdict. For a failure, also read the server's stdout and Playwright's report.

## Capture

Only a caller that sets `ENGINE_GATE_CAPTURE` to a fresh ID
(`[A-Za-z0-9][A-Za-z0-9_-]{0,63}`) captures a run: Engine's `capture.sh`, or
by hand `sh <engine-build-skill>/capture.sh npm test`, which then runs
`engine gate record --capture <id>`, failed or not. Otherwise every command,
CI included, is unchanged and never touches Engine.

A capture first removes `.test-ai-results/summary.md` and empties
`.gate-reports/`; the steps `engine.toml` declares add JUnit, the unit steps
LCOV. After the verdict it publishes the steps that ran, the elapsed time and
the verdict. An unwritable report only warns, and Engine then records nothing
for that run; a concurrent capture runs uncaptured.

## Coverage

`coverage-floors.json` holds the floors; the `coverage-floors` step fails
when a project falls short or reads `not measured`. Anyone may raise a floor.
Lowering one, or excluding code, is the operator's decision: ask.

Only unit suites feed the numbers, and only the `coverage.include` globs in
`vitest.config.ts` and `web/vite.config.ts` count: a new source directory is
invisible until added. E2E drives an uninstrumented server, so endpoints and
components read 0%; act on a low file only when its boundary is unit. Every `./dev eval` command's main path runs in the gate on stub bindings.

## Evaluation snapshots

`eval-snapshots.test.ts` runs each evaluation harness with a stub model CLI
that keeps what it is sent, and compares every prompt and verdict on fixed
answers with `tests/api/unit/snapshots/evaluation/`; the generator prompt is
in `snapshots/generator/`. Re-record: `npm run test:snapshots:record`, and
read the diff; judge content is the operator's call.

## Golden transcripts

`tests/api/e2e/golden-transcripts.test.ts` plays fixed games over HTTP under
the mock narrator, comparing what the player sees with
`tests/api/e2e/golden/transcripts/`. Only `tests/testkit/src/golden/driver.ts`
knows how a line becomes requests. Changing the case or its context moves the
transcripts. Re-record with
`npm run test:golden:record` and review the diff.

## Writing tests

- **Isolation.** Each API run gets a temporary config root and database,
  never your play database. Each test creates its own profile with
  `setupApiTestAuth(tag)` and scopes assertions to its own identifiers. Anything that opens a database gets an explicit path,
  never `resolveDatabasePath()`.
- **Fixtures.** A test that plays a case plays the mock case,
  `blueprints/clue-graph/mock-case.json` (`tests/testkit/src/mock-case.ts`).
  Its scenes (`tests/testkit/src/mock-case-scenes.json`) are written into each
  test config root, since `blueprint-scenes/` ships none.
  Use the factories in `tests/testkit/src/fixtures.ts`; never
  hand-write an object for a shape with a Zod schema in `packages/shared/src/`.
  Factories parse at creation: pass only differing overrides. A new
  response type needs its factory. For a TypeScript-only shape, annotate the
  mock so `typecheck` catches drift.
- **Boundaries that stay proven** (`session-ownership.test.ts`,
  `unauthenticated.test.ts`, `request-validation.test.ts`). Ownership lives in
  the engine's repositories, with nothing beneath them, so integration must prove:
  - profile A reads and creates its own sessions; profile B can neither read nor
    mutate them through any endpoint taking a `game_id`;
  - every session endpoint rejects a missing cookie or unknown profile, and every
    shared-content endpoint answers without one;
  - image bytes are served only for images the blueprint references;
  - a missing or wrong field answers `400` naming it; a name outside the registry
    answers `404`.
- **No real model.** Integration and E2E run the mock: assert persisted side
  effects.
- **Mock by absence.** Mock narrates when the config root has no `ai.json`,
  the runners clear `AI_PROFILE`, and nothing is chosen. A live choice switches
  every test sharing the server, so make one only in the unit suites or on a
  server of the test's own (`tests/testkit/src/own-server.ts`); suites that
  choose reset to mock around each test. The runners also point the live
  backends at a closed port and a missing executable.
