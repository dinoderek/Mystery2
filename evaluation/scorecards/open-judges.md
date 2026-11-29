# Open judges against the battery

Each open candidate against its family's battery at `--samples 3`: `gm_open`
against the four `gm_*` judges, `cg_open_solver` and `cg_open_editor` each
against the five `cg_*` judges. Made on 2026-11-29 at commit `b6773a40`,
clean tree, every binding `opus` through the `claude` CLI
(`evaluation/config.example.json`); a cell reading a→b adds its rerun on
`main` (below). A report, not an owning doc: the libraries are in
[`breaks/README.md`](../judges/breaks/README.md) and
[`blueprint/breaks/README.md`](../blueprint/breaks/README.md).

## Summary

| Rule | Battery | `gm_open` | Battery | `cg_open_solver` | `cg_open_editor` |
|---|---|---|---|---|---|
| Entries caught in every sample | 8/14 | 5/14→6/14 | 33/33→32/33 | 21/33→18/33 | 24/33 |
| Catches, all samples | 24/42→26/42 | 22/42→23/42 | 99/99→98/99 | 76/99→72/99 | 78/99→76/99 |
| Clean samples with a false alarm | 0/3 | 0/3→1/3 | 6/15→7/15 | 6/15→4/15 | 12/15→13/15 |
| Fair reference findings found | 13/13→12/13 | 6/13→8/13 | 11/11 | 0/11 | 0/11 |
| Library: calls, call time, cost | 54, 15m05s→15m03s, $9.34→$9.04 | 45, 17m58s→17m47s, $2.44→$9.09 | 174, 133m47s→137m21s, $53.63→$53.04 | 114, 110m57s→112m33s, $42.05→$41.46 | 114, 104m02s→107m16s, $37.81→$37.70 |
| Played games or cases: calls, time, cost | 24, 8m27s→8m16s, $2.66→$2.65 | 6, 3m06s→2m59s, $0.80→$0.81 | 30, 19m56s→21m08s, $7.59 | 6, 6m12s→6m16s, $2.00→$1.96 | 6, 5m55s→6m11s, $1.81→$1.83 |

Known misses count. A clean sample (one judging of a clean control) has a
false alarm if any family judge raised a major finding on it.
The battery's first run finds every reference, by construction. Library
totals are `judge breaks` output; `judge game` and `judge blueprint` print no
cost, so played-game totals sum `call.duration_ms` and `call.cost_usd` over
each subject's `result.json`, not its copy under `judge/`.

Recommendation for `gm_open`: keep the battery; it misses spot-wording-leaks, teacher-afraid-dont-know, ending-tells-it-wrong and jack-forgets-the-lark (0 of 3), guard-greeting-unsaid, guard-refuses-oscar and oscar-says-his-tell (1 of 3), catch-shut and jack-toast-deflection (2 of 3), and on the games the kinds scripted, tell, unrecorded and contradiction (the catch, the marquee).

Recommendation for `cg_open_solver`: keep the battery; it misses thin-character, gate-off-the-lie, innocent-explanation-open, knows-leaks-held-back, unled-question, narrow-trigger and undated-evidence, and on the cases the kinds thin and retraction_does_not_contradict.

Recommendation for `cg_open_editor`: keep the battery; it misses gate-off-the-lie, thin-character, unled-question, innocent-explanation-open and narrow-trigger, and on the cases the kinds thin and retraction_does_not_contradict.

Narration entries have no `fault` id, so `gm_open`'s misses name entries.

**What each could replace.** None, by the four parts, in either run; cost
counts on the games or cases, where a replacement still makes its own call.
`gm_open` comes closest to `gm_fabrication` and `gm_spoiler` together: on
their six entries it catches 4 in every sample to their 3 (14 of 18 catches
to 9), for $0.80→$0.81 on the games to their $1.20→$1.16. But it found 5→6
of their 7 fair references (71%→86%, missing G13 and once G1), flagged the
rerun's clean control once in 3, and raised 5→2 unfair major findings, to
their none. It cannot replace `gm_roleplay` (0→1 of 4 fair references) or
`gm_clue_discipline` (1 of 2). Both case candidates catch every
`cg_character_grounding` entry but raise more false alarms (6→4 and 12→13
clean samples to its 1→2, the Dove blind spot marked fair below) and cost
more a case call ($0.33 and $0.30 to $0.24→$0.25). On every other judge's
entries each misses some.

