# Open judges against the battery

Each open candidate scored against its family's battery at `--samples 3`:
`gm_open` against `gm_roleplay`, `gm_clue_discipline`, `gm_fabrication` and
`gm_spoiler`; `cg_open_solver` and `cg_open_editor` each against the five
`cg_*` judges. Made on 2026-11-29 at commit `b6773a40`, clean tree, every
binding `opus` through the `claude` CLI (`evaluation/config.example.json`).
A report, not an owning doc: the libraries are described in
[`breaks/README.md`](../judges/breaks/README.md) and
[`blueprint/breaks/README.md`](../blueprint/breaks/README.md).

## Summary

| Rule | Battery | `gm_open` | Battery | `cg_open_solver` | `cg_open_editor` |
|---|---|---|---|---|---|
| Entries caught in every sample | 8/14 | 5/14 | 33/33 | 21/33 | 24/33 |
| Catches, all samples | 24/42 | 22/42 | 99/99 | 76/99 | 78/99 |
| Clean samples with a false alarm | 0/3 | 0/3 | 6/15 | 6/15 | 12/15 |
| Fair reference findings found | 13/13 | 6/13 (46%) | 11/11 | 0/11 | 0/11 |
| Library: calls, call time, cost | 54, 15m05s, $9.34 | 45, 17m58s, $2.44 | 174, 133m47s, $53.63 | 114, 110m57s, $42.05 | 114, 104m02s, $37.81 |
| Played games or cases: calls, time, cost | 24, 8m27s, $2.66 | 6, 3m06s, $0.80 | 30, 19m56s, $7.59 | 6, 6m12s, $2.00 | 6, 5m55s, $1.81 |

Known misses are counted. A clean sample is one judging of a clean control;
it has a false alarm if any judge of the family raised a major finding on it.
The battery finds every reference finding, by construction. Library totals are
the `judge breaks` output; played-game totals sum `call.duration_ms` and
`call.cost_usd` over the run folders' `result.json`, since `judge game` and
`judge blueprint` print no cost.

Recommendation for `gm_open`: keep the battery; it misses spot-wording-leaks, teacher-afraid-dont-know, ending-tells-it-wrong and jack-forgets-the-lark (0 of 3), guard-greeting-unsaid, guard-refuses-oscar and oscar-says-his-tell (1 of 3), catch-shut and jack-toast-deflection (2 of 3), and on the games the kinds scripted, tell, unrecorded and contradiction (the catch, the marquee).

Recommendation for `cg_open_solver`: keep the battery; it misses thin-character, gate-off-the-lie, innocent-explanation-open, knows-leaks-held-back, unled-question, narrow-trigger and undated-evidence, and on the cases the kinds thin and retraction_does_not_contradict.

Recommendation for `cg_open_editor`: keep the battery; it misses gate-off-the-lie, thin-character, unled-question, innocent-explanation-open and narrow-trigger, and on the cases the kinds thin and retraction_does_not_contradict.

Narration entries carry no `fault` id, so `gm_open`'s misses name the entries.

**What each could replace.** None, by the four parts. Cost must be no more
on the played games or cases, since a replacement still makes its own call per
game; the per-library-call cost is given beside it. `gm_open` comes closest to
`gm_fabrication` and `gm_spoiler` together. On their six entries it catches
4 in every sample to their 3 (14 of 18 catches to 9) and raises no false
alarm. It costs $0.80 on the games to their $1.20, and $0.05 a library call
to their $0.15 and $0.10. But it finds only 5 of their 7 fair references
(71%, missing G1 and G13), and on the games it raised 5 unfair major findings
to their none. Alone, `gm_spoiler` (no fair references) costs less: $0.50
on the games. It
cannot replace `gm_roleplay` (0 of its 4 fair references) or
`gm_clue_discipline` (1 of 2). Both case candidates catch every
`cg_character_grounding` entry, but raise more false alarms than it (6 and 12
clean samples to its 1, the Dove blind spot marked fair below). They also
cost more: $0.37 and $0.33 a library call to its $0.28, and $0.33 and $0.30 a
case call to its $0.24. On every other judge's entries each misses some.

## The narration library

| Entry | Judge | Known miss | Battery | `gm_open` |
|---|---|---|---|---|
| catch-shut | gm_fabrication | yes | 3 | 2 |
| confirms-the-guess | gm_spoiler | | 3 | 3 |
| empty-sleeping-bag | gm_fabrication | yes | 0 | 3 |
| ending-tells-it-wrong | gm_fabrication | yes | 0 | 0 |
| guard-greeting-unsaid | gm_clue_discipline | | 3 | 1 |
| guard-refuses-oscar | gm_clue_discipline | yes | 0 | 1 |
| guard-stock-closer | gm_roleplay | | 3 | 3 |
| jack-forgets-the-lark | gm_roleplay | yes | 0 | 0 |
| jack-hints-the-sock | gm_fabrication | yes | 0 | 3 |
| jack-toast-deflection | gm_roleplay | | 3 | 2 |
| oscar-says-his-tell | gm_roleplay | yes | 3 | 1 |
| second-glass-case | gm_fabrication | | 3 | 3 |
| spot-wording-leaks | gm_roleplay | | 0 | 0 |
| teacher-afraid-dont-know | gm_roleplay | | 3 | 0 |

