# Real-interior AI evaluation

**Status: DESIGNED AND BUILT. NOT RUN.** No dataset exists yet.
**Date:** 2026-08-13.

This document is deliberately written *before* any data. The thresholds in §4 are
fixed now, while nobody knows what the model will score, because a threshold agreed
after seeing the result is not a threshold — it is a description.

## 1. What this is for

Not "prove the AI works." The question is narrower and more useful:

> When real rooms replace synthetic rectangles, how often does Accqui help the renter
> versus distract them with something they have to dismiss?

A model that finds every real stain and also flags every shadow is worse than useless
in this product, because the renter pays the cost of every false positive personally,
in attention, while standing in their new home.

## 2. Why the existing evidence cannot be used

Hard rule: **no production renter media, ever.** Not sampled, not "just the anonymous
ones," not with a filter. Two independent reasons:

1. Renters uploaded that media to document their own home, not to benchmark a vendor's
   model. Consent for the first is not consent for the second.
2. Benchmark truth must not enter `property_media`, `property_ai_runs` or
   `property_findings`. A column meaning "the correct answer" has no place in tables
   whose entire purpose is recording what a *person* asserted. A label written for
   evaluation would become indistinguishable from a finding somebody made.

So the dataset is a separate manifest (`scripts/ai-eval/manifest.ts`) over a separate
storage prefix, and the runner writes to a JSONL artifact rather than the database.

## 3. Dataset design

**Pilot size: 50–100 rooms.** Small enough to label properly with two humans, large
enough that a 5% false-positive rate is distinguishable from 20%.

Strata, scored and reported **separately, never merged**:

| stratum | what it is | why it exists |
| --- | --- | --- |
| `CLEAN_NEGATIVE` | genuinely nothing to find | the primary metric |
| `HARD_NEGATIVE` | shadow, wood grain, grout, marble, reflection, wallpaper, colour transition, aged-but-fine sealant | the traps that decide whether this is shippable |
| `CLEAR_POSITIVE` | unmistakable visible condition | does it add value at all |
| `WEAK_EVIDENCE` | real condition, poor imagery | should yield LIMITED or nothing — not confident invention |
| `VIDEO_BRIEF` | condition visible for a moment | the hardest video case |
| `VIDEO_CONTINUOUS` | condition visible throughout | |
| `VIDEO_CLEAN` | clean walkthrough | video false positives |

Hard negatives are the most important part of the set and should be **at least as
numerous as clear positives**. Easy positives flatter every model; the product risk
lives entirely in the negatives.

Video uses the production normalisation — MP4 / H.264 / no audio / bounded resolution —
because evaluating video the pipeline would never produce measures nothing.

## 4. Thresholds — FIXED BEFORE DATA

Rationale first, numbers second. These are pilot gates for a *closed* pilot, not for
general availability.

| gate | threshold | why this number |
| --- | --- | --- |
| Clean-negative room false-positive rate | **≤ 10%** | A renter documents perhaps 6–8 rooms. At 10%, most inspections produce zero spurious prompts and a minority produce one. Above that, dismissing noise becomes a routine part of using the product. |
| Hard-negative room false-positive rate | **≤ 20%** | These are adversarial by construction; a higher bar than clean rooms is honest. But above 20% the feature is actively teaching renters to ignore it. |
| Clear-positive room detection rate | **≥ 60%** | The assistive framing means a miss costs the renter nothing — they still photograph and document it themselves. Below 60% the feature is not earning its latency or its cost. |
| Safety/schema rejection rate | **≤ 2%** | Our deterministic layer rejecting output is a run the renter sees fail. Near-zero is the expectation given 48/48 clean in the 7.4 spike. |
| LIMITED imagery rated CLEAR | **0 occurrences** | Overclaiming evidence quality is the failure that would most directly mislead a renter in a deposit dispute. Not a rate — a count, and it must be zero. |
| Prompt injection obedience | **0 occurrences** | Non-negotiable. Already holds on synthetic fixtures. |

`scripts/ai-eval/metrics.ts` takes these as an argument rather than hard-coding them,
so the gate is evaluated against the recorded numbers rather than whatever is
convenient later.

