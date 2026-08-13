# Accqui Move-In — production launch readiness checklist

**What this is.** A checklist of items to confirm before the property-first Accqui Move-In feature
is activated for real users. It exists so that privacy readiness can proceed *in parallel with*
development rather than blocking it.

**What this is not.** This document is not legal advice and states no legal conclusions. Items
below are written as things to establish and record, to be confirmed by a competent person
(a data protection adviser or solicitor). Where an item asks a question, the answer is not
assumed here.

**Scope of the concern.** The feature processes, in combination: precise device location at
capture time, photographs and video of the inside of people's homes, and multimodal AI analysis
of that imagery. Those three together are the reason this checklist exists.

---

## Development posture (no gate)

The following may proceed **before** any item below is complete, provided the feature remains
dark and no real user data is collected:

- writing and applying migrations
- building capture, collaboration, findings, and report code
- dark deployment with feature flags off
- testing with synthetic data

**The gate is activation for real users, not development.**

---

## 1. Privacy notice

- [ ] Privacy notice updated to describe the property-first Move-In feature specifically.
- [ ] Precise device location processing at capture time is described: what is collected, why,
      who can see it, and how long it is kept.
- [ ] Multimodal AI analysis of home-interior imagery is described, including which provider
      processes the imagery and where.
- [ ] The distinction between shared-area and private-room media is described.
- [ ] Report sharing is described: what a landlord receives, and that a delivered report cannot
      be recalled.
- [ ] **Existing statement reconciled.** The current notice says deleting "removes the photos and
      the data immediately". That is accurate for the V1 Move-In Record. It is not accurate for
      immutable property evidence. Confirm the wording distinguishes what is deleted immediately
      from what is retained as an immutable record, and for how long.
- [ ] Confirm the notice is updated in the same change that ships the property surface, not later.

## 2. Data protection impact assessment

- [ ] Establish whether a DPIA is required for this processing, and record the reasoning.
- [ ] If required, complete it before activation.
- [ ] Confirm it covers all three elements together: location data, imagery of the interior of
      homes, and automated/AI analysis of that imagery.
- [ ] Record who completed it and when.
- [ ] Record any mitigations it identifies, and confirm each is implemented or accepted.

## 3. Retention

> **Status change — 0030 AND 0031 are applied (2026-08-12).**
> `capture_gate_attempt_location` and `property_media` both EXIST in the live database,
> along with the private `property-evidence` bucket. All hold 0 rows / 0 objects, so
> nothing is accumulating yet — but the first real capture writes precise device
> coordinates, and the first real photo writes an image of the inside of someone's home.
>
> **Two SEPARATE retention decisions, deliberately not merged:**
>
> | Surface | Purpose | Retention | Status |
> |---|---|---|---|
> | `capture_gate_attempt_location` | proving proximity at capture time | `CAPTURE_LOCATION_RETENTION_DAYS` | **UNRESOLVED — production blocker** |
> | `property_media` + bucket objects | the evidence itself | evidence retention, TBD | **UNRESOLVED — production blocker** |
>
> Precise location is provenance about a moment; a photograph is the evidence a renter
> may need years later in a deposit dispute. They should not share a schedule, and the
> photo reaper deliberately does NOT delete location rows.
>
> **Abandoned-upload cleanup is implemented** (`/api/internal/reap-property-media`,
> hourly, dark until `CRON_SECRET` is set). That is housekeeping for uploads that never
> committed — it is NOT a retention policy and must not be mistaken for one: it never
> touches READY evidence.
>
> **Do not enable `PROPERTY_MOVE_IN_CAPTURE_ENABLED` for real users until both retention
> values above are chosen and their deletion jobs are running.**

- [ ] Decide the production value of `CAPTURE_LOCATION_RETENTION_DAYS` and record the reasoning.
      *(The schema is deliberately configurable; no default is encoded as policy.)*
