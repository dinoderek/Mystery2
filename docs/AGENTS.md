# Docs: what the gate checks

- **References must exist.** A path, `npm run` script or relative link that
  does not exist fails `doc-refs`.
- **Word budgets.** Every `.md` but the diary needs a row in `docs/word-budgets.tsv`.
  Raising a budget is the operator's decision; trim instead. From 90% the
  check warns: plan a split then.
- **A doc earns its place.** Write one only for rules the code does not
  make obvious and that span code locations.
- **One owner per topic.** Link to the owning doc; do not restate it. Describe
  rules and reasons, not what one file already shows.

Detail: `docs/testing.md`.
