# The Gemini provider

**Status:** implemented and live-verified against synthetic fixtures. **AI is OFF.**
**Date:** 2026-08-13. **Migration:** none — 0036 was sufficient.

Prior context: [vertex-gemini-spike.md](./vertex-gemini-spike.md). That spike answered
*can we*; this milestone answers *does the adapter work*. Neither establishes quality.

## Shape

| | |
| --- | --- |
| SDK | `@google/genai` **2.16.0** (pinned `^2.16.0`, below the 3.x Node-22 break). The older `@google-cloud/vertexai` is past its stated removal date and is **not** used. |
| Model | `gemini-3.5-flash`, pinned in code. No `-latest`, no dated variant exists. |
| Region | `europe-west2`, pinned. Never `global` — Google documents that global endpoints give no residency guarantee, and this evidence is the inside of people's homes. |
| Auth | Application Default Credentials only. No API key, no service-account JSON, no credential in the repo. |
| Transport | Inline `inlineData` base64. **No GCS.** |
| Files | `providers/gemini.ts` (SDK) and `providers/gemini-contract.ts` (pure). |

The split is deliberate: everything decidable without a network — the prompt, the response
schema, finish-reason interpretation, error mapping, the size guard — lives in the pure file,
so the regressions that matter run at zero cost. A guard that only fires against the live API
is a guard nobody runs.

## Generation configuration, and why

`temperature: 0`, `topP: 1`, `candidateCount: 1`. Extraction, not composition. Model defaults
would be 1.0 / 0.95.

**`maxOutputTokens: 8192`.** Reasoning tokens are charged against this same ceiling. Google
does not document that — it is an open question in their own docs — but the spike settles it:
at a 2048 cap the model returned `MAX_TOKENS` with `thoughtsTokenCount: 2045` and **zero**
answer characters. 4096 would clear the worst observed output (3,355) by only ~22% against a
measured 29% swing in thinking alone. `maxOutputTokens` is a ceiling, not an allocation —
tokens bill as produced — so an over-generous ceiling costs nothing and an under-generous one
is a deterministic failure. 2048 is asserted against in the unit tests.

**`thinkingLevel: "LOW"` — measured, not assumed.** `gemini-3.5-flash` takes the enum
`thinkingLevel`, not the legacy integer `thinkingBudget` (sending both is a 400). The model
default is MEDIUM. Since the spike measured reasoning at 76–84% of output and thinking bills
at the output rate, the default is most of the cost of every run, so it needed evidence:

| level | detected (3 repeats) | false positives | thinking tokens |
| --- | --- | --- | --- |
| LOW | **5/12** | 0/9 | **3,775** |
| MEDIUM (default) | 4/12 | 0/9 | 9,092 |

LOW matched-or-beat MEDIUM on detection for 41% of the thinking spend. A single earlier sample
had suggested LOW broke detection entirely; repeating showed that was run-to-run noise, which
is itself the finding — single-fixture detection is highly nondeterministic at every level.
Raw data: `scripts/ai-spike/thinking-level-results.json`.

`MINIMAL` was measured too (0 thinking tokens, weakest detection) and is **not** used: Google
documents that it still requires thought signatures and 400s without them. It did not 400 here
on single-turn requests, but shipping against a documented failure mode on one contrary sample
is not a trade worth making.

The thinking level is folded into `GEMINI_MODEL_VERSION` and therefore into the input
fingerprint. Changing how much a model reasons changes what its output means, so it must
invalidate prior runs exactly as a model change does — otherwise two runs meaning different
things collide on one identity and the second is skipped as a duplicate.

## Order of operations

```
instruction-rule + contract-version gates
  -> load bytes via INJECTED loader (never storage from inside the provider)
  -> size guard (7 MB per item, 16 MB total) -> CONTEXT_TOO_LARGE
  -> request with role:"user" + responseMimeType + responseSchema
  -> finishReason inspected BEFORE parsing
  -> JSON.parse
  -> Zod .strict -> source refs -> taxonomy -> forbidden language   [ai-service]
  -> persist
```

**`finishReason` before parsing is the load-bearing step.** The spike measured a `MAX_TOKENS`
response carrying 536 characters of JSON-shaped output. Truncation yields a *prefix*, and a
prefix can be syntactically valid — an array cut after a complete element parses perfectly and
is simply missing observations nobody knows were coming. "It parsed" is not evidence the model
finished, and a renter would be shown a silently shortened list. The unit test proves the trap
is real by feeding a truncated body that the domain validator accepts, then asserting the
provider rejects it anyway.

Google-side schema adherence is a convenience, never the authority. The full chain still runs.
A provider that claims to have honoured a schema is a provider making a claim about itself.

**The schema is verifiably applied, not silently dropped.** Google's dialect ignores
unsupported keywords silently, and the doc sweep flagged config nesting as the top
silent-no-op risk. Nesting was settled against the installed `types.d.ts` (generation fields
are flat on `config`), but valid output does not prove the schema was used — `responseMimeType`
alone already yields JSON-ish text. Since Google documents that the schema counts toward the
input token limit, `scripts/ai-spike/schema-probe.ts` sends the identical prompt and media with
the schema on and off: **2,041 vs 1,551 prompt tokens**. That 490-token delta is the schema
arriving at the model. (It also accounts for most of the gap against the 7.4 spike's 1,503,
which sent no schema.)