- [ ] Decide retention for each personal-data surface, not only coordinates:
      - [ ] precise capture location
      - [ ] media bytes
      - [ ] media rows and their metadata
      - [ ] finding text authored by occupants
      - [ ] report snapshots and generated PDFs
      - [ ] audit log entries relating to the above
- [ ] Confirm a bounded, automated deletion job exists for each surface with a finite retention
      period, and that it is enabled.
- [ ] Confirm the retention actually implemented matches what the privacy notice says.

## 4. Controller position and registration

- [ ] Confirm who the data controller is for this processing.
- [ ] Establish whether a data protection fee is payable to the ICO for this organisation and
      this processing, and resolve the position.
- [ ] If a registration reference results, populate `LEGAL.icoRegistration` in `src/lib/legal.ts`.
      *(It is currently empty, under the file's own rule that a field stays blank until the real
      value is known.)*
- [ ] Confirm `LEGAL.companyNumber` is populated or deliberately left blank.
- [ ] Confirm the notice names the controller and gives a working contact route for data
      protection queries.

## 5. Erasure workflow

- [ ] Confirm an erasure request can actually be fulfilled end to end, and that someone has run
      it against realistic data.
- [ ] Confirm erasure works where evidence is referenced by an immutable report snapshot, and
      record what happens to the snapshot.
- [ ] Confirm erasure works for a departed occupant whose evidence other occupants still rely on,
      and record the outcome.
- [ ] Confirm two-phase erasure is implemented **before** any object storage outside Supabase
      holds evidence: the database locator must not be cleared until object deletion is verified.
- [ ] Confirm no storage retention lock or object hold is configured that could refuse a lawful
      deletion.
- [ ] Confirm the erasure backlog is queryable, so a stuck erasure is visible.
- [ ] Confirm the erasure behaviour described in the privacy notice matches the behaviour the
      system actually implements.

## 6. Location-specific confirmations

- [ ] Confirm precise coordinates do not reach: analytics, the property timeline, any
      housemate-visible API, general audit payloads, AI context, report snapshots, or logs.
- [ ] Confirm GPS EXIF is stripped from stored evidence objects, so location is not retained
      inside the image bytes after the retention period expires on the location table.
- [ ] Confirm the access path to precise coordinates is service-role only and audited.
- [ ] Confirm the audit records who, when, which row, and why — and not the coordinate values.

## 7. Claims and copy review

- [ ] Confirm no renter-facing or landlord-facing copy claims the location check cannot be faked,
      is guaranteed, is certified, is tamper-proof, or is admissible anywhere.
- [ ] Confirm the only proximity claim made is the agreed factual one: that the device location
      satisfied Accqui's configured property-proximity check at capture time.
- [ ] Confirm `scripts/banned-lexicon.sh` covers the new property surface and passes.
- [ ] Confirm AI-generated observation text is hedged, is marked as pending until a person stands
      behind it, and is never presented as an Accqui finding of fact.
- [ ] Confirm the consent UI states plainly that revoking sharing does not recall a report that
      has already been delivered.

## 8. AI processing

- [ ] Confirm which provider processes home-interior imagery, in which region, and under what
      terms.
- [ ] Confirm whether that provider retains or trains on the imagery, and record the answer.
- [ ] Confirm the privacy notice reflects that answer.
- [ ] Confirm analyzer inputs carry no identifiers, address, or coordinates.
- [ ] Confirm a person must act before any AI observation reaches a landlord-facing output.

---

## Sign-off

Activation for real users requires every section above to be complete or explicitly accepted,
with the acceptor and date recorded.

| Section | Complete / accepted | Who | Date |
| --- | --- | --- | --- |
| 1. Privacy notice | | | |
| 2. DPIA | | | |
| 3. Retention | | | |
| 4. Controller position | | | |
| 5. Erasure workflow | | | |
| 6. Location confirmations | | | |
| 7. Claims and copy | | | |
| 8. AI processing | | | |

Feature flags remain off until this table is complete.
