# Pilot runbook

Two stages, deliberately. **Stage 1 tests the process. Stage 2 tests the model.**

## Stage 1 — pilot, 15–20 rooms

The pilot is **not** a model-quality measurement. Its questions are operational:

- can people actually follow the capture protocol?
- does the consent conversation make sense to a non-technical person?
- are the files usable — right format, right size, not upside down?
- do two reviewers interpret the labels the same way?
- is the manifest practical to fill in by hand?
- do evaluation IDs survive the round trip?
- does the runner work on real media rather than ffmpeg fixtures?
- does anything privacy-surprising turn up?
- do the metrics compute?

**No go/no-go on model quality from 15 rooms** unless the result is catastrophic
(for example, every clean room produces candidates — that is visible at any n).

### Pilot acceptance criteria

- [ ] 100% of rooms have a complete consent record
- [ ] 0 unresolved media-ownership questions
- [ ] 0 raw-media git leaks (`scripts/ai-eval/check-no-raw-media.sh` green)
- [ ] ≥ 90% of media processable by the runner
- [ ] both reviewers completed the workflow without needing verbal clarification
- [ ] metrics run end to end and produce sensible-looking structure
- [ ] withdrawal demonstrated on at least one participant
- [ ] 0 writes to `property_ai_runs`, `property_ai_observations`, `property_findings`

## Stage 2 — full evaluation, 50–100 rooms

Only after Stage 1 passes. Composition targets in
`docs/architecture/real-interior-ai-evaluation.md` §3; report actual composition
rather than claiming the target was hit.

## Sequence

**Before recruitment**
1. Legal/privacy review of the participant information draft — **blocking**
2. Retention period set — **blocking**, the manifest refuses media without one
3. Named contact for questions and withdrawal
4. Roles assigned (below)

**Before collection**
5. Participant reads the information sheet, asks questions, agrees
6. Consent record created with version and date — never bare `consent = true`
7. Opaque participant and room IDs issued

**During capture**
8. Privacy checklist walked before recording
9. Capture protocol followed; clean rooms included
10. Staged conditions flagged as staged

**After upload**
11. Collector renames to room IDs and checks no identifying filename
12. Second privacy pass over every file by someone other than the capturer
13. Anything personal deleted immediately, and the deletion noted

**Human review**
14. Reviewer A labels, blind
15. Reviewer B labels, blind
16. Ground truth combined; disagreements become AMBIGUOUS
17. **Ground truth locked before any model call**

**Model**
18. `scripts/ai-eval/run-eval.ts --confirm --manifest <path>`
19. Results to JSONL — nothing to production tables

**Candidate review**
20. Usefulness rating, AI output not edited

**Metrics**
21. `scripts/ai-eval/report.ts` against locked thresholds v1
22. Thresholds are **not** revisited afterwards

**Withdrawal / cleanup**
23. `scripts/ai-eval/withdraw.ts --participant <id>` dry run, then `--delete`
24. At retention expiry, delete regardless of whether anyone asked

## Roles

| role | owns | signs off |
| --- | --- | --- |
| Founder / Product | scope, recruitment, retention decision | go/no-go for pilot and full run |
| Privacy / Legal reviewer | information sheet, consent wording, lawful basis, retention | **participant materials — blocking** |
| Data collector | recruitment contact, capture support, upload, first privacy pass | media is what it claims to be |
| Reviewer A | independent labels | own labels only |
| Reviewer B | independent labels | own labels only |
| Technical evaluator | runner, metrics, withdrawal tooling, reporting | numbers match definitions |
| Evaluation admin | participant↔ID mapping, consent records, withdrawal execution | mapping stays separate from reviewer data |

No engineer signs off legal review, and no one signs off their own labels.

## Incidents

| what happened | do this |
| --- | --- |
| personal document captured | delete the file now, note it, tell the participant; do not re-upload |
| a face captured | same; do not attempt to blur and keep |
| participant withdraws | dry-run withdrawal, show them, then delete; confirm in writing |
| wrong room uploaded | quarantine, re-verify participant and consent before use |
| media linked to wrong participant | stop, treat as a consent problem, escalate to evaluation admin |
| AI output contains a personal detail | preserve the row as evidence of the failure, delete the media, escalate — this is a finding about the system |
| reviewer sees something concerning about someone's welfare or housing | escalate to founder; **do not** act through this evaluation, and do not use it to contact a landlord |

Anything touching legal obligation — breach notification, retention beyond
withdrawal, a participant's rights — goes to the privacy/legal reviewer. Do not
improvise, and do not let an engineer's guess become the answer.

## Tracker

`evaluation-data/manifests/tracker.example.csv`. CSV on purpose; this does not need
software.
