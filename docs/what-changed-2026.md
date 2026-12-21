# Mystery2 · What changed in 2026

Mystery2 separates three jobs. The generator decides what happened, the game engine tracks what the detective has discovered, and the narrator decides how to tell it. The evaluation framework tests each part separately and then plays through complete cases.

## Rebuilding the foundations

### 30 August · Replace Supabase with a local application

We [removed Supabase](https://github.com/dinoderek/Mystery2/commit/d8fe88c706281184133e83d9ae1a7b41a8557a8b) and moved the game, web interface and API into one Node.js process. SQLite stores profiles and saved games. Case files and artwork live on disk. The same application can run on a family computer or a home server, with a choice of AI providers for narration.

### 22 November · Move player-facing prose out of the blueprint

The [new blueprint format](https://github.com/dinoderek/Mystery2/commit/185d9309f41d86c052e24ca8a740be2adaff5dec) describes the facts behind each scene, clue and character. The [narrator writes the opening, dialogue and descriptions](https://github.com/dinoderek/Mystery2/commit/32be6c94d405b4d58f9e19883d26a9e6cb318f7e) during play. A single case can now serve readers of different ages. When a clue appears, the engine saves its notebook wording so it stays consistent when the player returns.

## Building the evaluation framework

### 24 May · Give case generation and review separate harnesses

We gave the [generator](https://github.com/dinoderek/Mystery2/commit/7385a5c74452b1b240cfe2345f8f634c27e6c828) a workspace where it could draft a blueprint, run a validator and correct errors. Each [blueprint judge](https://github.com/dinoderek/Mystery2/commit/d18f83aa7b01f69d7f0dc3843105ae3be91ae005) got its own instructions and a check on the evidence it cited. On 5–6 December we added [parallel](https://github.com/dinoderek/Mystery2/commit/e321b534b236766793c92aa60b81b62ea4bbe82f) and [sequential](https://github.com/dinoderek/Mystery2/commit/9e73e57a364e898828cf2f517ea8ffa99bbb600d) teams of authors. We could then compare three approaches using the same underlying mystery and [revise only the plans affected by a fault](https://github.com/dinoderek/Mystery2/commit/3697da305cb2dc094be053914c4bcf8b68c84b17).

### 20–28 June · Evaluate both recorded games and individual narrator roles

The [first narration judge](https://github.com/dinoderek/Mystery2/commit/bcc031ae59e0a1f94aa92c6905d36a8efb0835c0) compared a saved game with its blueprint to spot invented facts. A second harness could [replay one turn with a fixed history](https://github.com/dinoderek/Mystery2/commit/7f0e51b1d1a79de8d70ef795d097f8c2cce80ffe), making it possible to compare prompts and models on the same question. On 23 August we [shared prompt construction with the game](https://github.com/dinoderek/Mystery2/commit/567a7301d9da2874f8d11f728531320a3b11e084) and [covered all nine narrator interactions then in use](https://github.com/dinoderek/Mystery2/commit/7ce97b5ed8b2cdb81fee8a32c9272016985ecca0).

### 29–30 September · Add self-play and reproducible tests

An [AI detective](https://github.com/dinoderek/Mystery2/commit/daf11c3e16d3c93bb960c6387aef9a6cff967772) began playing complete games against the real server. We could [replay its moves](https://github.com/dinoderek/Mystery2/commit/8f9785fe0f45f0844edf07190bdfc6ef171c4f35) and [grade the resulting narration](https://github.com/dinoderek/Mystery2/commit/0034c82ea005ca01aa7272268eb30be4dde233b8). On 14 November we brought the four harnesses together under [one judge registry](https://github.com/dinoderek/Mystery2/commit/2a0845ac9c06f1a93cf10474762dfdc4f48757ad) and [model runner](https://github.com/dinoderek/Mystery2/commit/7221698b8d4993b3e62c6704e375589ecace6a3f). On 26 November [automatic recording](https://github.com/dinoderek/Mystery2/commit/3e81a52e456dcb58d18c65e10f92a1efa17aef32) made human playtests easier to review. In a [5 December test](https://github.com/dinoderek/Mystery2/commit/537e13b6f582b31c0a202593065b52bc5caa75a2), the judges caught only three of seven faults from a real game. We kept all four misses as regression tests.

## Reading level and usability

### 28 June · Replace the long introduction with a notebook

The opening used to list every character and location. Once it scrolled away, the player had to find it again. The [first notebook](https://github.com/dinoderek/Mystery2/commit/78f21a803c48d660e3cce6fb3fbcff4abf9dff6e) kept the case summary, people, places and discoveries available throughout play. On 14 December we [linked related clues](https://github.com/dinoderek/Mystery2/commit/e5061d1fb0b6251bb657febd01be3e0fc2c125fc) once the player had both, so the notebook could show a contradiction without giving away the next lead.

### 28 June · Control language and length separately

We introduced [age-specific language guidance](https://github.com/dinoderek/Mystery2/commit/4964a5e6d5687085b516958830eb6db683776834) and later [moved reading age to the player’s profile](https://github.com/dinoderek/Mystery2/commit/4486445121ff4e7aa44e62a014ee38dbb827192d) on 26 November. Vocabulary and sentence complexity depend on age. The amount of text also depends on the action. For a six-year-old, the [current targets](../packages/shared/src/age-profile.ts) suggest about 10 words for an empty search and 30 for an arrival. On 4 December we made [complete clues take priority over length](https://github.com/dinoderek/Mystery2/commit/782dfecc17d1a8d6ec30018ec22686c7b80a8f88). On 12 December players gained [saved font, text size and layout preferences](https://github.com/dinoderek/Mystery2/commit/8016557a92b16cdec42927d94bf66dca086bc34f).

## Clue graphs, lies and improvisation

### 21–23 November · Make the clue graph the case format

June’s [clue dependencies](https://github.com/dinoderek/Mystery2/commit/0e92ded44938fecb6f3ad2619a91baa2e8415929) let one discovery unlock another. In November the [graph became the basis of the whole case](https://github.com/dinoderek/Mystery2/commit/aa94f9324bb210d11467ba5ef84d8208767b98c6), connecting searches, testimony, retractions and conclusions. A validator can follow the available paths and flag unreachable evidence before anyone plays. On 23 November we [retired the older case formats](https://github.com/dinoderek/Mystery2/commit/2e7ca591b6abbd7c8a1a9c89f45662b7f6391cb9).

### 29 November · Let the narrator improvise without another model call

Characters can [invent incidental details](https://github.com/dinoderek/Mystery2/commit/134284d791f71ad0adbdece44284de19a63a4182) about their lives. The engine [saves those details](https://github.com/dinoderek/Mystery2/commit/69267cd5c141bb97bbc597e79013086ad1875c4a) and supplies them in later scenes. To keep response times down, a normal [conversation or search](../packages/game-engine/src/turn/resolve-clue-graph.ts) returns the prose, clue IDs, notebook entries and new details in one model response. The engine checks the result locally. The narration judges run separately, outside the player’s turn.

### 16–17 December · Represent lies and retractions explicitly

In one playtest a character invented an arcade visit as an alibi. The case had no evidence that could disprove it. We made [every lie that affects the solution part of the blueprint](https://github.com/dinoderek/Mystery2/commit/2a63635115207138f974c69019ac9a029487ea7b), linked to evidence that can expose it. We also [changed how witnesses give decisive testimony](https://github.com/dinoderek/Mystery2/commit/9df346155cfe480c6f971312051732c439147da7) so a witness can describe their own movements while withholding the detail that disproves someone else’s alibi until the detective presents evidence.

---

[Back to Mystery2](../README.md)  ·  [Development diary](../docs/diary.md) *Contains case spoilers.*