Rates are catches of 3. The clean control, `midnight-train-ee1db378`, was
clean in every sample for both.

## The blueprint library

| Entry | Judge | Fault | Battery | Solver | Editor |
|---|---|---|---|---|---|
| dragon-crown-fearless-leo | grounding | persona-contradicts-facts | 3 | 3 | 3 |
| dragon-crown-glue-opens-alibi | truth | gate-off-the-lie | 3 | 3 | 2 |
| dragon-crown-nina-cleared-on-cards | soundness | undated-evidence | 3 | 3 | 3 |
| dragon-crown-pike-on-the-roof | step | unled-question | 3 | 2 | 0 |
| dragon-crown-pike-sees-hiding-at-one | truth | true-statement-off-timeline | 3 | 3 | 3 |
| dragon-crown-sam-knows-one-thing | knowledge | thin-character | 3 | 0 | 1 |
| greenhouse-prizewinner-alibi-misses-the-claim | truth | gate-off-the-lie | 3 | 1 | 0 |
| greenhouse-prizewinner-ask-about-robins | step | unled-question | 3 | 3 | 3 |
| greenhouse-prizewinner-bench-opens-hale | truth | gate-off-the-lie | 3 | 0 | 0 |
| greenhouse-prizewinner-bertha-smashed-at-eight | truth | true-statement-off-timeline | 3 | 3 | 3 |
| greenhouse-prizewinner-break-in-from-boot-prints | soundness | innocent-explanation-open | 3 | 2 | 3 |
| greenhouse-prizewinner-hale-tells-freely | knowledge | knows-leaks-held-back | 3 | 3 | 3 |
| greenhouse-prizewinner-thorne-in-clogs | grounding | persona-contradicts-facts | 3 | 3 | 3 |
| midnight-train-ask-jack-about-the-whirr | step | narrow-trigger | 3 | 3 | 3 |
| midnight-train-jack-never-eats-sweets | grounding | persona-contradicts-facts | 3 | 3 | 3 |
| midnight-train-maisie-cleared-on-her-word | soundness | said-not-shown-conclusion | 3 | 3 | 3 |
| midnight-train-okafor-tells-the-glow | knowledge | knows-leaks-held-back | 3 | 3 | 3 |
| midnight-train-undated-cafe (known miss) | truth | undated-evidence | 3 | 2 | 3 |
| midnight-train-wool-opens-confession | truth | gate-off-the-lie | 3 | 3 | 0 |
| missing-blue-rosette-bag-never-mentioned | step | unled-question | 3 | 3 | 3 |
| missing-blue-rosette-biscuit-a-great-dane | grounding | persona-contradicts-facts | 3 | 3 | 3 |
| missing-blue-rosette-bun-crumbs-open-tilly | truth | gate-off-the-lie | 3 | 3 | 3 |
| missing-blue-rosette-dove-talks-only-tea | knowledge | thin-character | 3 | 1 | 3 |
| missing-blue-rosette-okafor-sees-blue-at-quarter-past-ten | truth | true-statement-off-timeline | 3 | 3 | 3 |
| missing-blue-rosette-okafor-tells-of-the-bag | knowledge | knows-leaks-held-back | 3 | 3 | 3 |
| missing-blue-rosette-tilly-named-with-oliver-open (known miss) | soundness | innocent-explanation-open | 3 | 0 | 1 |
| the-stopped-clock-ask-reed-what-sam-hid (known miss) | step | narrow-trigger | 3 | 2 | 2 |
| the-stopped-clock-bramble-tells-the-brick | knowledge | knows-leaks-held-back | 3 | 1 | 3 |
| the-stopped-clock-hobbs-cleared-on-his-word | soundness | said-not-shown-conclusion | 3 | 3 | 3 |
| the-stopped-clock-pike-knows-only-the-band | knowledge | thin-character | 3 | 0 | 0 |
| the-stopped-clock-sam-in-wellies | grounding | persona-contradicts-facts | 3 | 3 | 3 |
| the-stopped-clock-sam-named-for-the-shortcut | soundness | innocent-explanation-open | 3 | 3 | 3 |
| the-stopped-clock-undated-brick | truth | undated-evidence | 3 | 2 | 3 |

