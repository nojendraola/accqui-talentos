# Content workflow (Sprint 6 — Workstream E)

The internal structure for everything Accqui publishes. **Workflow, not a CMS.**
The point of this document is that there is one pipeline, and every content
kind reuses it — so we never build a second publishing system, and we never
ship fabricated content.

## The one pipeline

```
Draft  →  Review (truth pass)  →  Publish  →  (optionally) Email opt-ins
```

- **Draft** — authored by a human (the founder). Lives admin-only. Never public.
- **Review** — the same standard as every sprint: could a sceptical renter
  screenshot a sentence and prove it false? If yes, it doesn't ship. Run
  `bash scripts/banned-lexicon.sh` if the draft touches a renter-facing file.
- **Publish** — flips status to `published`; only then is it public.
- **Email** — a *separate, explicit* action, never automatic on publish, and
  only ever to people who asked (consented opt-ins). Publishing ≠ blasting.

## Content kinds and where they live today

| Kind | Status | Home |
|---|---|---|
| **What We Heard** | **Built this sprint** | `heard_editions` table · `/admin/heard` (author/publish) · `/heard` (public) · `heard-edition` email |
| Renting stories (republished, with permission) | Structure ready | `story_submissions.consent_publish = true` rows are the eligible pool; surfaced in `/admin/stories`. Publication mechanism = a future "What We Heard" section or a future stories page — not built, not faked. |
| What to check before signing | Not built | Evergreen guide. When written, it follows the same Draft→Review→Publish pipeline. No fabricated checklist ships before a human writes it. |
| Founder updates | Not built | Build-in-public notes. Same pipeline. The honest "setback" note is the most valuable one. |
| Renting insights | = What We Heard | The insight pipeline IS the What We Heard editions — there is no separate "insights" surface to avoid analytics theatre. |

## Hard rules (carried from every sprint)

1. **No fabricated content.** No seeded editions, no invented insights, no
   fake stories. Every surface ships empty and stays empty until a human
   writes something true. `/heard` shows an honest "nothing yet" until the
   founder publishes edition 1.
2. **Consent is the gate for republishing a renter's words.** Only
   `consent_publish = true` stories are eligible, and even then anonymised.
3. **Email only the consented.** `story_submissions.wants_updates = true` is
   the only audience for a "What We Heard" send.
4. **One pipeline.** When a new content kind is needed, extend this workflow —
   do not build a parallel publishing system.

## Why this is deliberately small

Sprint 6 is "systems, not features." The content engine is a *workflow*, and
the only instance worth building now is the one the listening loop needs to
close: What We Heard. Everything else is documented here so the path exists —
and so no one is tempted to fill it with filler before there's something true
to say.