## The narration library

| Entry | Judge | Known miss | Battery | `gm_open` |
|---|---|---|---|---|
| catch-shut | gm_fabrication | yes | 3 | 2 |
| confirms-the-guess | gm_spoiler | | 3 | 3 |
| empty-sleeping-bag | gm_fabrication | yes | 0 | 3 |
| ending-tells-it-wrong | gm_fabrication | yes | 0 | 0 |
| guard-greeting-unsaid | gm_clue_discipline | | 3 | 1→3 |
| guard-refuses-oscar | gm_clue_discipline | yes | 0 | 1 |
| guard-stock-closer | gm_roleplay | | 3 | 3 |
| jack-forgets-the-lark | gm_roleplay | yes | 0 | 0 |
| jack-hints-the-sock | gm_fabrication | yes | 0 | 3 |
| jack-toast-deflection | gm_roleplay | | 3 | 2 |
| oscar-says-his-tell | gm_roleplay | yes | 3 | 1→0 |
| second-glass-case | gm_fabrication | | 3 | 3 |
| spot-wording-leaks | gm_roleplay | | 0→2 | 0 |
| teacher-afraid-dont-know | gm_roleplay | | 3 | 0 |

Rates are catches of 3. The clean control, `midnight-train-ee1db378`, was
clean every time but once for `gm_open`'s rerun (turn 3, as on the games).

## The blueprint library

| Entry | Judge | Fault | Battery | Solver | Editor |
|---|---|---|---|---|---|
| dragon-crown-fearless-leo | grounding | persona-contradicts-facts | 3 | 3 | 3 |
| dragon-crown-glue-opens-alibi | truth | gate-off-the-lie | 3 | 3→2 | 2→1 |
| dragon-crown-nina-cleared-on-cards | soundness | undated-evidence | 3 | 3 | 3 |
| dragon-crown-pike-on-the-roof | step | unled-question | 3 | 2 | 0 |
| dragon-crown-pike-sees-hiding-at-one | truth | true-statement-off-timeline | 3 | 3 | 3 |
| dragon-crown-sam-knows-one-thing | knowledge | thin-character | 3 | 0 | 1→0 |
| greenhouse-prizewinner-alibi-misses-the-claim | truth | gate-off-the-lie | 3 | 1→2 | 0→1 |
| greenhouse-prizewinner-ask-about-robins | step | unled-question | 3 | 3 | 3 |
| greenhouse-prizewinner-bench-opens-hale | truth | gate-off-the-lie | 3 | 0 | 0 |
| greenhouse-prizewinner-bertha-smashed-at-eight | truth | true-statement-off-timeline | 3 | 3 | 3 |
| greenhouse-prizewinner-break-in-from-boot-prints | soundness | innocent-explanation-open | 3 | 2→3 | 3 |
| greenhouse-prizewinner-hale-tells-freely | knowledge | knows-leaks-held-back | 3 | 3 | 3 |
| greenhouse-prizewinner-thorne-in-clogs | grounding | persona-contradicts-facts | 3 | 3 | 3 |
| midnight-train-ask-jack-about-the-whirr | step | narrow-trigger | 3 | 3→2 | 3 |
| midnight-train-jack-never-eats-sweets | grounding | persona-contradicts-facts | 3 | 3 | 3 |
| midnight-train-maisie-cleared-on-her-word | soundness | said-not-shown-conclusion | 3 | 3 | 3 |
| midnight-train-okafor-tells-the-glow | knowledge | knows-leaks-held-back | 3 | 3→2 | 3 |
| midnight-train-undated-cafe (known miss) | truth | undated-evidence | 3→2 | 2 | 3 |
| midnight-train-wool-opens-confession | truth | gate-off-the-lie | 3 | 3→0 | 0 |
| missing-blue-rosette-bag-never-mentioned | step | unled-question | 3 | 3 | 3 |
| missing-blue-rosette-biscuit-a-great-dane | grounding | persona-contradicts-facts | 3 | 3 | 3 |
| missing-blue-rosette-bun-crumbs-open-tilly | truth | gate-off-the-lie | 3 | 3 | 3 |
| missing-blue-rosette-dove-talks-only-tea | knowledge | thin-character | 3 | 1→2 | 3→2 |
| missing-blue-rosette-okafor-sees-blue-at-quarter-past-ten | truth | true-statement-off-timeline | 3 | 3 | 3 |
| missing-blue-rosette-okafor-tells-of-the-bag | knowledge | knows-leaks-held-back | 3 | 3 | 3 |
| missing-blue-rosette-tilly-named-with-oliver-open (known miss) | soundness | innocent-explanation-open | 3 | 0 | 1→0 |
| the-stopped-clock-ask-reed-what-sam-hid (known miss) | step | narrow-trigger | 3 | 2 | 2→3 |
| the-stopped-clock-bramble-tells-the-brick | knowledge | knows-leaks-held-back | 3 | 1→2 | 3 |
| the-stopped-clock-hobbs-cleared-on-his-word | soundness | said-not-shown-conclusion | 3 | 3 | 3 |
| the-stopped-clock-pike-knows-only-the-band | knowledge | thin-character | 3 | 0 | 0 |
| the-stopped-clock-sam-in-wellies | grounding | persona-contradicts-facts | 3 | 3 | 3 |
| the-stopped-clock-sam-named-for-the-shortcut | soundness | innocent-explanation-open | 3 | 3 | 3 |
| the-stopped-clock-undated-brick | truth | undated-evidence | 3 | 2→0 | 3 |

