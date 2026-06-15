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
import { buildMetadata } from "@/lib/seo";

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
    description: "We're reading it. Thank you for taking the time — we read every one properly.",
    tone: "received",
  },
  ai_reviewed: {
    label: "Under review",
    headline: "Things are moving.",
    description:
      "Your application has had a first organising pass — our tools help us sort and summarise — and it's in the queue for a person to read properly.",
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
    description: "We'd like to take this further — expect to hear from us soon.",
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
    description: "The time and joining link are below — see you there.",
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
    headline: "Over to you — no rush.",
    description: "We've sent you something to work on. Take your time — there's no trick to it.",
    tone: "progress",
  },
  offer: {
    label: "Offer",
    headline: "It's good news.",
    description: "We'd love to have you involved. Check your inbox — the details are on their way.",
    tone: "good",
  },
  accepted: {
    label: "You're in",
    headline: "It's official.",
    description: "Welcome aboard. We're genuinely glad you're here — more very soon.",
    tone: "good",
  },
  waitlisted: {
    label: "On the waitlist",
    headline: "Not quite yet.",
    description: "Not a no — the timing wasn't quite right. We'll be in touch if a spot opens.",
    tone: "rest",
  },
  rejected: {
    label: "Not this time",
    headline: "Not the news we like giving.",
    description: "We won't be taking this one forward. It was a genuine pleasure to read — thank you.",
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
  }).format(date);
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
      "id, full_name, email, role_interests, status, submitted_at, created_at, draft",
    )
    .or(orFilters)
    .order("submitted_at", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false });

  const application = applicants?.[0] ?? null;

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
        "scheduled_at" | "meeting_url" | "duration_minutes"
      >
    | null = null;

  if (application) {
    const { data: interviews } = await supabase
      .from("interviews")
      .select("scheduled_at, meeting_url, duration_minutes")
      .eq("applicant_id", application.id)
      .order("scheduled_at", { ascending: false, nullsFirst: false })
      .limit(1);
    interview = interviews?.[0] ?? null;
  }

  const status = application ? STATUS_LABELS[application.status] : null;
  const submittedOn = formatDate(application?.submitted_at ?? null);
  const interviewWhen = formatDateTime(interview?.scheduled_at ?? null);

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
                Welcome back. Your applicant view is below — ops work lives in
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

          {!application ? (
            // ── Empty state ────────────────────────────────────────────────
            <div className="play-portal__empty">
              <h2 className="play-portal__empty-title">
                {isAdmin
                  ? "No application linked to this email."
                  : "We can’t find an application for this email yet."}
              </h2>
              <p className="play-portal__status-body" style={{ marginBottom: "24px" }}>
                {isAdmin
                  ? "This is your admin user — you don’t have an applicant record. Use the admin panel above for ops work."
                  : "If you applied with a different address, sign out and try that one. Otherwise, we’d love to hear from you — it only takes a few minutes."}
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
          ) : application.draft ? (
            // ── Draft — not sent yet ───────────────────────────────────────
            // FUNNEL-CRITICAL: drafts have no real status (the row defaults
            // to "new"), so consulting STATUS_LABELS here used to show
            // "Received — we're reading it" for an application that was
            // never submitted. Drafts now branch FIRST and get one honest
            // card whose primary CTA is resuming the application. The
            // submitted-status pill/copy, "What happens next" timeline and
            // feedback link are all suppressed until they actually apply.
            <div className="play-portal__status">
              <div className="play-portal__status-row">
                <span className="play-portal__status-pill play-portal__status-pill--draft">
                  Draft · not sent yet
                </span>
              </div>
              <h2 className="play-portal__status-headline">
                You haven&apos;t sent it yet.
              </h2>
              <p className="play-portal__status-body">
                Everything you&apos;ve typed is saved. Pick up where you left
                off — your answers will be prefilled.
              </p>
              <div className="play-portal__actions">
                <Link href="/join/apply" className="play-btn play-btn-primary">
                  Resume application →
                </Link>
              </div>
              <div className="play-portal__status-meta">
                <span>
                  Started{" "}
                  <strong>{formatDate(application.created_at) ?? "—"}</strong>
                </span>
              </div>
            </div>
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
                    <strong>{submittedOn ?? formatDate(application.created_at) ?? "—"}</strong>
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
                          Safely received — and we&apos;ve confirmed it in your inbox too.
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
                          We use AI tools to help us organise and summarise —
                          but a person reads your application properly, and
                          people make every decision. It takes a little time
                          to do yours justice.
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

                {/* Interview card — shown only when arranged */}
                {interview && (interviewWhen || interview.meeting_url) && (
                  <div className="play-portal__card">
                    <div className="play-portal__card-label">Your interview</div>
                    {interviewWhen && (
                      <div className="play-portal__card-value">{interviewWhen}</div>
                    )}
                    {interview.duration_minutes && (
                      <p className="play-portal__status-body" style={{ fontSize: "13px" }}>
                        About {interview.duration_minutes} minutes. No need to prepare anything in particular.
                      </p>
                    )}
                    {interview.meeting_url && (
                      <div className="play-portal__actions">
                        <a
                          href={interview.meeting_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="play-portal__btn play-portal__btn--primary"
                        >
                          Join the call →
                        </a>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Feedback link — gated on post-interview statuses. Before an
                  interview has happened the feedback page is a guaranteed
                  empty state, so showing the link earlier only manufactures
                  a dead end on the page meant to reassure. */}
              {FEEDBACK_VISIBLE_STATUSES.includes(application.status) && (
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
              We&apos;ll email you whenever something changes — there&apos;s nothing you need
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
