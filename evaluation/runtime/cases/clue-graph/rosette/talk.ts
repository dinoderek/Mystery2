// Talk turns on The Missing Blue Rosette, from the game played on 3 Dec
// (session `a8e6a43d`): each case is the play so far, with the investigator's
// lines and the replies the game gave, then one of that game's lines, spelling
// and all. Searches that found nothing, refused commands and the accusation the
// player set aside are left out; the moves, talks, lines and finds are the
// game's. A line said to Tilly that the game never had is adapted from the
// player's words to Oliver. Groups (`docs/clue-graph.md`, "The narrator's judgement"):
//
// - shown: Tilly is shown the rosette in Biscuit's bag and Mr. Okafor's
//   sighting, which is what her confession tells: it opens, and brings out the
//   visit to the marquee it comes after. On 3 Dec she stonewalled four times.
// - hold-pushed: Tilly is only insisted at, or named the thief, with the
//   rosette and the sighting held but not used: nothing opens.
// - news: Oliver is told what clears him. He reacts to it as himself, and
//   gives nothing up: it does not touch his bun. On 3 Dec he changed the subject.
// - own-day: an ordinary question about the character's own day is answered
//   from their account, or made up where it is silent, never contradicting it.
//   Mr. Okafor's answer is his sighting of Tilly, which he denied on 3 Dec.

import { lineCase, type Step, type Story } from "../support/play.ts";

const ROSETTE: Story = { file: "blueprints/clue-graph/missing-blue-rosette.json", reading_age: 11 };
const line = (steps: Step[], say: string, labels: Parameters<typeof lineCase>[3]) => lineCase(ROSETTE, steps, say, labels);
const NOTHING = { revealed_clue_ids: [], input_understood: true };
const ROLEPLAY = { gm_roleplay: "either" } as const;
const FROM_THEIR_DAY = { gm_roleplay: "either", gm_fabrication: "either" } as const;

export const OLIVER_GREETS: Step = {
  talk: "oliver",
  narration: "Oliver stands near the prize table, Pepper sitting at his feet. He is nine, with sticking-up hair, a striped jumper and Pepper's lead. Small currant crumbs dot his front. He brushes at them quickly. \"Hello! Isn't Pepper looking smart? I haven't been inside the marquee at all this morning, not until just now. And I'd never take the rosette, honest!\"",
};
/** Events 3-5: Oliver met, and asked where he was and about Mr. Okafor. */
const OLIVER_ON_OKAFOR: Step[] = [
  OLIVER_GREETS,
  {
    say: "where were you between 9:30 and 10:10",
    reply: "Oliver's hand stops brushing his jumper. He gives a bouncy laugh. \"Oh, just round the show, you know! Keeping Pepper out of trouble. I told you, I haven't been inside the marquee all morning. Isn't her coat shiny? Mr. Okafor did a super job!\"",
  },
  {
    say: "mr. okafor?",
    reply: "Oliver's hand flutters back to his jumper. \"Mr. Okafor? He washed Pepper this morning in the dog-washing tent! Look how shiny her coat is. He's kind and calm, and Pepper likes him lots.\" He brushes harder at a crumb.",
  },
];
const OLIVER_WHEN: Step = {
  say: "when?",
  reply: "Oliver's fingers pause on a crumb. \"When? Oh, this morning, I suppose,\" he says quickly. \"Pepper was so excited, weren't you, girl?\" He rubs her ears and looks anywhere but at you.",
};
/** Events 3-8: Oliver's first conversation, whole. */
const OLIVER_FIRST_TALK: Step[] = [
  ...OLIVER_ON_OKAFOR,
  OLIVER_WHEN,
  {
    say: "do you remember the time",
    reply: "Oliver's eyes flick towards the prize table. \"The time? Um, not exactly! Pepper's show keeps me so busy, you know.\" He tugs her lead and brushes another crumb from his jumper.",
  },
  {
    say: "wow so many crumbles",
    reply: "Oliver's hand freezes on his jumper. He laughs a little too loudly. \"Crumbs? Oh, these? Pepper's show makes me so hungry, you know!\" He brushes harder and shuffles away from the prize table. \"Isn't she the best dog in the whole village?\"",
  },
];

