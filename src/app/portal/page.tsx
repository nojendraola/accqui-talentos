// Applicant portal. Signed-out applicants get a magic-link sign-in screen;
// signed-in applicants see the status of their application, the role(s) they
// applied for, and any interview that's been arranged.
//
// Server Component (the default in Next 15). We read the session via the
// cookie-backed server client and never expose anything but this applicant's
// own rows — RLS is the real boundary, the email/user_id match is belt-and-braces.
import type { Metadata } from "next";
import Link from "next/link";
import { supabaseServer } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/types";
import { SignInForm } from "@/components/portal/SignInForm";
import { NotificationBell } from "@/components/NotificationBell";
import { HashSessionHandler } from "@/components/portal/HashSessionHandler";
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
const STATUS_LABELS: Record<
  ApplicationStatus,
  { label: string; description: string; tone: StatusTone }
> = {
  new: {
    label: "Received",
    description: "We're reading it. Thank you for taking the time — we read every one properly.",
    tone: "received",
  },
  ai_reviewed: {
    label: "Under review",
    description: "We've had a first careful read and your application is in the queue for the team.",
    tone: "progress",
  },
  manual_review: {
    label: "Being read by the team",
    description: "A human is going through your answers now. This is the considered part.",
    tone: "progress",
  },
  shortlisted: {
    label: "Shortlisted",
    description: "You've stood out. We'd like to take this further — expect to hear from us soon.",
    tone: "good",
  },
  interview_invited: {
    label: "Interview invited",
    description: "We'd love to talk. Look out for a note from us with the details below.",
    tone: "good",
  },
  interview_booked: {
    label: "Interview booked",
    description: "It's in the diary. The time and joining link are below — see you there.",
    tone: "good",
  },
  interview_complete: {
    label: "Interview done",
    description: "Thank you for the conversation. We're reflecting and will be back in touch.",
    tone: "progress",
  },
  task_sent: {
    label: "Task sent",
    description: "We've sent you something to work on. Take your time — there's no trick to it.",
    tone: "progress",
  },
  offer: {
    label: "Offer",
    description: "We'd like you to join us. Check your inbox — the details are on their way.",
    tone: "good",
  },
  accepted: {
    label: "You're in",
    description: "Welcome aboard. We're genuinely glad you're here — more very soon.",
    tone: "good",
  },
  waitlisted: {
    label: "On the waitlist",
    description: "Not a no — the timing wasn't quite right. We'll be in touch if a spot opens.",
    tone: "rest",
  },
  rejected: {
    label: "Not this time",
    description: "We won't be taking this one forward. It was a genuine pleasure to read — thank you.",
    tone: "rest",
  },
  withdrawn: {
    label: "Withdrawn",
    description: "This application has been withdrawn. If that's a surprise, do get in touch.",
    tone: "rest",
  },
};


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
  if (!user) {
    return (
      <div className="dsgn-play">
        {/* If a Supabase token landed in the URL hash (implicit-flow fallback),
            this client component recovers the session into cookies + refreshes.
            Mounted in BOTH signed-out and signed-in branches so it catches any
            arrival regardless of which render path SSR chose. */}
        <HashSessionHandler />
        <a href="#main" className="play-skip">Skip to content</a>
        <main id="main" className="play-portal">
          <div className="play-portal__container">
            <div className="play-portal__topbar">
              <span className="play-portal__brand">
                accqui<span className="play-portal__brand-dot">.</span>
                <span className="play-portal__brand-sub">Your application</span>
              </span>
            </div>

            <div className="play-portal__signin">
              <span className="play-portal__signin-kicker">The portal</span>
              <h1 className="play-portal__signin-h1">
                Your application,
                <br />
                on the record.
              </h1>
              <p className="play-portal__signin-lede">
                Enter the email you applied with. We&apos;ll send you a magic link — no
                password. Open it and you&apos;ll see exactly where your application stands.
              </p>

              <div className="play-portal__signin-form">
                <SignInForm />
              </div>

              <p className="play-portal__signin-status">
                Haven&apos;t applied yet?{" "}
                <Link href="/join/apply">
                  Start an application →
                </Link>
              </p>
            </div>
          </div>
        </main>
      </div>
    );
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

          {/* Top bar */}
          <div className="play-portal__topbar">
            <span className="play-portal__brand">
              accqui<span className="play-portal__brand-dot">.</span>
              <span className="play-portal__brand-sub">Your application</span>
            </span>
            <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
              <NotificationBell />
              {/* Sign-out posts to a route handler that clears the session cookies. */}
              <form action="/auth/signout" method="post">
                <button
                  type="submit"
                  className="play-portal__btn"
                >
                  Sign out
                </button>
              </form>
            </div>
          </div>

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

          {!application ? (
            // ── Empty state ────────────────────────────────────────────────
            <div className="play-portal__empty">
              <h2 style={{ fontSize: "clamp(22px, 3vw, 28px)", fontWeight: 800, marginBottom: "12px", color: "var(--ink)" }}>
                We can&apos;t find an application for this email yet.
              </h2>
              <p className="play-portal__status-body" style={{ marginBottom: "24px" }}>
                If you applied with a different address, sign out and try that one.
                Otherwise, we&apos;d love to hear from you — it only takes a few minutes.
              </p>
              <div className="play-portal__actions">
                <Link
                  href="/join/apply"
                  className="play-portal__btn play-portal__btn--primary"
                >
                  Start an application →
                </Link>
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
                  {status?.label}
                </h2>
                <p className="play-portal__status-body">
                  {status?.description}
                </p>
                {application.draft && (
                  <p className="play-portal__status-body" style={{ color: "var(--coral)" }}>
                    This application is still a draft.{" "}
                    <Link href="/join/apply" style={{ textDecoration: "underline", textUnderlineOffset: "4px", fontWeight: 600 }}>
                      Pick up where you left off →
                    </Link>
                  </p>
                )}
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
              {!application.draft && !interview && (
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
                          Your application landed safely. We&apos;ve confirmed it in your inbox too.
                        </p>
                        <p className="play-timeline__when">Done</p>
                      </div>
                    </li>
                    <li className="play-timeline__item">
                      <span className="play-timeline__num" aria-hidden="true">2</span>
                      <div>
                        <h3 className="play-timeline__title">
                          We read it ourselves
                        </h3>
                        <p className="play-timeline__body">
                          Every application is read by us — properly, not a keyword scan. It takes a little time to do yours justice.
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

              {/* Feedback link — only shown when the applicant has a row, so there's
                  context for why this link might be relevant. Shown regardless of
                  whether feedback exists yet; the feedback page handles the empty state. */}
              <div className="play-portal__actions">
                <Link
                  href="/portal/feedback"
                  className="play-portal__btn"
                >
                  View your interview feedback →
                </Link>
              </div>
            </>
          )}

          {/* Footer */}
          <div className="play-portal__foot">
            <span>
              We&apos;ll email you whenever something changes — there&apos;s nothing you need
              to check here. Questions? Write to us at{" "}
              <a href="mailto:hello@accqui.com">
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