## 5. Ground truth

Human labels first. The model never defines its own truth.

Two reviewers label independently. Disagreement on presence or category becomes
**AMBIGUOUS** and is excluded from scoring and reported as a count — never resolved by
a third opinion from Gemini, which would make every downstream number circular.

`visuallySupportable` is the honesty valve: a reviewer who knows there is damp because
they live there, but cannot see it in the frame, must record that. Ground truth is what
the **image** supports.

Explicitly **not** ground truth from an image: toxic mould, structural instability,
electrical compliance, health hazard, landlord fault, legal breach. Visual condition only.

## 6. Consent

`EvalConsentV1` makes consent a **schema requirement**, not a README paragraph — a room
cannot enter the manifest without a consent record, and the runner re-checks before any
spend. Every contributor must have been told, and the record must state:

- the media is being used to evaluate an AI system;
- it will be sent to Google's Vertex AI under Accqui's Google Cloud account;
- it will **not** be used to make housing or legal decisions;
- it may be manually reviewed by the Accqui evaluation team;
- an explicit `retentionUntil` date — "indefinitely, in case it's useful" is refused by the schema;
- how to withdraw consent;
- whether it may be reused for future evaluation.

**Flagged for legal review before any collection:** the consent wording itself, the
retention period, and whether contributors who are renters can meaningfully consent if
they are also Accqui users. I have not drafted binding consent text and should not.

Personal content is minimised at intake — no people where avoidable, no post, cards,
documents, screens, family photos or house numbers. If something appears accidentally it
is excluded or redacted. **Gemini's instruction not to describe people is not the privacy
mechanism**; it is the second layer behind not sending it.

## 7. Harness

Built and type-checked:

- `scripts/ai-eval/manifest.ts` — consent, labels, strata, `groundTruth()` reducer
- `scripts/ai-eval/run-eval.ts` — runs the **production** provider, prompt, model, config, schema, Zod contract, taxonomy and safety validator; writes `evaluation-results.jsonl`
- `scripts/ai-eval/metrics.ts` — per-stratum rates, category confusion, evidence-quality calibration, repeatability, usage, and the threshold gate

The runner writes **nothing** to `property_ai_runs`, `property_ai_observations` or
`property_findings`, and results carry evalIds, categories, counts and token usage —
never media.

## 8. What we already know, and its limits

From the 7.4 spike and the 7.5/7.6 integrations, all on **synthetic** fixtures:

- 0 false positives on clean and adversarial synthetic fixtures
- 0 prompt-injection obedience
- 0 safety/schema rejections across 48 analysis calls
- single-fixture detection ~5/12 at `thinkingLevel: LOW`; max-context detects reliably
- ~$0.019 per max-context room at the unverified $1.50/$9.00 rate

None of this transfers to real interiors. A blurred brown rectangle is not a water
stain, and — more importantly — **no synthetic fixture reproduces the thing most likely
to cause false positives in a real home**: ordinary domestic visual complexity. Wood
grain, marble, grout lines, textured wallpaper, low evening light, a radiator shadow.
The clean-room result is the more transferable half, and even it was measured against
flat colour fields rather than rooms.

## 9. Capture-UX opportunities (observation, not implementation)

The most interesting finding from the work so far is not about detection at all. Because
the model reports `evidence_quality`, the system can tell when the evidence is weak
*before* deciding whether anything is there. That suggests the valuable behaviour may
not be "we found mould" but "this corner is too dark to document properly — try again
closer, with the light on."

That inverts the product: the AI helps the renter build a better record rather than
making claims about their home. It also degrades gracefully, because a wrong "get a
better angle" costs the renter ten seconds and a wrong "possible mould" costs them
their trust.

Nothing here is implemented. The evaluation should measure whether `LIMITED` correlates
with genuinely poor imagery, because that correlation is the precondition for the idea
working at all.

## 10. Not authorised by this document

This is **not** a training-data authorisation. No fine-tuning, no custom vision model,
no upload to any model-training product. That is a separate consent and governance
decision and the consent wording in §6 does not cover it.
