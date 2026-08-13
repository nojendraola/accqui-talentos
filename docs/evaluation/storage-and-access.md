# Evaluation storage and access

> **NO STORAGE DECISION IS APPROVED YET.** Nothing real may be stored until the
> founder picks an option and the retention period is set. This compares options;
> it does not choose one.

## Requirements

Private · access-controlled · not git · deletable per-participant · auditable ·
separate from production evidence · readable by the evaluation runner.

## Options

| option | separate from evidence | deletable | audit | verdict |
| --- | --- | --- | --- | --- |
| **A. Supabase Storage, dedicated `ai-evaluation` bucket** | Yes — a different bucket, not a prefix inside `property-evidence` | Yes, per object | Supabase logs | **Recommended.** Reuses infrastructure and credentials that already exist, and the runner already reads objects this way. |
| B. Prefix inside `property-evidence` | **No** | Yes | Yes | **Rejected.** One misconfigured policy or one wrong query and evaluation media sits in the same namespace as renter evidence. The whole design separates these. |
| C. New GCS bucket | Yes | Yes | Cloud Audit Logs | **Rejected for now.** The 7.4 spike established GCS is not needed; adding it because Google credits exist is the "best practice" reasoning that prompt forbade. |
| D. Local disk only | Yes | Yes | None | Fine for the 15–20 room pilot; no audit trail and no backup, so not for Stage 2. |

**Recommendation: A**, with **D acceptable for the pilot** if the team prefers not to
upload anything until the process is proven.

Whichever is chosen: **not** the `property-evidence` bucket, and **never** public.

## Access roles

| role | evaluation media | contributor identity | consent records | withdrawal |
| --- | --- | --- | --- | --- |
| COLLECTOR | own rooms only | own participants | creates | no |
| REVIEWER | assigned rooms | **no** | no | no |
| EVALUATION_ADMIN | all | yes | all | yes |

A collector does not automatically get the whole set. A reviewer sees rooms and
media but **not who contributed them** — they are labelling images, and knowing whose
bedroom it is can only bias them.

## Pseudonymisation

Reviewer-facing records carry `evaluationParticipantId` (`EVAL-P001`) and `evalId`
(`EV-0001`) only. The mapping from those to a real person lives with the evaluation
admin, **outside the manifest reviewers work from**.

Filenames carry no address, postcode, UPRN, landlord, tenancy or name — enforced at
the schema level by the `EV-nnnn` pattern on `evalId`.

Contributor identity is never sent to Gemini. The model receives a room type, opaque
media refs and bytes; there is no field in the worker contract that could carry a name.

## Retention

**PENDING LEGAL / PRIVACY REVIEW.** `EvalConsentV1` requires `retentionUntil` and the
runner refuses a manifest without it, so this cannot be skipped by omission — but the
number itself is a decision for the founder with advice, not for engineering.

At expiry, delete regardless of whether anyone asked. `scripts/ai-eval/withdraw.ts`
is the same mechanism.