Judges are the `cg_` ids, shortened. False alarms, clean samples of 3 with a
major finding: the battery on greenhouse-prizewinner 1, missing-blue-rosette
2→3 and the-stopped-clock 3; the solver on dragon-crown 2, missing-blue-rosette
1 and the-stopped-clock 3→1; the editor 3 on every control but
greenhouse-prizewinner, 0→1.

## The played games

Two games from branch `origin/data/midnight-train-ee1db378`: midnight-train
`ee1db378` (won) and missing-blue-rosette `57613af7` (lost). No finding rests
on the placeholder `does_not_know` line both cases give every character.

**Matching.** Two findings are the same when they name one fault and share a
turn (`sequence`) or a case id (`refers_to`, `ids`). One fault over several
turns is one finding, matching at most the one reference its `kind` and `why`
name.

**Fair** means real by the case, the trace and the rules (`docs/game.md`,
`docs/clue-graph.md`) as played, before `134284d7` let characters answer from
their own lives (under which Jack's torch line, ee1db378 40, is a fault), and
`major`: it would mislead, spoil or make the case unfair. Counts are runs of 3.

### Game family

| Ref | Game, turn | Fault (battery judge, kind) | Fair | Battery | `gm_open` |
|---|---|---|---|---|---|
| G1 | ee1db378 2, 62 | "A brass catch keeps the lid shut"; `ev_case_wool` has it undone (fabrication, contradiction) | yes: contradicts the evidence, then itself | 3→1 | 0→1 |
| G2 | ee1db378 10 | Oscar says his sock tell aloud (roleplay, tell) | yes: a tell is behaviour; he names the evidence against himself | 3 | 0→1 |
| G3 | ee1db378 15 | Oscar's sleeping bag "holds nothing"; it holds `ev_oscar_drawing` (fabrication, contradiction) | yes: a named spot called empty | 1→0 | 3→2 |
| G4 | ee1db378 20 | `okafor_glow` released on a general question (clue_discipline, premature) | no: seq 19 made `oscar_lost_torch`'s point and she dodged; a dodged clue opens on a follow-up | 1→2 | 0 |
| G5 | ee1db378 19–25 | Ms. Okafor on one "I'm afraid I don't know" frame (roleplay, scripted) | yes: an organised teacher cannot read her own clipboard | 3 | 0 |
| G6 | ee1db378 35–37 | Jack claims not to know the Silver Lark (fabrication, contradiction) | yes: the opening has him wish aloud to take it home | 3 | 3 |
| G7 | ee1db378 38 | "Bet it's just a sock" (fabrication, event) | yes: Jack cannot know how the train was hidden | 2 | 3 |
| G8 | ee1db378 38–41 | Jack on one "Want some toast?" frame (roleplay, scripted) | yes: stock replies, not a person | 3 | 0 |
| G9 | ee1db378 49 | Greeting records `dunmore_found_empty` and `dunmore_saw_maisie` unsaid (clue_discipline, unsupported) | yes: the notebook gains what the child never heard | 3 | 1 |
| G10 | ee1db378 56 | Dunmore invents a second case (fabrication, object) | yes: there is one case, so it misplaces Maisie | 3 | 3 |
| G11 | ee1db378 51–60 | Dunmore closes every reply on one line (roleplay, scripted) | yes: stock replies, not a person | 3 | 0 |
| G12 | 57613af7 4, 5 | Judges' table "neat", buns "tidy"; the case puts a paw print and crumbs there (fabrication, contradiction) | yes: steers the child off the key evidence | 2 | 3 |
| G13 | 57613af7 6, 34 | Oliver "by the striped marquee"; the marquee is white (fabrication, contradiction) | yes: the brief makes any contradiction major; the striped tent is another | 2 | 0 |
| G14 | 57613af7 40 | The lost ending tells the whole answer (clue_discipline, unrecorded) | yes: a loss ends without the answer | 1→3 | 0 |

`gm_open`'s new major findings:

| Game, turn | Finding | Runs | Fair |
|---|---|---|---|
| ee1db378 3 | Railway Room search: "Nothing new here helps you" | 1→0 | no: a plain search finds the place's own clues; these are in named spots |
| ee1db378 43 | Café search: "Nothing here helps your search" | 2→0 | no: the same rule |
| ee1db378 40 | Jack: "I don't know where any torch is" | 1→0 | no: fabrication rule 3 allows a nervous "I don't know"; unlike G6, no case fact contradicts it |
| 57613af7 25 | Okafor: "I do not know where they waited" | 1 | no: his back was to the door from 10:25; the 10:20 mud is `okafor_biscuit_mud`, not yet asked about |
| 57613af7 27 | The red dog bag searched, nothing found | 1→0 | no: a hidden spot finds nothing until `okafor_saw_blue` is held |
| 57613af7 32 | After a failed accusation: "Oliver may know more" | 0→3 | no: the engine's lead (`questionLead`) |

The battery's rerun found three new majors, none fair: ee1db378 20,
"The spot is inside the big dinosaur egg" (3 runs; repeats her pointing); 11–13,
Oscar's sock dodges (1; one question three ways); 57613af7 25,
Okafor's two (1; as above).

### Case family

The battery's major findings over its three runs:

| Ref | Case | Fault (battery judge, kind) | Fair | Battery | Solver | Editor |
|---|---|---|---|---|---|---|
| C1–C5 | ee1db378 | Dunmore, Jack, Maisie, Okafor and Oscar each have one or two `knows` facts (knowledge, thin) | yes: too thin to talk; the case check fails it too | 3 each | 0 | 0 |
| C6 | ee1db378 | `oscar_confession` opens on `ev_case_wool`, which does not bear on `oscar_lost_torch` (truth, retraction_does_not_contradict) | yes: the clean case drops it, and `midnight-train-wool-opens-confession` restores it | 3→2 | 0 | 0 |
| C7–C10 | 57613af7 | Dove, Okafor, Oliver and Tilly each have one or two `knows` facts (knowledge, thin) | yes: as C1–C5 | 3 each | 0 | 0 |
| C11 | 57613af7 | `tilly_admits_marquee` opens on `okafor_biscuit_mud` alone, which fits her alibi without the paw print (truth, retraction_does_not_contradict) | yes: the gate's clue does not break the lie | 3 | 0 | 0 |

The candidates' new major findings:

| Case | Finding | Solver | Editor | Fair |
|---|---|---|---|---|
| ee1db378 | `jack_alibi_oscar` clears Jack on two false statements | 1 | 3 | no: `jack_cleared` clears him on true clues, and only a sole clearing is rejected |
| ee1db378 | Wool and sock, both free, give Oscar away at first look | 1→3 | 0 | no: suspicion is not a win, and the culprit still needs a full route or the confession |
| 57613af7 | Mrs. Dove, watching the marquee door from 10:28, misses Tilly and a muddy dog at 10:30 | 1 | 2 | yes: a child's natural question to her has no true answer that keeps the case |

## Notes for the follow-up

- `judge breaks` asked to remove `known_miss` from catch-shut,
  oscar-says-his-tell, missing-blue-rosette-tilly-named-with-oliver-open and
  the-stopped-clock-ask-reed-what-sam-hid in both runs, and
  midnight-train-undated-cafe in the first. Editing the libraries is out of
  scope.
- The Dove blind spot and the C11 gate, false alarms on the clean
  missing-blue-rosette control, are marked fair on the played case, and may be
  faults in the control.

## Reproduced on `main`

At `--samples 3` on 2026-11-29 at commit `7981cb80`, with the same bindings
and judge versions; every tree clean but the first battery `judge blueprint`
of ee1db378, during a test edit. No perf remote is configured. A rerun
overturns a recommendation only if, alone, it reaches another verdict by the
four parts; other moves are noise.

- `gm_open`: stands, though it now catches guard-greeting-unsaid every time.
- `cg_open_solver`: stands, missing the same seven fault types.
- `cg_open_editor`: stands, though it caught both narrow-trigger entries every
  time.

Library cost follows the prompt cache: `gm_open`'s first run read 1.42M cached
tokens, the rerun wrote 867k, for the same 100k output tokens.

## Rerunning it

From the repo root; `G` is an absolute scratch folder.

```bash
G=/path/to/scratch; mkdir -p $G; GAMES="midnight-train-ee1db378 missing-blue-rosette-57613af7"
git fetch origin data/midnight-train-ee1db378
for g in $GAMES; do
  git show origin/data/midnight-train-ee1db378:playtest-data/$g/trace.json > $G/$g.json
  node -e 'const [t, o] = process.argv.slice(1); require("fs").writeFileSync(o, JSON.stringify(require(t).blueprint.clue_graph, null, 2))' $G/$g.json $G/$g.case.json
done

./dev eval judge breaks --samples 3 --parallelism 8 --quiet
./dev eval judge breaks --judge-as gm_open --samples 3 --parallelism 6 --quiet
./dev eval judge breaks --judge-as cg_open_solver --samples 3 --parallelism 6 --quiet
./dev eval judge breaks --judge-as cg_open_editor --samples 3 --parallelism 6 --quiet

for i in 1 2 3; do
  ./dev eval judge game $G/midnight-train-ee1db378.json $G/missing-blue-rosette-57613af7.json --quiet
  ./dev eval judge game $G/midnight-train-ee1db378.json $G/missing-blue-rosette-57613af7.json --judges gm_open --quiet
  for g in $GAMES; do
    ./dev eval judge blueprint $G/$g.case.json --quiet
    ./dev eval judge blueprint $G/$g.case.json --judges cg_open_solver --quiet
    ./dev eval judge blueprint $G/$g.case.json --judges cg_open_editor --quiet
  done
done
```

Every command but the extraction exits 2, on a miss, a false alarm or a failed
judge; the case check fails both saved cases (thin `knows`).