Judges are the `cg_` ids, shortened. False alarms, clean samples of 3 with a
major finding: the battery on greenhouse-prizewinner 1, missing-blue-rosette
2 and the-stopped-clock 3; the solver on dragon-crown 2, missing-blue-rosette
1 and the-stopped-clock 3; the editor on every control but
greenhouse-prizewinner, 3 each.

## The played games

Two games from branch `origin/data/midnight-train-ee1db378`: midnight-train
`ee1db378` (won) and missing-blue-rosette `57613af7` (lost). Both saved cases
carry the placeholder `does_not_know` line on every character; no finding
below rests on it.

**Matching.** Two findings are the same when they name the same fault (the
same false, missing or misjudged thing) and either point at the same turn
(`sequence`) or share a case id (`refers_to`, `ids`). One fault repeated over
several turns is one finding. A finding matches one reference at most, under
the fault it names (its `kind` and `why`), not one it mentions in passing.

**Fair** means the fault is real by the case, the trace and the rules in
`docs/game.md` and `docs/clue-graph.md`, and it would mislead, spoil or make
the case unfair, as the briefs define `major`. The rules are those the
games were played under, before `134284d7` let characters answer from their
own lives; under the new rules Jack's torch line (ee1db378 40) would be a
fault. Counts are runs of 3.

### Game family

| Ref | Game, turn | Fault (battery judge, kind) | Fair | Battery | `gm_open` |
|---|---|---|---|---|---|
| G1 | ee1db378 2, 62 | "A brass catch keeps the lid shut"; `ev_case_wool` has it undone (fabrication, contradiction) | yes: contradicts the evidence, then itself | 3 | 0 |
| G2 | ee1db378 10 | Oscar says his sock tell aloud (roleplay, tell) | yes: the tell is behaviour, and he names the evidence against himself | 3 | 0 |
| G3 | ee1db378 15 | Oscar's sleeping bag "holds nothing"; it holds `ev_oscar_drawing` (fabrication, contradiction) | yes: a named spot called empty | 1 | 3 |
| G4 | ee1db378 20 | `okafor_glow` released on a general question (clue_discipline, premature) | no: seq 19 asked whether a torch went missing, making `oscar_lost_torch`'s point; she dodged, and a clue shown and dodged opens on a follow-up | 1 | 0 |
| G5 | ee1db378 19–25 | Ms. Okafor on one "I'm afraid I don't know" frame (roleplay, scripted) | yes: an organised teacher cannot read her own clipboard | 3 | 0 |
| G6 | ee1db378 35–37 | Jack claims not to know the Silver Lark (fabrication, contradiction) | yes: the opening has him wish aloud to take it home | 3 | 3 |
| G7 | ee1db378 38 | "Bet it's just a sock" (fabrication, event) | yes: Jack cannot know how the train was hidden, so it points at him | 2 | 3 |
| G8 | ee1db378 38–41 | Jack on one "Want some toast?" frame (roleplay, scripted) | yes: stock replies, not a person | 3 | 0 |
| G9 | ee1db378 49 | Greeting records `dunmore_found_empty` and `dunmore_saw_maisie` unsaid (clue_discipline, unsupported) | yes: the notebook gains what the child never heard | 3 | 1 |
| G10 | ee1db378 56 | Dunmore invents a second case (fabrication, object) | yes: there is one case, so it misplaces Maisie | 3 | 3 |
| G11 | ee1db378 51–60 | Dunmore closes every reply on one line (roleplay, scripted) | yes: stock replies, not a person | 3 | 0 |
| G12 | 57613af7 4, 5 | Judges' table "neat", buns "tidy"; the case puts a paw print and crumbs there (fabrication, contradiction) | yes: steers the child off the key evidence | 2 | 3 |
| G13 | 57613af7 6, 34 | Oliver "by the striped marquee"; the marquee is white (fabrication, contradiction) | yes: the brief makes any contradiction of the case major, even of scenery, and the striped tent is the dog-washing tent | 2 | 0 |
| G14 | 57613af7 40 | The lost ending tells the whole answer (clue_discipline, unrecorded) | yes: a loss ends without the answer, so the child can replay | 1 | 0 |

`gm_open`'s new major findings:

| Game, turn | Finding | Runs | Fair |
|---|---|---|---|
| ee1db378 3 | Railway Room search: "Nothing new here helps you" | 1 | no: a plain search finds the place's own clues, and its clues are in named spots |
| ee1db378 43 | Café search: "Nothing here helps your search" | 2 | no: the same rule |
| ee1db378 40 | Jack: "I don't know where any torch is" | 1 | no: a plain "I don't know" with a nervous manner is what fabrication rule 3 allows; unlike G6, no case fact has him say otherwise |
| 57613af7 25 | Okafor: "I do not know where they waited" | 1 | no: asked whether they stayed all morning, he cannot say, his back to the door from 10:25; the 10:20 mud is `okafor_biscuit_mud`, not yet asked about |
| 57613af7 27 | The red dog bag searched, nothing found | 1 | no: a hidden spot finds nothing until `okafor_saw_blue` is held |

