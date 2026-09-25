# Accqui Rewards production-candidate evidence — 25 September 2026

Status: **build-only gate passed**

This record covers immutable web and Rewards API/worker image construction and
push to the production Artifact Registry. It does not authorise or record a
deployment, migration, service revision, traffic change, DNS change, feature
activation, real payment, reward funding or real-user activation.

## Approved source

| Candidate | Repository | Source commit |
| --- | --- | --- |
| Rewards web | `nojendraola/accqui-talentos` | `87172769f996486787eb2e96cf37a5a2b98b56d9` |
| Rewards API and worker | `nojendraola/accqui-mobile` | `4c7c60f70171afc45149e033a6c3adf5c82c1ce5` |

The API repository's current `main` differs from the previously accepted
runtime source `705f18ec82ebb12b04e05683051c95e5602ac90e` only by the prior P1
evidence document. No API runtime file changed between those commits.

## Immutable candidates

### Rewards web

- Cloud Build: `167ad09a-d2cf-4610-9eab-67cdd22c885f`
- Image tag:
  `europe-west2-docker.pkg.dev/accqui-rewards-production/accqui-rewards/accqui-web-rewards-production:167ad09a-d2cf-4610-9eab-67cdd22c885f`
- Immutable digest:
  `sha256:1ebe041bfa945ad087ca1c877147a8df78b92a4888dd2039d9b5937ced437e4d`
- The production contract, image build and push stages passed.
- The build contract asserted the Rewards product surface and Supabase
  authority while financial writes, rent evidence, redemptions, account
  deletion, partner invitations, partner provisioning and visit check-ins
  remained off.

### Rewards API and worker

- Cloud Build: `95aba2db-a915-42a9-87ef-779fa2e58e26`
- Image tag:
  `europe-west2-docker.pkg.dev/accqui-rewards-production/accqui-rewards/launch-lite-backend:95aba2db-a915-42a9-87ef-779fa2e58e26`
- Immutable digest:
  `sha256:8d20adb985f9dede16ba4da02edaf604a65d35c3b8e073ed4d7813ac59fce272`
- Image build, container smoke, runtime-contract and push stages passed.
- The build ran with `_APPLY=0`. Its deploy stage completed without mutation
  and logged: `Deploy skipped. Set _APPLY=1 only after reviewing the rendered services.`

Both successful builds used the existing dedicated production build identity:
`accqui-rw-build-production@accqui-rewards-production.iam.gserviceaccount.com`.
No IAM role or service-account key was created or changed.

## No-runtime-change proof

Cloud Run was inventoried immediately before and after both builds. The serving
revisions and traffic assignments were unchanged, including:

| Runtime | Serving revision |
| --- | --- |
| Rewards API | `accqui-rewards-api-production-00008-zux` |
| Rewards worker | `accqui-rewards-worker-production-00002-4wl` |
| Main web | `accqui-web-production-contrast-0925` |
| Dedicated Rewards web | `accqui-web-rewards-production-p3b` |

The main web still serves 100% of production traffic from
`accqui-web-production-contrast-0925`. No new Cloud Run revision was created by
this build-only gate.

## Release boundary

These digests are release inputs only. They must not be deployed, migrated,
promoted or assigned traffic without the next explicit approval and its own
preflight, rollback and acceptance evidence.