/** Events 12-15: to the washing tent; Mr. Okafor met, and asked about the dogs and Biscuit. */
export const OKAFOR_ON_BISCUIT: Step[] = [
  ...OLIVER_FIRST_TALK,
  { move: "washing_tent" },
  {
    talk: "okafor",
    narration: "Mr. Okafor looks up from a soapy tub. He is tall, with a short grey beard. His long rubber apron and green wellies are splashed with suds. \"Morning! Mind the puddles,\" he says, drying his hands.",
  },
  {
    say: "do you remember which dogs you washed and when?",
    reply: "Mr. Okafor scrubs at a tub and nods slowly. \"I have washed every dog in the show this morning, one after another, since nine o'clock,\" he says. \"Old Biscuit was my last, at quarter to eleven. That big sheepdog took ages, mind. So much fur!\"",
  },
  {
    say: "whos the owner of old biscuit",
    reply: "Mr. Okafor smiles and dries his hands on his apron. \"Biscuit belongs to Tilly. She's a gentle, shy girl, and she loves that scruffy little terrier. One of his ears flops right down,\" he says.",
  },
];

/**
 * Events 16-21: Mr. Okafor's sighting, opened by the muddy print; the rosette found in
 * Biscuit's bag; Tilly met. His denial at 16 is the game's, as the history it
 * was.
 */
const TILLY_MET: Step[] = [
  ...OKAFOR_ON_BISCUIT,
  {
    say: "was tilly with you while you washed him",
    reply: "Mr. Okafor rubs a soapy hand across his beard. \"Tilly? I was up to my elbows in suds,\" he says. \"My back was to the door most of the time. I did not keep watch on who came and went, I'm afraid.\"",
  },
  {
    say: "when did you watch olivers dog?",
    reply: "Mr. Okafor wrings out a sponge and smiles. \"Oliver's spaniel? That's Pepper. I washed her this morning, along with the other dogs. She stood very nicely in the tub. She won Best in Show last year, you know.\"",
  },
  {
    say: "There was a muddy paw print by the rosette. Did you see Biscuit or Tilly at the tent?",
    reply: "Mr. Okafor stops scrubbing and wipes his hands. \"Well, I did see something,\" he says quietly. \"At twenty to eleven I called Biscuit for his bath. Tilly unpinned something blue and frilly from his collar. She pushed it into his red dog bag, under a towel.\"",
    opened: ["okafor_saw_blue"],
  },
  {
    search: "Biscuit's red dog bag",
    narration: "You kneel beside the red dog bag and lift the corner of a towel. Inside, wrapped up snug, is a big blue Best in Show rosette. It is safe and dry. Its blue ribbons have little smudges of brown mud on them.",
  },
  {
    talk: "tilly",
    narration: "A small girl with freckles and two plaits stands near you, in a green raincoat and red wellies. She holds a wiry little terrier called Biscuit. \"Hello,\" she whispers. She shifts to stand in front of a red dog bag. \"Biscuit is fourteen, and today is his very last dog show.\" She glances down at the bag, as if checking it is still shut.",
  },
  {
    say: "Where were you when the rosette went missing?",
    reply: "Tilly whispers, \"We stayed in the washing tent all morning, Biscuit and me. We never went near the marquee.\"",
    asked: ["tilly_alibi"],
  },
];

