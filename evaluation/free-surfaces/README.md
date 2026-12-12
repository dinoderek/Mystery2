# Free surfaces and character probes

```bash
./dev eval blind-guess
./dev eval off-case-probes blueprints/clue-graph/missing-blue-rosette.json
./dev eval off-case-probes --spent 5
```

Both commands select the committed cases by default, excluding the mock.
Each prints its planned calls before starting; `--dry-run` spends none.
Bindings, output folders and exit codes: `evaluation/README.md`.

Blind guesses default to up to three samples per case within the 15-call cap. The solver
receives only the opening, common knowledge, names, appearance, views, about
and suspect identities. Results report hits and chance, one divided by the
suspect count. Above-chance cases exit 2; repair only views or about, then rerun
only that case if the budget permits. Three samples are a diagnostic, not
statistical proof.

Probes ask each character three questions in one line: work or pastime,
an opinion of someone, and how something in their world works. The production
talk builder sees an authored mock greeting as prior context. One narrator call
per character and one judge call per case check voice, distinctness, leaks and
contradictions. Findings belong in the narration break library, preserving the
failed answer and its context.

Probes cap at 150 calls. Pass previous calls with `--spent`, including judge
regression calls sharing the budget. Retries are disabled. A plan exceeding
the remaining cap stops before any call. Results and exact prompts are saved,
including partial results if a call fails. Existing game judges retain their
separate break-library validation.
