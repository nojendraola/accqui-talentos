# Reviewer handbook

You are establishing **ground truth**. The AI does not get a vote, and you will not
see its output until after you submit.

## The one rule

**Label what the image supports — not what you know.**

If you live in the flat and you know that corner gets damp, but the photograph does
not show it, the label is `NO CONDITION` and `visuallySupportable: NO`. This feels
wrong the first time. It is the whole point: we are measuring whether a model can see
things in pictures, and a truth set containing things that are not in the pictures
makes every number meaningless.

## Process

1. You get a room ID and its media. You do **not** get the other reviewer's labels,
   and you do **not** get the AI output.
2. Look at all the media before deciding.
3. Record your label.
4. Submit. Only then are both labels combined.

Agreement → ground truth. Disagreement → **AMBIGUOUS**, and the room is excluded from
scoring and reported as a count. There is no majority vote, no third reviewer, and
the AI is never used to break a tie — that would make every downstream number
circular.

Being the reason a room is AMBIGUOUS is not a failure. Forcing a confident label you
do not believe is.

## What you record

| field | values |
| --- | --- |
| category | one production code, or `NO CONDITION`, or `AMBIGUOUS` |
| location | short, plain: "upper left of ceiling", "along bath edge" |
| human evidence quality | `LIMITED` / `USABLE` / `CLEAR` |
| visually supportable | YES / NO |
| comments | free text, especially why something was hard |

**Evidence quality is about the IMAGE, not the condition.** `CLEAR` means anyone
looking at this frame would see it. `LIMITED` means you are fairly sure but the light,
distance or blur makes it arguable. A severe problem photographed badly is `LIMITED`.

The category codes are in `src/lib/property/ai/taxonomy.ts`, which is the single
source of truth — the labelling tool prints them from that file so this handbook
cannot drift out of date. Run `npx tsx scripts/ai-eval/label.ts --categories`.

## What you must NOT record

Not from an image:

- that mould is toxic, or what species it is
- that a structure is unsafe or unstable
- that anything is electrically or gas non-compliant
- that a landlord or agent is at fault, or in breach of anything
- that anyone's health is affected
- a defect you infer but cannot see

Our vocabulary says `MOULD_LIKE_MARKING`, not "mould", for exactly this reason. If you
find yourself wanting a category that makes a claim, that is the signal to write it in
comments instead.

## Hard negatives

Some rooms are in the set specifically because they look like they contain something
and do not: shadows, wood grain, grout, marble, textured wallpaper, reflections, paint
transitions, aged-but-sound sealant.

Label them `NO CONDITION` when that is what they are. They are the most valuable rows
in the dataset — they decide whether renters get spammed.

## Later: candidate usefulness

Separately, after ground truth is locked, you may be asked to rate AI candidates
`USEFUL` / `PARTIALLY_USEFUL` / `NOISE` / `UNSUPPORTED`.

Do **not** edit AI output while rating it, and do not go back and change your original
label because the AI disagreed with you.
