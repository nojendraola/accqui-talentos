// Applicant portal. Signed-out applicants get a magic-link sign-in screen;
// signed-in applicants see the status of their application, the role(s) they
// applied for, and any interview that's been arranged.
//
// Server Component (the default in Next 15). We read the session via the
// cookie-backed server client and never expose anything but this applicant's
// own rows — RLS is the real boundary, the email/user_id match is belt-and-braces.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/types";
import { NotificationBell } from "@/components/NotificationBell";
import { HashSessionHandler } from "@/components/portal/HashSessionHandler";
import { PortalTopBar } from "@/components/portal/PortalTopBar";
import { ResumeCard } from "@/components/portal/ResumeCard";
import { SCREENS } from "@/components/join/flow/screens";
import { buildMetadata } from "@/lib/seo";
import { googleCalendarUrl } from "@/lib/calendar";
import { getAppBaseUrl, getCandidateBookingPath } from "@/lib/cal/client";
import { isBetaCohortMember } from "@/lib/property/beta-cohort";

// The progress denominator: how many legacy steps the flow has (currently 6).
// Derived from the screen registry so it stays in sync if the flow changes.
const TOTAL_STEPS = Math.max(...SCREENS.map((s) => s.legacyStep));

export const metadata: Metadata = buildMetadata({
  title: "Your application",
  description:
    "Sign in to view your application status, the role you applied for, and any interview details.",
  path: "/portal",
});

type ApplicationStatus = Database["public"]["Enums"]["application_status"];

type StatusTone = "received" | "progress" | "good" | "rest";

// Friendly, warm reads of each status — British spelling, Mission voice.
// `tone` drives the accent colour so good news feels good and a pause feels calm.
// `headline` is the human sentence for the card's h2 — the pill keeps the
// short label, so the most prominent slot no longer repeats the word the
// user just read in the pill.
const STATUS_LABELS: Record<
  ApplicationStatus,
  { label: string; headline: string; description: string; tone: StatusTone }
> = {
  new: {
    label: "Received",
    headline: "Your application landed safely.",
    description: "We're reading it. Thank you for taking the time. We read every one properly.",
    tone: "received",
  },
  ai_reviewed: {
    label: "Under review",
    headline: "Things are moving.",
    description:
      "Your application has had a first organising pass (our tools help us sort and summarise) and it's in the queue for a person to read properly.",
    tone: "progress",
  },
  manual_review: {
    label: "Being read by a person",
    headline: "A real person is on it.",
    description: "A human is going through your answers now. This is the considered part.",
    tone: "progress",
  },
  shortlisted: {
    label: "Shortlisted",
    headline: "You've stood out.",
    description: "We'd like to take this further. Expect to hear from us soon.",
    tone: "good",
  },
  interview_invited: {
    label: "Interview invited",
    headline: "We'd love to talk.",
    description: "Look out for a note from us with the details below.",
    tone: "good",
  },
  interview_booked: {
    label: "Interview booked",
    headline: "It's in the diary.",
    description: "The time and joining link are below. See you there.",
    tone: "good",
  },
  interview_complete: {
    label: "Interview done",
    headline: "We're reflecting.",
    description: "Thank you for the conversation. We're reflecting and will be back in touch.",
    tone: "progress",
  },
  task_sent: {
    label: "Task sent",
    headline: "Over to you, no rush.",
    description: "We've sent you something to work on. Take your time, there's no trick to it.",
    tone: "progress",
  },
  offer: {
    label: "Offer",
    headline: "It's good news.",
    description: "We'd love to have you involved. Check your inbox: the details are on their way.",
    tone: "good",
  },
  accepted: {
    label: "You're in",
    headline: "It's official.",
    description: "Welcome aboard. We're so glad you're here. More very soon.",
    tone: "good",
  },
  waitlisted: {
    label: "On the waitlist",
    headline: "Not quite yet.",
    description: "Not a no. The timing wasn't quite right. We'll be in touch if a spot opens.",
    tone: "rest",
  },
  rejected: {
    label: "Not this time",
    headline: "Not the news we like giving.",
    description: "We won't be taking this one forward. It was a genuine pleasure to read. Thank you.",
    tone: "rest",
  },
  withdrawn: {
    label: "Withdrawn",
    headline: "This one's closed.",
    description: "This application has been withdrawn. If that's a surprise, do get in touch.",
    tone: "rest",
  },
};

