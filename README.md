# Mystery2

## The game

**Mystery2 is an AI-narrated text adventure for children.** Players search locations, question characters in their own words and present their evidence to a judge. AI-generated cases let families add new mysteries from short story briefs, with no fixed limit on the number of adventures.

- **Reading levels.** Each player has a reading age from 6 to 11. It controls vocabulary, sentence complexity and how much text the narrator writes per turn.
- **Detective’s notebook.** The notebook records discoveries and testimony, links clues that support or contradict each other and marks statements a character has withdrawn.

## The technology

The repository contains a local TypeScript game, a case generator and an evaluation framework. One Node.js process serves the SvelteKit interface and API. SQLite stores profiles, sessions and the history of each investigation.

- **Case generation.** A single AI author or a team working in parallel or in sequence turns a brief into a structured case file, called a blueprint. The team can revise individual parts of a case after review.
- **Blueprint judges.** Code checks that clues are reachable. Six AI judges assess the logic of the case, including what each character knows and whether the player can reasonably make each deduction.
- **Clue history.** A graph connects evidence, secrets, lies and retractions. The engine reconstructs the player’s notebook from the clues recorded on each turn.
- **Narrator roles.** Searches, conversations and accusations use separate prompts and output schemas. The narrator writes the prose during play, using the case facts and relevant history.
- **Narration judges.** Five AI judges review recorded games or individual turns for issues such as invented evidence, spoilers and clues revealed too early.
- **Evaluation harnesses.** Four tools share a model runner and judge registry. They evaluate blueprints, analyse recorded games, replay individual narrator roles and run full games with an AI detective.

## Links

[What changed in 2026](docs/what-changed-2026.md)

[Quickstart](QUICKSTART.md) · [Game rules](docs/game.md) · [Architecture](docs/architecture.md) · [Case generation](evaluation/generate/README.md) · [Narration](docs/ai-runtime.md) · [Evaluation](docs/evaluation-pipeline.md)
