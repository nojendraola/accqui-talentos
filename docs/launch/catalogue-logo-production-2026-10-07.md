# Catalogue and official logo release receipt — 7 October 2026

Final accepted release state, **7 October 2026, 20:44 UTC: API and both web
services live at 100% of the pinned revisions below.** PR #164 is merged and its
exact-head CI passed. An initial public browser failure caused verified rollback;
the older cached homepage was then diagnosed, bounded cache convergence was
added to release acceptance, and the same immutable candidates were promoted
again. The final actual-domain HTTP smoke and all **20/20 phone/desktop browser
checks passed**, without page/console errors or attempted unapproved requests.
This acceptance covers the scoped catalogue/navigation/artwork release, not
unrelated provider activations or authenticated customer workflows.
Final read-only revision, digest, configuration and public health verification
completed at `2026-10-07T20:44:43.816Z`; the API Events capability check returned
HTTP 200 without initiating a payment.

## Scope and controls

The release retains the founder-selected original layout with the proper
official Accqui logo, completed navigation repairs and the GCP single-source
catalogue. The superseded mobile simplification is excluded. Portal vouchers use
the official SVG; email artwork uses its opaque PNG rendition. Issued voucher
codes, wording, agreed terms and delivery behavior are preserved. Catalogue
publication and eligibility predicates remain authoritative; artwork binds to
server-derived allowlisted `sourceKey`, never a display-name match.

No migrations, feature-flag changes, IAM changes, funding, points awards, real
charges, customer sends or resends are included. Identity/data authority, Careers,
Events payments and DNS are preserved. Pending migration files are not evidence
of execution. The release receipt and handoff follow-up are documentation only;
they do not require rebuilding or redeploying the accepted runtime.

The candidate configuration scope is immutable image and per-build
`DEPLOYMENT_VERSION` pins, plus the approved **Rewards candidate only** Direct VPC
route: network `accqui-rewards-production`, subnet `accqui-serverless-production`,
egress `private-ranges-only`. Apex networking is preserved. Actual scaling caps
remain **Rewards 2 / Apex 10**, unchanged; the older draft's Apex 5 is superseded.
Traffic rollback establishes the serving revisions below, not restoration of
the latest candidate service template.

## Source and immutable artifacts