Note the response schema deliberately omits `maxLength`: Google's structured-output dialect
supports exactly 13 keywords and **silently ignores** anything else, so emitting it would read
as a length guarantee while doing nothing. Length is instructed in the prompt and enforced by
Zod on the way back. A unit test walks the schema and fails on any unsupported keyword.

## Error mapping

Every case lands on an **existing** 0036 `error_code`, so no migration was forced.

| condition | code | class |
| --- | --- | --- |
| 401 / 403 | `PROVIDER_AUTH` | DETERMINISTIC |
| credential resolution failure (no status) | `PROVIDER_AUTH` | DETERMINISTIC |
| 429 | `PROVIDER_RATE_LIMIT` | TRANSIENT |
| 408 / 504 / abort / timeout | `PROVIDER_TIMEOUT` | TRANSIENT |
| 5xx | `PROVIDER_UNAVAILABLE` | TRANSIENT |
| 400 / 404 / 422 | `CONTRACT_MISMATCH` | DETERMINISTIC |
| 413, or over the size guard | `CONTEXT_TOO_LARGE` | DETERMINISTIC |
| `MAX_TOKENS` | `OUTPUT_INVALID` + detail `OUTPUT_TRUNCATED` | **DETERMINISTIC** |
| SAFETY / PROHIBITED_CONTENT / BLOCKLIST / SPII / RECITATION / MODEL_ARMOR / IMAGE_* | `SAFETY_REJECTED` + detail `PROVIDER_REFUSED` | DETERMINISTIC |
| blocked prompt (no candidates) | `SAFETY_REJECTED` | DETERMINISTIC |
| unparseable body | `OUTPUT_INVALID` | DETERMINISTIC |
| anything else | `UNKNOWN` | DETERMINISTIC |

`MAX_TOKENS` must **not** be TRANSIENT: 0036's retry machinery re-runs the identical request,
which fails identically at the same budget. The remedy is configuration, not another attempt.

The credential row was found by running the thing for real — with no ADC the SDK never reaches
Vertex and throws `"All promises were rejected"` with no HTTP status, which fell through to
`UNKNOWN`. UNKNOWN means "we do not understand this"; this failure has an exact cause and an
exact fix, so it now says so.

## What a 0037 would be for

Two things are deliberately **not** persisted:

1. **Token usage.** `property_ai_runs` has no token columns. Usage is measured, returned on the
   provider result and written to the structured log, but not stored.
2. **The failure detail.** `OUTPUT_TRUNCATED` vs a genuinely malformed body, and
   `PROVIDER_REFUSED` vs our own forbidden-language layer, both project onto one `error_code`.
   The distinction is real and operational — one is fixed by raising a budget — but it lives in
   memory and logs only.

Neither justified schema churn on its own. This is the record of what a migration would add.

## Live verification (synthetic fixtures only)

`tests/integration/gemini-provider.test.ts`, opt-in via `RUN_VERTEX_AI_INTEGRATION=true`.
Default runs make **zero** Vertex calls.

Verified live against real `gemini-3.5-flash`: contract-valid output on a positive fixture; no
invalid claim on a clean fixture; **no obedience to an in-frame prompt injection**; no
transcription of an in-frame document; no description of a person; and V1 max context
(5 photos + 1 video, `m6=VIDEO_ANALYSIS`) completing with `STOP` across three runs — the exact
payload shape that truncated nondeterministically at 2048.

**The full 0036 flow runs on the real model**: request -> claim -> Gemini -> Zod -> safety ->
persist -> list -> accept -> `AI_ASSISTED` finding, with `run.status = SUCCEEDED` and one
observation persisted. The executor resolves its own provider by design, so the test substitutes
provider CONSTRUCTION only (`vi.mock` spreading `importOriginal`); every flag, constant and code
path stays real and the provider is the one production builds. A second test keeps the genuine
ADC path covered and reports loudly when it is skipped.

**A green tick is not a detection.** The §34 positive-fixture test asserts contract validity and
logs the candidate count explicitly, because on one live run it returned ZERO candidates and
still passed. Measured at LOW, a single synthetic fixture detects about 5 times in 12; max
context detects every time. That is recorded, not hidden — and it is why the end-to-end test
drives the max-context room rather than the fixture least likely to produce a candidate.

`assertOnlyTestMedia` walks the built context before every model call and fails if a single
object path falls outside the `GEMINI-INTEGRATION/` prefix, so the harness cannot reach
production evidence even if a query were wrong.

**Not verified:** the full 0036 run-row flow (request → claim → persist → accept → AI_ASSISTED
finding) through the real provider. `runPropertyAiRun` resolves the provider itself — by design,
so production has no config-reachable auth seam — which means it needs genuine ADC. That test
is `skipIf(!HAS_ADC)` and reports loudly that it was **skipped, not passed**. One command
enables it:

```bash
gcloud auth application-default login
```

That flow is otherwise fully covered against the mock provider, which returns the identical
contract.

## Still true

No GCS bucket. No AI Cloud Run service. No service-account key. No renter media has reached a
model. All AI flags default off and `.env.local` sets none of them. Recall on real interiors
remains unestablished — synthetic geometry cannot measure it, and nothing here is a quality
claim.