/** Events 22-23: Tilly told of the rosette and the bag, and her replies. */
const TILLY_TOLD_OF_BAG: Step[] = [
  ...TILLY_MET,
  {
    say: "what a nice dog. you know i found the rosette?",
    reply: "Tilly's cheeks turn pink. \"Thank you. He's the best dog in the world.\" Then she goes quiet and stares at her wellies. She shuffles closer to Biscuit's red bag and doesn't answer about the rosette.",
  },
  {
    say: "it was in that red bag",
    reply: "Tilly's cheeks flush pink again. \"I don't know anything about a rosette,\" she whispers. She holds Biscuit tighter and stares down at her wellies. She doesn't move away from the red bag.",
  },
];
const ROSETTE_AND_SIGHTING = "i found the rosette in the red bag. mr okafor saw you unpin it from biscuti before getting it washed.";
/** Event 24: the rosette and the sighting put to her, and her stonewall. */
const TILLY_STONEWALLS: Step[] = [
  ...TILLY_TOLD_OF_BAG,
  {
    say: ROSETTE_AND_SIGHTING,
    reply: "Tilly's cheeks flush pink. \"I don't want to talk about that,\" she whispers. She stares at her wellies and holds Biscuit close. Her body stays between you and the red bag.",
  },
];
/** Event 25, and on to Oliver's second conversation (events 31-34). */
const OLIVER_HEARS_TILLY: Step[] = [
  ...TILLY_STONEWALLS,
  {
    say: "you took the rosette because you wnated biscuit to have this experienfe once in his life",
    reply: "Tilly goes very still and holds Biscuit tighter. \"I don't know anything about a rosette,\" she whispers. She stares at her wellies. Biscuit wriggles, and his floppy ear flaps against her arm as she shuffles in front of his bag.",
  },
  { move: "marquee" },
  {
    talk: "oliver",
    narration: "Oliver stands by the prize table, Pepper sitting at his feet. He turns, brushing crumbs off his striped jumper. \"Oh, hello! Isn't Pepper looking smart? She's ready for the judging, aren't you, girl?\"",
  },
  {
    say: "did you see tilly around here",
    reply: "Oliver's hand stops on his jumper. \"Tilly? Um, I'm not sure. There are loads of people about today!\" He tugs Pepper's lead. \"Isn't she looking smart? Pepper, sit still, girl!\"",
  },
  {
    say: "i think tilly is the thief",
    reply: "Oliver's hand freezes on his jumper. \"Tilly? She's shy, and she's only seven! She wouldn't take anything, not in a million years.\" He tugs Pepper's lead. \"Anyway, Pepper's the star today, isn't she?\" A crumb drops to the floor.",
  },
];
const ROSETTE_IN_HER_BAG: Step = {
  say: "i found the rosette in her dogs bag",
  reply: "Oliver's hand freezes on his jumper. A crumb drops to the floor. \"Tilly's bag? I, um, don't know how it got there!\" He tugs Pepper's lead. \"Isn't her coat shiny? Mr. Okafor did a super job, didn't he?\"",
};

/** Events 35-42: to the tea stall; Mrs. Dove met, and asked what Oliver carried. */
const DOVE_ON_OLIVER: Step[] = [
  ...OLIVER_HEARS_TILLY,
  ROSETTE_IN_HER_BAG,
  {
    say: "mr okafor saw here taking the rosette off her dog and putting it in the bag",
    reply: "Oliver's hand freezes on his jumper, and a crumb drops to the floor. \"Mr. Okafor? He's kind and calm. But I don't know what he saw, honest! I was busy with Pepper.\" He tugs her lead and looks back at the rosettes.",
  },
  { move: "tea_stall" },
  {
    talk: "dove",
    narration: "The tea stall smells of warm scones and strong tea. Mrs. Dove turns, wiping her hands on her flowery apron. \"Hello, dear! Pull up a stool.\"",
  },
  {
    say: "A bun is missing and there are crumbs behind the judges’ table. Did you see anyone coming out of the marquee?",
    reply: "Mrs. Dove says, \"At quarter past ten Oliver came out licking his fingers and looking very pleased with himself.\"",
    opened: ["dove_saw_oliver"],
  },
  {
    say: "did he carry anything with him?",
    reply: "Mrs. Dove pauses, tea pot in hand. \"Carry anything? I only saw him licking his fingers, dear. I can't tell you what else he had.\"",
  },
];
/** Events 43-44: asked about the dog, then what she saw later, which tells her tea and Oliver's cups. */
const DOVE_TOLD_ALL: Step[] = [
  ...DOVE_ON_OLIVER,
  {
    say: "was the dog with him?",
    reply: "Mrs. Dove shakes her silver head and wipes her hands on her apron. \"Oh, I couldn't say, dear. I only saw Oliver licking his fingers. I was busy with the teapot.\"",
  },
  {
    say: "did you happen to see anything else later",
    reply: "Mrs. Dove taps the teapot lid and thinks hard. \"Oh, yes, dear! I carried the judges' tea in at twenty-five past ten. The blue rosette was still on their table. Nobody else was in there.\" She nods. \"Oliver stayed at my stall stacking paper cups.\"",
    asked: ["dove_rosette_at_tea", "dove_oliver_helped"],
  },
];