- Web [PR #164](https://github.com/nojendraola/accqui-talentos/pull/164) merged as
  `76f5d9e11a0cc4ed0b33152cbf0feddee0c5d217`, from accepted head
  `bd104321c179c5b82aa57af723f711ff9d4c74cd`.
- API [PR #58](https://github.com/nojendraola/accqui-mobile/pull/58) merged as
  `249a4c62efe0f93f7ed5b3caed949b23b98c77a1`; built source
  `21211100898d4111a4facc29fbc48dfefff8f1f2`.

| Artifact | Build ID | Image digest | Final serving state |
| --- | --- | --- | --- |
| API | — | `sha256:0560a6419da0f49af359905746dfe5b0e4e818dbc8bb7656f2401412c750d225` | 100% traffic to `accqui-rewards-api-production-cat-1007-2121` |
| Rewards web | `547067f4-66b0-4125-8fab-afb10c5286ea` | `sha256:217e92887a75f72ac909f385c6ecd4ea856b240228a83e92c7bb1301b6879403` | 100% `accqui-web-rewards-production-cat-logo-1007-3b8d` |
| Apex web | `d9e7b23a-eb49-46e4-a97d-3da7f291849b` | `sha256:e7d7dbc8c25c831840c9cddc6a825ed57bec3a3bc729bbf06df06163e7594883` | 100% `accqui-web-production-cat-logo-1007-3b8d` |

Read-only local Git verification reproduced exact source parity between Rewards
built commit `1b0103cb22e30807fe3c39066e870ed2f369be0e`, Apex built commit
`a29308bba697bc66a1d9b3ece13ef5f30c6fdc0e` and accepted head `bd10432`:
**1,492 entries**, fingerprint
`887daf2c552f8946be6df042e1b4f5339f4982a3dcc49392bb932afec4c4a727`.
This is SHA-256 of newline-terminated `git ls-tree -r --full-tree` entries,
excluding only paths under top-level `tests/`; modes and object IDs match.
The later changes are tests only. These images were built from the earlier
commits, not rebuilt from `bd10432`; source parity does not establish identical
image bytes or completed production acceptance.

## Verification and rollback

Successful [CI run 37671683381](https://github.com/nojendraola/accqui-talentos/actions/runs/37671683381)
on exact head `bd104321c179c5b82aa57af723f711ff9d4c74cd` reports:

- 269 web browser checks passed.
- 238 contracts: 236 passed, 2 skipped.
- 577 Events tests passed.
- Events browser matrices: 43 + 13 + 9 + 11 + 2 passed.

Main's supplied operational checkpoint reports API catalogue reads of **16
partners / 22 offers / 16 sourceKeys**, 100% API promotion to the pinned revision,
passing dark-candidate browser checks (20/20 across both candidates) and passing
public HTTP smoke. These observed catalogue counts are not runtime limits.
The first promotion's public browser run then passed **19/20**, failing **Apex
desktop `/` navigation**. Both web traffic rollbacks were verified:

| Web service | Restored serving revision |
| --- | --- |
| `accqui-web-rewards-production` | `accqui-web-rewards-production-sx-release-1006-249b` |
| `accqui-web-production` | `accqui-web-production-ux0928` |

The old root's relative Rewards links were reproduced in both restored Cloud
Run HTML and the CDN-served page. They match the pre-repair source. The pinned
candidate uses the canonical Rewards origin; a complete public-origin shadow
browser run passed 20/20. During re-promotion, the actual apex root returned the
fingerprinted older cache twice, then returned the corrected navigation on read
three. The bounded guard only permits that known stale page; an unknown mismatch,
bad auth return, duplicate wrong link, non-HTML response or exhausted cache
window fails closed. Ten I/O-mocked rollout scenarios passed 362 checks,
including independent rollback after a second-service failure.

Final production HTTP acceptance passed exact health markers, official PNG
SHA-256, `no-store` public catalogue, 16/22/16 catalogue and source-key parity,
safe partner detail, honest missing partner, public/member discovery handoffs,
anonymous private API refusal, sign-in UI, current Events layout and the past
event's public detail. The Events listing currently contains **zero on-sale
events**; no event was republished or charged in this release.

Final production browser acceptance passed all 20 cases across `accqui.com` and
`rewards.accqui.com` at 390px/1280px. It covers root, Rent Rewards, sign-in,
Events surface separation and a sample partner detail; official branding,
overflow, link destinations and homepage keyboard menu controls pass. Provider
widgets/prefetches are explicitly excluded and no credentials are entered.
This is not a Google OAuth/session acceptance or full signed-in admin audit.

The approved network path was separately checked by a private, short-lived,
read-only job using the Rewards web runtime identity. It found zero live
`offer-vouchers` template overrides, so the checked-in official artwork is not
masked by an override. The job was deleted after verification. This proves that
transport/function read, not actual web-session database access or email delivery.
**Rewards `OUTBOX_ENABLED` remains false**; no dispatcher/sender activation or
customer email was performed. Existing messages are not rewritten or resent.

## Evidence provenance and continuation

Merge identity and source parity were checked locally. The integration owner
performed the cloud promotion, HTTP/browser acceptance and initial verified
rollback; separate bounded workers checked source/compiled-navigation boundaries,
release invariants and rollout-guard failure handling. All additional workers
are finished; none owns a continuing deployment. No source or completed CI
suite was rebuilt merely to increase worker count.

Implementation context: [catalogue/artwork audit](../audits/catalogue-single-source-2026-10-07.md),
[decision register](../DECISIONS.md), [team handoff](../TEAM_HANDOFF.md) and
[workstreams](../WORKSTREAMS.md). Their earlier dated local-only notes are not
current production receipts.

Existing helpers remain outside Git:
[read-only HTTP smoke](/private/tmp/accqui-release-20261007.Uq5R6f/read-only-web-smoke.mjs)
and [browser navigation smoke](/private/tmp/accqui-release-20261007.Uq5R6f/mobile-navigation-smoke.mjs).
These links identify ephemeral inspection/acceptance tooling, not immutable
result logs. The pins, outcomes and rollback instructions here are the durable
handoff. Do not infer live state from an older historical handoff entry.

## Narrow rollback runbook

If a critical scoped regression occurs, restore each web independently; a failed
restore must not prevent the other attempt. Verify the revision's 100% traffic
and its public health marker after each command.

```sh
gcloud run services update-traffic accqui-web-rewards-production --project accqui-rewards-production --region europe-west2 --to-revisions=accqui-web-rewards-production-sx-release-1006-249b=100 --quiet
gcloud run services update-traffic accqui-web-production --project accqui-rewards-production --region europe-west2 --to-revisions=accqui-web-production-ux0928=100 --quiet
```

Old health markers are respectively `249bf50a-b02c-4065-93e4-a8b93e40538e` and
`0c90cea2-33ed-4b4d-ae1e-59643fb038fb-contrast`. Retained tags/revisions remain
recoverable. Web rollback does not rewrite the latest candidate service template.
The API is independently accepted; only roll it back for an API regression and
restore `launch2` with `--update-tags`, preserving every other tag:

```sh
gcloud run services update-traffic accqui-rewards-api-production --project accqui-rewards-production --region europe-west2 --to-revisions=accqui-rewards-api-production-00021-wuf=100 --update-tags=launch2=accqui-rewards-api-production-00021-wuf --quiet
```

No rollback command changes schema, authority flags, DNS, funding or user data.