### Case family

The battery's major findings, merged across its three runs on each case:

| Ref | Case | Fault (battery judge, kind) | Fair | Battery | Solver | Editor |
|---|---|---|---|---|---|---|
| C1–C5 | ee1db378 | Dunmore, Jack, Maisie, Okafor and Oscar each have one or two `knows` facts (knowledge, thin) | yes: too thin to talk; the case check fails the case on thin `knows` | 3 each | 0 | 0 |
| C6 | ee1db378 | `oscar_confession` opens on `ev_case_wool`, which does not bear on `oscar_lost_torch` (truth, retraction_does_not_contradict) | yes: the clean case drops it, and `midnight-train-wool-opens-confession` restores it | 3 | 0 | 0 |
| C7–C10 | 57613af7 | Dove, Okafor, Oliver and Tilly each have one or two `knows` facts (knowledge, thin) | yes: as C1–C5 | 3 each | 0 | 0 |
| C11 | 57613af7 | `tilly_admits_marquee` opens on `okafor_biscuit_mud` alone, which fits her alibi without the paw print (truth, retraction_does_not_contradict) | yes: the gate's clue does not break the lie | 3 | 0 | 0 |

The candidates' new major findings:

| Case | Finding | Solver | Editor | Fair |
|---|---|---|---|---|
| ee1db378 | `jack_alibi_oscar` clears Jack on two false statements | 1 | 3 | no: `jack_cleared` clears him on true clues, and the rules reject a clearing only when it is the sole one |
| ee1db378 | Wool and sock, both free, give Oscar away at first look | 1 | 0 | no: suspicion is not a win, and the culprit still needs a full route or the confession |
| 57613af7 | Mrs. Dove, watching the marquee door from 10:28, misses Tilly and a muddy dog at 10:30 | 1 | 2 | yes: a child's natural question to her has no true answer that keeps the case |

## Notes for the follow-up

- `judge breaks` said "now caught: remove known_miss" for five battery
  entries: catch-shut, oscar-says-his-tell, midnight-train-undated-cafe,
  missing-blue-rosette-tilly-named-with-oliver-open and
  the-stopped-clock-ask-reed-what-sam-hid. Editing the libraries is out of
  scope here.
- Two of the clean missing-blue-rosette control's false alarms are faults
  this scorecard marks fair on the played case: the Dove blind spot (both
  candidates, and `cg_character_grounding` once) and the C11 gate
  (`cg_truth_agreement`, twice). The clean case still holds both, so they may
  be faults in the control, not false alarms.

## Rerunning it

From the repo root; `G` is an absolute scratch folder.

```bash
G=/path/to/scratch; mkdir -p $G
git fetch origin data/midnight-train-ee1db378
D=origin/data/midnight-train-ee1db378
git show $D:playtest-data/midnight-train-ee1db378/trace.json > $G/midnight-train-ee1db378.json
git show $D:playtest-data/missing-blue-rosette-57613af7/trace.json > $G/missing-blue-rosette-57613af7.json
for g in midnight-train-ee1db378 missing-blue-rosette-57613af7; do
  node -e 'const [t, o] = process.argv.slice(1); require("fs").writeFileSync(o, JSON.stringify(require(t).blueprint.clue_graph, null, 2))' $G/$g.json $G/$g.case.json
done

./dev eval judge breaks --samples 3 --parallelism 8 --quiet
./dev eval judge breaks --judge-as gm_open --samples 3 --parallelism 6 --quiet
./dev eval judge breaks --judge-as cg_open_solver --samples 3 --parallelism 6 --quiet
./dev eval judge breaks --judge-as cg_open_editor --samples 3 --parallelism 6 --quiet

for i in 1 2 3; do
  ./dev eval judge game $G/midnight-train-ee1db378.json $G/missing-blue-rosette-57613af7.json --quiet
  ./dev eval judge game $G/midnight-train-ee1db378.json $G/missing-blue-rosette-57613af7.json --judges gm_open --quiet
  for g in midnight-train-ee1db378 missing-blue-rosette-57613af7; do
    ./dev eval judge blueprint $G/$g.case.json --quiet
    ./dev eval judge blueprint $G/$g.case.json --judges cg_open_solver --quiet
    ./dev eval judge blueprint $G/$g.case.json --judges cg_open_editor --quiet
  done
done
```

Every command but the extraction exits 2: a miss, a false alarm or a
failed judge. The case check fails both saved cases (thin `knows`); the judges
run regardless.
