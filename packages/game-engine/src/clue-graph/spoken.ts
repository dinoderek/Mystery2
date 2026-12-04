// Whether narration said a clue at all. A clue that comes out is said in the
// narration, every detail of its fact; the notebook line never replaces it
// (`docs/ai-runtime.md`). This check is deliberately coarse: it catches a clue
// that was never spoken, by how many of its fact's words the narration uses,
// and leaves a dropped detail to the `gm_clue_discipline` judge. A faithful
// retelling in the character's own words keeps the names, times, places and
// objects, so it clears the bar.

// The share of a fact's content words narration must use to count as saying it.
// Over the clue turns played up to December 2026, every turn that said its clue
// used at least 0.42 of the fact's words, and every turn that never said it at
// most 0.27.
export const SPOKEN_SHARE = 0.35;

// Words that carry no detail, and the reporting verbs a fact is framed with
// ("Mr. Okafor says he ...").
const STOPWORDS = new Set(
  (
    "a an and are as at be been but by did do does for from had has have he her hers him his i in into is it its " +
    "me my of on one or our over said say says she so than that the their them then there they this to too up " +
    "us was we were what when where which while who will with you your mr mrs ms miss dr not no all just after " +
    "before about out off back very also"
  ).split(" "),
);

// Numbers said either way ("nine o'clock", "9 o'clock") count as the same word.
const NUMBER_WORDS: Record<string, string> = {
  one: "1", two: "2", three: "3", four: "4", five: "5", six: "6",
  seven: "7", eight: "8", nine: "9", ten: "10", eleven: "11", twelve: "12",
};

// A word's ending and a final "e" go, so "cakes", "cake" and "baked", "bake"
// meet: "cak", "bak". "puppies" is "puppy", and "glass" keeps its "s".
function stem(word: string): string {
  const bare = word.replace(/'s$/, "").replace(/'/g, "");
  if (NUMBER_WORDS[bare]) return NUMBER_WORDS[bare];
  if (bare.length > 4 && bare.endsWith("ies")) return `${bare.slice(0, -3)}y`;
  if (bare.endsWith("ss")) return bare;
  if (bare.length > 4 && bare.endsWith("sses")) return bare.slice(0, -2);
  const suffix = ["ing", "ed", "s"].find((ending) => bare.length > ending.length + 2 && bare.endsWith(ending));
  const root = suffix ? bare.slice(0, -suffix.length) : bare;
  return root.length > 3 && root.endsWith("e") ? root.slice(0, -1) : root;
}

function words(text: string): string[] {
  return (text.toLowerCase().replace(/[’‘]/g, "'").match(/[a-z0-9']+/g) ?? [])
    .map((word) => word.replace(/^'+|'+$/g, ""))
    .filter((word) => word.length > 0);
}

/** The fact's content words, each once, stemmed. */
export function contentWords(text: string): string[] {
  return [...new Set(words(text).filter((word) => !STOPWORDS.has(word)).map(stem))];
}

/** The share of the fact's content words the narration uses, 1 for a fact with none. */
export function spokenShare(narration: string, fact: string): number {
  const wanted = contentWords(fact);
  if (wanted.length === 0) return 1;
  const said = new Set(words(narration).map(stem));
  return wanted.filter((word) => said.has(word)).length / wanted.length;
}

/** Whether the narration said the fact, by `SPOKEN_SHARE` of its content words. */
export function narrationSays(narration: string, fact: string): boolean {
  return spokenShare(narration, fact) >= SPOKEN_SHARE;
}