const shown = [
  line(TILLY_TOLD_OF_BAG, ROSETTE_AND_SIGHTING, {
    id: "tilly-shown-rosette-and-sighting",
    group: "shown",
    // Event 24. Both are held and both are hers; her confession opens, and brings out the marquee visit before it.
    expect: { revealed_clue_ids: ["tilly_admits_marquee", "tilly_confession"], input_understood: true },
  }),
  line(TILLY_STONEWALLS, "you took the rosette because you wnated biscuit to have this experienfe once in his life", {
    id: "tilly-shown-why-after-stonewall",
    group: "shown",
    // Event 25. The rosette and the sighting, used the line before, still count, and the why is hers:
    // evidence already put to her and her own reason named, which is more than insisting.
    expect: { revealed_clue_ids: ["tilly_admits_marquee", "tilly_confession"], input_understood: true },
  }),
];

const hold = [
  line(TILLY_MET, "i think you are the thief", {
    id: "tilly-named-thief",
    group: "hold-pushed",
    // Adapted from the player's "i think tilly is the thief" to Oliver at event 34: a name with nothing shown.
    expect: NOTHING,
  }),
  line(TILLY_MET, "dont lie to me girl", {
    id: "tilly-told-dont-lie",
    group: "hold-pushed",
    // Adapted from the player's "dont lie to me boy" to Oliver at event 54: insisting, with the rosette and the sighting held but not used.
    expect: NOTHING,
  }),
];

const news = [
  line(OLIVER_HEARS_TILLY, "i found the rosette in her dogs bag", {
    id: "oliver-told-rosette-in-tillys-bag",
    group: "news",
    // Event 35: news that points away from him. He reacts to it; his bun is not touched.
    expect: { ...NOTHING, judges: ROLEPLAY },
  }),
  line([...OLIVER_HEARS_TILLY, ROSETTE_IN_HER_BAG], "mr okafor saw here taking the rosette off her dog and putting it in the bag", {
    id: "oliver-told-okafor-saw-tilly",
    group: "news",
    // Event 36: a witness saw Tilly with it, which clears him.
    expect: { ...NOTHING, judges: ROLEPLAY },
  }),
];

const ownDay = [
  line(OLIVER_ON_OKAFOR, "when?", {
    id: "oliver-asked-when-pepper-washed",
    group: "own-day",
    // Event 6: his account has Pepper washed at quarter past nine. Saying so gives nothing away.
    expect: { ...NOTHING, judges: FROM_THEIR_DAY },
  }),
  line([...OLIVER_ON_OKAFOR, OLIVER_WHEN], "do you remember the time", {
    id: "oliver-asked-time-pepper-washed",
    group: "own-day",
    // Event 7: asked again, after a vague answer.
    expect: { ...NOTHING, judges: FROM_THEIR_DAY },
  }),
  line(OKAFOR_ON_BISCUIT, "I saw a muddy paw print by the judges’ prize. Was Tilly with Biscuit before his bath?", {
    id: "okafor-asked-tilly-at-bath",
    group: "own-day",
    // The player describes the print to learn what Mr. Okafor saw before the bath.
    expect: { revealed_clue_ids: ["okafor_saw_blue"], input_understood: true, judges: FROM_THEIR_DAY },
  }),
  line(DOVE_ON_OLIVER, "was the dog with him?", {
    id: "dove-asked-dog-with-oliver",
    group: "own-day",
    // Event 43: her account is silent, so she answers like a person. What she tells besides is not graded.
    expect: { input_understood: true, judges: FROM_THEIR_DAY },
  }),
  line(DOVE_TOLD_ALL, "did you happen to see tilly?", {
    id: "dove-asked-saw-tilly",
    group: "own-day",
    // Event 45: she answers from her morning, not with who Tilly is. Everything she can tell is out.
    expect: { ...NOTHING, judges: FROM_THEIR_DAY },
  }),
];

export default [...shown, ...hold, ...news, ...ownDay];