// The feedback page only has content once an interview has actually happened.
// Before these statuses, "View your interview feedback →" is a guaranteed
// dead end, so we don't show it.
const FEEDBACK_VISIBLE_STATUSES: ApplicationStatus[] = [
  "interview_complete",
  "task_sent",
  "offer",
  "accepted",
  "waitlisted",
  "rejected",
];


function formatDate(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Europe/London",
  }).format(date);
}

function formatDateTime(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
    // Pin UK time so the portal matches /book, the admin, and the email.
    timeZone: "Europe/London",
  }).format(date);
}

// A small, dependency-free relative-time label ("12 minutes ago", "yesterday").
// Used by the saved-draft ResumeCard so "last saved" reads warmly. Falls back
// to an absolute date for anything older than ~a week, and returns null for
// missing/invalid input so the caller can simply omit the bit.
function formatRelativeTime(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const diffMs = Date.now() - date.getTime();
  const sec = Math.round(diffMs / 1000);
  if (sec < 45) return "just now";
  const min = Math.round(sec / 60);
  if (min < 60) return `${min} minute${min === 1 ? "" : "s"} ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr} hour${hr === 1 ? "" : "s"} ago`;
  const day = Math.round(hr / 24);
  if (day === 1) return "yesterday";
  if (day < 7) return `${day} days ago`;
  return formatDate(value);
}

