# `/v1` — the API contract

`openapi.yaml` in this directory **is the API**. Everything else is a
projection of it.

## Why the contract is a YAML file and not a TypeScript type

The web app is TypeScript. The phone app is Swift. An Android app is planned.
A shared `types.ts` is not a contract — it is a TypeScript file that Swift and
Kotlin cannot read, so each of them gets a hand-written copy, and the copies
drift. One hand-written copy is a bug waiting; two is a maintenance model.

So the contract lives in a language neither client owns. OpenAPI 3.1 has
generators for Swift and Kotlin, so a second and third client cost roughly the
UI and roughly none of the wire layer. That is the entire reason this file
exists, and it is the reason for the rules below.

## The rules

**1. This file is the source of truth.** Clients are generated FROM it, or
hand-written against it and diffed against it. It is never regenerated from a
client, and it is never quietly edited to describe what a client already
shipped.

**2. Contract first, then code.** A `/v1` endpoint gets its entry here before
it gets a route handler. If you find yourself writing the YAML to match code
you already merged, the code went in the wrong order — say so in the PR rather
than silently documenting it.

**3. Every change is a versioned change.** Within `v1`, only ADDITIVE changes
are allowed:

| Change | Allowed in v1? |
| --- | --- |
| New endpoint | Yes |
| New optional response field | Yes |
| New optional request field | Yes |
| New `ApiErrorCode` value | Yes — but see below |
| New value in any other response enum | **No** |
| Removing or renaming a field | No |
| Making an optional request field required | No |
| Narrowing a type, or making a nullable field non-null | No |

A new value in a response enum is breaking, not additive, and this is the trap
most likely to catch someone here: a generated Swift or Kotlin decoder throws
on an unrecognised enum case. Adding `WALES` to `Jurisdiction` crashes every
shipped client that has not been rebuilt. It needs `/v2`, or a client-side
migration agreed before the value can ever be returned — not a one-line YAML
edit.

`ApiErrorCode` is the one exception, and only because the contract explicitly
requires clients to decode an unknown code to a default case. That obligation
is written into the schema description; it is not folklore.

Anything in the "No" column means `/v2`, running alongside `/v1` until the
oldest supported client has been retired. Old app installs do not update
themselves — that is what `minimumClientBuild` in the capabilities payload is
for.

**4. Enums mirror the database, and the direction of travel is one-way.**
The chain is: SQL `CHECK` constraint → the pure domain module in
`src/lib/property/*` → this file. A value never appears here first. Each enum's
`description` names the module it mirrors, so the diff to check is obvious:

- `ApiErrorCode` — `src/lib/api/v1/response.ts`
- `InspectionStatus`, `InspectionType`, `ParticipantRole`, `ParticipantStatus`,
  `InspectionRoomStatus` — `src/lib/property/inspection.ts`
- `RoomScope`, `RoomType` — `src/lib/property/rooms.ts`
- `Jurisdiction` — `src/lib/property/jurisdiction.ts`
- `OccupancySource`, `OccupancyStatus`, `OccupancyRole`, `PropertyStatus` —
  `src/lib/property/occupancy.ts`

The point of mirroring exactly is that a generated Android or Swift client
decodes a response with **no mapping layer**. The moment someone writes
`case "in_progress": return .inProgress` in a client, this file has failed at
its job.

**5. `x-status` is not decoration.** Each operation is marked `implemented` or
`planned`. `planned` means **not deployed** — the path 404s today. It is
documented so the shape is argued about once, before three clients encode three
different guesses. Nobody builds against a `planned` operation, and nobody
removes the marker without the route handler landing in the same change.

## What is in here today

| Operation | Status |
| --- | --- |
| `GET /v1/capabilities` | implemented — `src/app/api/v1/capabilities/route.ts` |
| `GET /v1/entry-state` | planned |
| `POST /v1/properties` | planned |
| `GET /v1/properties/{id}` | planned |
| `GET /v1/inspections/{id}` | planned |
| `GET /v1/inspections/{inspectionId}/capture-session` | implemented — `src/app/api/v1/inspections/[inspectionId]/capture-session/route.ts` |
| `POST /v1/inspections/{inspectionId}/capture-session` | implemented — `src/app/api/v1/inspections/[inspectionId]/capture-session/route.ts` |
| `DELETE /v1/inspections/{inspectionId}/capture-session` | implemented — `src/app/api/v1/inspections/[inspectionId]/capture-session/route.ts` |

## Conventions the whole surface obeys

- **Paths here read `/v1/...`; the deployed URL is `/api/v1/...`.** The `/api`
  prefix is a Next.js app-router fact, not a contract fact, so it lives in the
  `servers` URL. A generated client concatenates the two and reaches the real
  endpoint; moving off Next later changes one line instead of every path.

- **One envelope, no exceptions.** Every body is
  `{"ok": true, "data": …}` or
  `{"ok": false, "error": {"code": …, "message": …}}`.
  Both are produced by `ok()` / `fail()` in `src/lib/api/v1/response.ts`, which
  is the code-side authority this document mirrors. A route that hand-rolls
  `Response.json` is a bug.

- **The discriminant is `ok`, not the HTTP status.** Statuses are rewritten in
  transit by proxies, CDNs, service workers and at least one mobile HTTP stack.
  The documented statuses are accurate and worth logging; they are not what the
  parser branches on.

- **`code` is for logic, `message` is for a human.** Never the other way round.
  A shipping client renders its own copy keyed off `code`. The error code set
  is CLOSED — the richer internal vocabulary the server actions use
  (`NOT_IN_BETA`, `CLAIM_RACE_LOST`, …) describes our implementation and does
  not cross the wire. The mapping from those to wire codes is a table in the
  `ApiErrorCode` description, so nobody has to invent a second one.

- **Auth is a bearer JWT and there is no cookie fallback.** The native clients
  share an origin with the web app, so a WebView or cross-site request arrives
  with our session cookies attached; accepting them would authenticate exactly
  the requests that most need refusing. Absent header is a refusal at every
  endpoint, which is why no operation declares an optional-auth override.

- **404, not 403, for resources whose existence is private.** A property the
  caller has no occupancy on returns 404. A 403 there would be an existence
  oracle for any address in the country. `FORBIDDEN` is only for a caller who
  can already see the thing and lacks authority for the specific action.

- **Nullability is copied from the generated database row types**
  (`src/lib/supabase/types.ts`), not guessed, so `String?` in a generated client
  lands exactly where the column is nullable.

- **Nothing sensitive is on this contract.** No coordinates, no distance or
  accuracy, no tenancy id, no flag names, no counts. Those are omissions with
  reasons, documented in `AGENTS.md`; do not add a field here that would put one
  back.

## Checking it

No generator and no new dependency. The check that matters is that the document
parses and every `$ref` resolves — an unresolved `$ref` is silent in an editor
and fatal in a generator:

```
node -e '
const y=require("js-yaml"),f=require("fs");
const d=y.load(f.readFileSync("docs/api/v1/openapi.yaml","utf8"));
const bad=[];(function w(n){if(!n||typeof n!=="object")return;
if(typeof n.$ref==="string"){const p=n.$ref.replace(/^#\//,"").split("/");
let c=d;for(const k of p){c=c?.[k];}if(c===undefined)bad.push(n.$ref);}
Object.values(n).forEach(w);})(d);
console.log(bad.length?"UNRESOLVED: "+bad.join(", "):"ok: all $refs resolve");'
```

(`js-yaml` is already present transitively — this adds nothing to
`package.json`.)

When a generator is eventually added, it goes in CI as a build-time check that
the document still generates, not as a runtime dependency of the app.
