import { describe, expect, it } from "vitest";

import { narrationSays, spokenShare, SPOKEN_SHARE } from "../../../packages/game-engine/src/clue-graph/spoken.ts";

// Real turns from The Missing Blue Rosette, played on 3 December 2026.
const WASHED_DOGS =
  "Mr. Okafor says he has washed every dog in the show this morning, one after another since nine o'clock. Old Biscuit was the last dog, and he washed him at quarter to eleven.";

describe("narrationSays", () => {
  it("refuses a greeting that kept to its word budget and never said its first words", () => {
    // The greeting recorded okafor_washed_dogs in the notebook, and said only this.
    const greeting =
      'Mr. Okafor looks up from a soapy tub. He is tall, with a short grey beard. His long rubber apron and green wellies are splashed with suds. "Morning! Mind the puddles," he says, drying his hands.';
    expect(narrationSays(greeting, WASHED_DOGS)).toBe(false);
  });

  it("accepts the same statement told in his own words", () => {
    const told =
      'Mr. Okafor scrubs at a tub and nods slowly. "I have washed every dog in the show this morning, one after another, since nine o\'clock," he says. "Old Biscuit was my last, at quarter to eleven. That big sheepdog took ages, mind. So much fur!"';
    expect(narrationSays(told, WASHED_DOGS)).toBe(true);
  });

  it("accepts behaviour shown rather than quoted, which keeps fewest of the fact's words", () => {
    const fact =
      "Oliver has currant crumbs down the front of his striped jumper, and he keeps brushing them off when he thinks nobody is looking.";
    const shown =
      'You go over to Oliver by the marquee entrance. He holds Pepper\'s lead, and his sticking-up hair bobs as he turns. "Hiya! I was not inside the marquee at all this morning. Not until just now. And I would never take the rosette!" He brushes at his jumper. Tiny currant crumbs fall off it.';
    expect(spokenShare(shown, fact)).toBeGreaterThan(SPOKEN_SHARE);
    expect(narrationSays(shown, fact)).toBe(true);
  });

  it("counts a number said in figures or in words as the same, and ignores case and curly quotes", () => {
    expect(spokenShare("Biscuit came at 9 o’clock.", "BISCUIT came at nine o'clock.")).toBe(1);
  });

  it("meets a word told in the singular, the plural or another tense", () => {
    expect(spokenShare("She baked one cake for the rosette.", "She bakes cakes for rosettes.")).toBe(1);
    expect(spokenShare("One puppy saw the glass.", "The puppies saw glasses.")).toBe(1);
  });

  it("treats a fact with no content words as said", () => {
    expect(spokenShare("Anything.", "He says it was all of them.")).toBe(1);
  });
});
