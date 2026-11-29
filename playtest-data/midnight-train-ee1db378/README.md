Hand-off data for building the narration break library; not for merging.

- `trace.json`: game ee1db378 (The Midnight Train, played 2026-11-28), extracted by `judge game`. Two changes were made to the saved case so it would load: the `action_count` column was added, and every character got the placeholder `does_not_know` entry "What other people did while they were not there to see it." Write real entries.
- `result.json`: today's `judge game` verdicts on it (four `gm_*` judges plus the mechanical checks).
- `transcript.txt`: the readable transcript, one turn per line (seq|action|input|narration).