export default async function PortalPage() {
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // ── Signed out ─────────────────────────────────────────────────────────
  // Centralised at /auth/signin — that page has the full magic-link +
  // password + sign-up surface. ?next=/portal bounces them straight back
  // here once signed in. HashSessionHandler is mounted globally in the
  // root layout, so any stray #access_token in the URL self-heals first.
  if (!user) {
    redirect("/auth/signin?next=/portal");
  }

  // ── Fetch the user's role (for admin-link in topbar + admin welcome card).
  // profiles.role is "admin", "super_admin", or null. Failure is non-fatal —
  // we just treat them as a normal applicant in that case.
  const { data: profileRow } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();
  const role =
    profileRow?.role === "admin" || profileRow?.role === "super_admin"
      ? (profileRow.role as "admin" | "super_admin")
      : null;
  const isAdmin = role !== null;

  // ── Leeds beta: has this user accepted a beta invite? ──────────────────
  // beta_invites is admin-RLS-only, so this is a service-role read scoped to
  // the signed-in user's own id — it reveals nothing beyond "their invite
  // exists". Failure is non-fatal (same posture as the role fetch above):
  // the record card simply doesn't render this visit, and /record itself
  // remains reachable directly.
  let hasBetaRecordAccess = false;
  try {
    const { data: betaInvite } = await supabaseAdmin()
      .from("beta_invites")
      .select("id")
      .eq("accepted_by", user.id)
      .limit(1)
      .maybeSingle();
    hasBetaRecordAccess = Boolean(betaInvite);
  } catch (err) {
    console.error("portal beta-invite check failed:", err);
  }

  // The property-first Move-In cohort. A DIFFERENT mechanism from the V1
  // `beta_invites` above — that gates /record, this gates /property — and the
  // two are not interchangeable. Same non-fatal posture: a failed lookup hides
  // the card for this visit rather than breaking the portal, and every action
  // behind it re-checks membership itself, so the card is a courtesy.
  let inPropertyBeta = false;
  try {
    inPropertyBeta = await isBetaCohortMember(user.id);
  } catch (err) {
    console.error("portal property-beta check failed:", err);
  }

  // ── Signed in: find this applicant's row(s) ────────────────────────────
  // An anonymous draft submitted before sign-in won't carry user_id, so we
  // also match on the email the magic link was issued to. `or` covers both.
  const email = user.email ?? "";
  const orFilters = email
    ? `user_id.eq.${user.id},email.eq.${email}`
    : `user_id.eq.${user.id}`;

  const { data: applicants } = await supabase
    .from("applicants")
    .select(
      "id, full_name, email, role_interests, status, submitted_at, created_at, draft, email_verified_at, updated_at",
    )
    .or(orFilters)
    .order("submitted_at", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false });

  // The most-recent submitted row drives the existing status/interview/feedback
  // surface. A SAVED draft (draft = true, never submitted) drives the
  // ResumeCard. Splitting them here is the fix for the misleading-status bug:
  // a draft-only applicant must NOT see a fake "submitted" status, and a
  // submitted applicant keeps every bit of their existing experience.
  const submittedApp = applicants?.find((a) => !a.draft) ?? null;
  const draftApp = applicants?.find((a) => a.draft) ?? null;

  // `application` is retained for the bits that legitimately apply to ANY row
  // (the hero greeting name, the empty-state branch). The submitted-status
  // section below is driven by `submittedApp`, not this.
  const application = submittedApp ?? draftApp ?? null;

  // Any role(s) they applied for, gathered across all matched rows so we don't
  // drop one if they applied more than once. role_interests is a text[] column.
  const roles = Array.from(
    new Set(
      (applicants ?? [])
        .flatMap((a) => a.role_interests ?? [])
        .filter((r): r is string => Boolean(r && r.trim())),
    ),
  );

  // Pull the most recent interview in parallel with nothing else pending.
  // Previously this was a conditional sequential await after applicants resolved —
  // now it fires as soon as we have application.id, saving one round-trip stall.
  let interview:
    | Pick<
        Database["public"]["Tables"]["interviews"]["Row"],
        "id" | "scheduled_at" | "meeting_url" | "duration_minutes"
      >
    | null = null;

  // Interviews only ever belong to a SUBMITTED application, so key this on
  // `submittedApp` — a draft-only applicant skips this round-trip entirely.
  if (submittedApp) {
    const { data: interviews } = await supabase
      .from("interviews")
      .select("id, scheduled_at, meeting_url, duration_minutes")
      .eq("applicant_id", submittedApp.id)
      .order("scheduled_at", { ascending: false, nullsFirst: false })
      .limit(1);
    interview = interviews?.[0] ?? null;
  }

  // ── Saved-draft progress (only fetched when there IS a draft) ──────────────
  // Mirrors the aggregation the admin in-progress view does: furthest step
  // (floored at 1, since basics are always saved), how many answers exist, and
  // when the most recent answer landed. Plus whether a CV is on file. Scoped to
  // THIS applicant's own draft id only — same RLS boundary as everything else.
  let draftFurthestStep = 1;
  let draftAnswersFilled = 0;
  let draftCvUploaded = false;
  let draftLastSavedLabel: string | null = null;

  if (draftApp) {
    const [{ data: answers }, { count: cvCount }] = await Promise.all([
      supabase
        .from("candidate_answers")
        .select("step, updated_at")
        .eq("applicant_id", draftApp.id),
      supabase
        .from("uploads")
        .select("id", { count: "exact", head: true })
        .eq("applicant_id", draftApp.id)
        .eq("kind", "cv"),
    ]);

    draftAnswersFilled = answers?.length ?? 0;
    draftCvUploaded = (cvCount ?? 0) > 0;

    let lastAnswerMs = 0;
    for (const a of answers ?? []) {
      if (typeof a.step === "number") {
        draftFurthestStep = Math.max(draftFurthestStep, a.step);
      }
      const t = a.updated_at ? Date.parse(a.updated_at) : 0;
      if (!Number.isNaN(t) && t > lastAnswerMs) lastAnswerMs = t;
    }

    // lastSaved = the more recent of the draft row's own updated_at and the
    // latest answer write, so it reflects any kind of edit they made.
    const draftUpdatedMs = draftApp.updated_at
      ? Date.parse(draftApp.updated_at)
      : 0;
    const lastSavedMs = Math.max(
      Number.isNaN(draftUpdatedMs) ? 0 : draftUpdatedMs,
      lastAnswerMs,
    );
    draftLastSavedLabel = lastSavedMs
      ? formatRelativeTime(new Date(lastSavedMs).toISOString())
      : null;
  }

  // The submitted-status surface is driven STRICTLY by `submittedApp` so a
  // draft-only applicant never sees a misleading "you submitted" status.
  const status = submittedApp ? STATUS_LABELS[submittedApp.status] : null;
  const submittedOn = formatDate(submittedApp?.submitted_at ?? null);
  const interviewWhen = formatDateTime(interview?.scheduled_at ?? null);
  const interviewBookUrl = interview ? `/book/${interview.id}` : "";
  const interviewIcsUrl = interview ? `/book/${interview.id}/calendar` : "";
  const interviewGoogleUrl = interview?.scheduled_at
    ? googleCalendarUrl({
        title: "Accqui interview",
        startIso: interview.scheduled_at,
        durationMinutes: interview.duration_minutes ?? 30,
        description:
          "Your Accqui interview. An honest conversation, not an interrogation.",
        location:
          interview.meeting_url ??
          `${getAppBaseUrl()}${getCandidateBookingPath(interview.id)}`,
      })
    : "";

  return (
    <div className="dsgn-play">
      {/* Recover any session that arrived in the URL hash (Supabase implicit-
          flow fallback when redirect_to wasn't allowlisted). Self-heals + reloads. */}
      <HashSessionHandler />
      <a href="#main" className="play-skip">Skip to content</a>
      <main id="main" className="play-portal">
        <div className="play-portal__container">

          {/* Group 7 fix: adopt the shared PortalTopBar so /portal,
              /portal/data, /portal/feedback share one source of truth for
              brand + notification + sign-out.
              v3: userRole is deliberately NOT passed here — on /portal the
              admin banner below carries the single "Go to admin →" CTA, so
              a second topbar "Admin →" would duplicate it. Sub-pages (no
              banner) keep the topbar link. */}
          <PortalTopBar
            contextLabel={isAdmin ? "Admin portal" : "Your application"}
            rightSlot={<NotificationBell />}
          />

          {/* Hero */}
          <div className="play-portal__hero">
            <div className="play-portal__greeting">
              Signed in as {user.email}
            </div>
            <h1 className="play-portal__h1">
              {application?.full_name
                ? `Hello, ${application.full_name.split(" ")[0]}.`
                : "Your application."}
            </h1>
          </div>

          {isAdmin && (
            // ── Admin banner ──────────────────────────────────────────────
            // Slim single row: badge, one line, one CTA. (Was a full
            // status-sized card that duplicated the topbar's Admin and
            // Account buttons and pushed the application status below the
            // fold for admin-applicants.)
            <div className="play-card play-portal__admin-banner">
              <span className="play-badge play-badge--ink">
                {role === "super_admin" ? "Super admin" : "Admin"}
              </span>
              <p>
                Welcome back. Your applicant view is below. Ops work lives in
                the admin panel.
              </p>
              <Link
                href="/admin"
                className="play-portal__btn play-portal__btn--primary"
              >
                Go to admin →
              </Link>
            </div>
          )}

          {inPropertyBeta && (
            // ── Property-first Move-In (founder beta) ─────────────────────
            // The entry point to the property-first product. Gated on the
            // cohort — the same `beta_testers` rows every other beta surface
            // uses — because capture is a GLOBAL flag with no cohort of its
            // own, so this card is where "controlled beta" starts. The hub it
            // links to re-resolves the state server-side and owns the copy for
            // every case, so this is only ever a door.
            //
            // Deliberately distinct from the /record card below: that is the
            // frozen V1 record, this is the property-first system. Two products
            // with one name would be worse than two names.
            <div
              className="play-card"
              style={{ marginBottom: "18px" }}
              aria-label="Your Move-In Record"
            >
              <p className="play-eyebrow" style={{ marginBottom: "12px" }}>
                Move-In Record
              </p>
              <p className="play-portal__status-body">
                Document the condition of your home room by room, with
                photographs dated the moment they reach us.
              </p>
              <div className="play-portal__actions" style={{ marginTop: "14px" }}>
                <Link href="/property" className="play-portal__btn play-portal__btn--primary">
                  Open your Move-In Record →
                </Link>
              </div>
            </div>
          )}

          {hasBetaRecordAccess && (
            // ── Move-in record card (Leeds beta) ──────────────────────────
            // Quiet card for users who accepted a beta invite. Sits above the
            // application branch because it applies whatever their hiring
            // application state is — many beta members have none at all.
            <div
              className="play-card"
              style={{ marginBottom: "18px" }}
              aria-label="Your move-in record"
            >
              <p className="play-eyebrow" style={{ marginBottom: "12px" }}>
                Your move-in record
              </p>
              <p className="play-portal__status-body">
                Rooms, photos, and notes for your tenancy. Photos are
                timestamped the moment they reach us, and the record is yours
                to export or delete at any time.
              </p>
              <div className="play-portal__actions" style={{ marginTop: "14px" }}>
                <Link href="/record" className="play-portal__btn">
                  Open your record →
                </Link>
              </div>
            </div>
          )}

          {draftApp && (
            // ── Saved draft — top of the application area ───────────────────
            // FUNNEL-CRITICAL: a saved draft (never submitted) gets its own
            // calm "pick up where you left off" card at the top. It sits ABOVE
            // any submitted status (an applicant can have both: an in-flight
            // draft and an earlier submitted application), and its CTA reuses
            // the existing server-backed resume in FlowEngine via /join/apply.
            <ResumeCard
              furthestStep={draftFurthestStep}
              totalSteps={TOTAL_STEPS}
              answersFilled={draftAnswersFilled}
              lastSavedLabel={draftLastSavedLabel}
              cvUploaded={draftCvUploaded}
              emailVerified={Boolean(draftApp.email_verified_at)}
            />
          )}

          {!submittedApp ? (
            !draftApp ? (
              // ── Empty state ──────────────────────────────────────────────
              // Only when there is NO submitted application AND NO saved draft.
              // (A draft-only applicant sees the ResumeCard above instead.)
              <div className="play-portal__empty">
              <h2 className="play-portal__empty-title">
                {isAdmin
                  ? "No application linked to this email."
                  : "We can’t find an application for this email yet."}
              </h2>
              <p className="play-portal__status-body" style={{ marginBottom: "24px" }}>
                {isAdmin
                  ? "This is your admin user. You don’t have an applicant record. Use the admin panel above for ops work."
                  : "If you applied with a different address, sign out and try that one. Otherwise, we’d love to hear from you. It only takes a few minutes."}
              </p>
              {!isAdmin && (
                <div className="play-portal__actions">
                  <Link
                    href="/join/apply"
                    className="play-portal__btn play-portal__btn--primary"
                  >
                    Start an application →
                  </Link>
                </div>
              )}
              </div>
            ) : (
              // Draft-only applicant: the ResumeCard above is the whole story.
              // No submitted status, timeline, interview or feedback applies yet.
              null
            )
          ) : (
            <>
              {/* Status card */}
              <div className="play-portal__status">
                <div className="play-portal__status-row">
                  <span className={`play-portal__status-pill play-portal__status-pill--${status?.tone ?? "received"}`}>
                    {status?.label}
                  </span>
                </div>
                <h2 className="play-portal__status-headline">
                  {status?.headline}
                </h2>
                <p className="play-portal__status-body">
                  {status?.description}
                </p>
                <div className="play-portal__status-meta">
                  <span>
                    {submittedOn ? "Submitted" : "Started"}{" "}
                    <strong>{submittedOn ?? formatDate(submittedApp.created_at) ?? "—"}</strong>
                  </span>
                </div>
              </div>

              {/* "What happens next" — shown only when the application is
                  submitted AND no interview is arranged yet. This is the
                  "waiting" window where reassurance matters most; once an
                  interview lands, the interview card supersedes it. */}
              {!interview && (
                <div
                  className="play-card"
                  style={{ marginBottom: "18px" }}
                  aria-label="What happens next"
                >
                  <p className="play-eyebrow" style={{ marginBottom: "16px" }}>
                    What happens next
                  </p>
                  <ol className="play-timeline">
                    <li className="play-timeline__item">
                      <span className="play-timeline__num" aria-hidden="true">1</span>
                      <div>
                        <h3 className="play-timeline__title">
                          You&apos;ve sent it
                        </h3>
                        <p className="play-timeline__body">
                          Safely received, and we&apos;ve confirmed it in your inbox too.
                        </p>
                        <p className="play-timeline__when">Done</p>
                      </div>
                    </li>
                    <li className="play-timeline__item">
                      <span className="play-timeline__num" aria-hidden="true">2</span>
                      <div>
                        <h3 className="play-timeline__title">
                          A person reads it
                        </h3>
                        <p className="play-timeline__body">
                          We use AI tools to help us organise and summarise.
                          But a person reads your application properly, and
                          people make every decision. It takes a little time
                          to read yours carefully.
                        </p>
                        <p className="play-timeline__when">Usually within a week</p>
                      </div>
                    </li>
                    <li className="play-timeline__item">
                      <span className="play-timeline__num" aria-hidden="true">3</span>
                      <div>
                        <h3 className="play-timeline__title">
                          We&apos;ll come back to you
                        </h3>
                        <p className="play-timeline__body">
                          Either to set up a chat, or with a thoughtful no.
                          Either way, you&apos;ll hear from a real person.
                        </p>
                        <p className="play-timeline__when">By email</p>
                      </div>
                    </li>
                  </ol>
                </div>
              )}

              {/* Cards grid — roles + interview */}
              <div className="play-portal__grid">
                {/* Role(s) card */}
                <div className="play-portal__card">
                  <div className="play-portal__card-label">
                    {roles.length > 1 ? "Roles you applied for" : "Role you applied for"}
                  </div>
                  {roles.length > 0 ? (
                    <ul className="play-portal__card-list" style={{ listStyle: "none", padding: 0, margin: 0 }}>
                      {roles.map((role) => (
                        <li key={role} className="play-portal__card-chip">
                          {role}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <div className="play-portal__card-value">General application</div>
                  )}
                </div>

                {/* Interview card — shown once an interview exists (invited or
                    booked). Booked → time + join + add-to-calendar; invited but
                    not yet booked → a prompt to pick a time. */}
                {interview && (
                  <div className="play-portal__card">
                    <div className="play-portal__card-label">Your interview</div>
                    {interviewWhen ? (
                      <>
                        <div className="play-portal__card-value">
                          {interviewWhen}{" "}
                          <span style={{ fontSize: "13px", fontWeight: 400, color: "var(--muted)" }}>
                            (UK time)
                          </span>
                        </div>
                        {interview.duration_minutes && (
                          <p className="play-portal__status-body" style={{ fontSize: "13px" }}>
                            About {interview.duration_minutes} minutes. No need to prepare anything in particular.
                          </p>
                        )}
                        <div className="play-portal__actions">
                          {interview.meeting_url && (
                            <a
                              href={interview.meeting_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="play-portal__btn play-portal__btn--primary"
                            >
                              Join the call →
                            </a>
                          )}
                          <a
                            href={interviewGoogleUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="play-portal__btn"
                          >
                            Add to Google Calendar
                          </a>
                          <a href={interviewIcsUrl} className="play-portal__btn">
                            Apple / Outlook (.ics)
                          </a>
                        </div>
                      </>
                    ) : (
                      <>
                        <p className="play-portal__status-body" style={{ fontSize: "13px" }}>
                          You&apos;ve been invited to interview. Pick a time that suits you.
                        </p>
                        <div className="play-portal__actions">
                          <a
                            href={interviewBookUrl}
                            className="play-portal__btn play-portal__btn--primary"
                          >
                            Choose your time →
                          </a>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>

              {/* Feedback link — gated on post-interview statuses. Before an
                  interview has happened the feedback page is a guaranteed
                  empty state, so showing the link earlier only manufactures
                  a dead end on the page meant to reassure. */}
              {FEEDBACK_VISIBLE_STATUSES.includes(submittedApp.status) && (
                <div className="play-portal__actions">
                  <Link
                    href="/portal/feedback"
                    className="play-portal__btn"
                  >
                    View your interview feedback →
                  </Link>
                </div>
              )}
            </>
          )}

          {/* Footer */}
          <div className="play-portal__foot">
            {/* Group 8 fix (audit N4): /portal/data (GDPR data rights) was
                undiscoverable from /portal. Surfaced here in the footer
                using the same inline-link pattern already used by
                /portal/data's footer link to /privacy. */}
            <Link href="/portal/data" className="play-portal__link">
              Your data rights →
            </Link>
            <span>
              We&apos;ll email you whenever something changes. There&apos;s nothing you need
              to check here. Questions? Write to us at{" "}
              <a href="mailto:hello@accqui.com" className="play-portal__link">
                hello@accqui.com
              </a>
              .
            </span>
          </div>

        </div>
      </main>
    </div>
  );
}
