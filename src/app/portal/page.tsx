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

export const metadata: Metadata = {
  title: "Your application",
  description:
    "Sign in to view your application status, the role you applied for, and any interview details.",
};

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

function toneColour(tone: StatusTone): string {
  switch (tone) {
    case "good":
      return "var(--brand-forest)";
    case "rest":
      return "var(--brand-gray)";
    case "received":
    case "progress":
    default:
      return "var(--brand-rust)";
  }
}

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
      <main className="flex-1 px-6 py-24 md:py-32 max-w-2xl mx-auto w-full">
        <div className="inline-block text-[11px] font-bold uppercase tracking-[0.22em] px-4 py-2 mb-8"
          style={{ background: "var(--brand-rust)", color: "var(--brand-cream)" }}
        >
          The portal
        </div>
        <h1
          className="text-5xl md:text-7xl leading-[0.95] tracking-tight mb-8"
          style={{ fontFamily: "var(--font-dm-serif)", color: "var(--brand-ink)" }}
        >
          Your application,
          <br />
          <span className="italic" style={{ color: "var(--brand-rust)" }}>
            on the record.
          </span>
        </h1>
        <p className="text-lg leading-relaxed mb-10" style={{ color: "var(--brand-ink)" }}>
          Enter the email you applied with. We&apos;ll send you a magic link — no
          password. Open it and you&apos;ll see exactly where your application stands.
        </p>

        <SignInForm />

        <p className="mt-12 text-sm" style={{ color: "var(--brand-gray)" }}>
          Haven&apos;t applied yet?{" "}
          <Link
            href="/join/apply"
            className="underline underline-offset-4 font-semibold"
            style={{ color: "var(--brand-ink)" }}
          >
            Start an application →
          </Link>
        </p>
      </main>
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

  // Pull the most recent interview, if one's been arranged.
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
  const accent = status ? toneColour(status.tone) : "var(--brand-rust)";
  const submittedOn = formatDate(application?.submitted_at ?? null);
  const interviewWhen = formatDateTime(interview?.scheduled_at ?? null);

  return (
    <main className="flex-1 px-6 py-20 md:py-28 max-w-3xl mx-auto w-full">
      <div className="flex items-start justify-between gap-4 mb-12 flex-wrap">
        <div>
          <div
            className="text-[11px] font-bold uppercase tracking-[0.22em] mb-3"
            style={{ color: "var(--brand-gray)" }}
          >
            Signed in as {user.email}
          </div>
          <h1
            className="text-4xl md:text-6xl leading-[0.95] tracking-tight"
            style={{ fontFamily: "var(--font-dm-serif)", color: "var(--brand-ink)" }}
          >
            {application?.full_name
              ? `Hello, ${application.full_name.split(" ")[0]}.`
              : "Your application."}
          </h1>
        </div>
        <div className="flex items-center gap-3">
          <NotificationBell />
          {/* Sign-out posts to a route handler that clears the session cookies. */}
          <form action="/auth/signout" method="post">
            <button
              type="submit"
              className="px-5 py-3 text-[11px] font-bold uppercase tracking-[0.16em] border-2 transition-colors hover:bg-[var(--brand-ink)] hover:text-[var(--brand-cream)]"
              style={{ borderColor: "var(--brand-ink)", color: "var(--brand-ink)" }}
            >
              Sign out
            </button>
          </form>
        </div>
      </div>

      {!application ? (
        // ── Empty state ────────────────────────────────────────────────
        <div className="border-2 p-8 md:p-10" style={{ borderColor: "var(--brand-ink)", background: "var(--brand-cream)" }}>
          <h2
            className="text-2xl md:text-3xl mb-4"
            style={{ fontFamily: "var(--font-dm-serif)", color: "var(--brand-ink)" }}
          >
            We can&apos;t find an application for this email yet.
          </h2>
          <p className="text-base leading-relaxed mb-8" style={{ color: "var(--brand-gray)" }}>
            If you applied with a different address, sign out and try that one.
            Otherwise, we&apos;d love to hear from you — it only takes a few minutes.
          </p>
          <Link
            href="/join/apply"
            className="inline-flex items-center px-7 py-4 text-xs font-bold uppercase tracking-[0.16em] transition-colors hover:bg-[var(--brand-rust)]"
            style={{ background: "var(--brand-ink)", color: "var(--brand-cream)" }}
          >
            Start an application →
          </Link>
        </div>
      ) : (
        <div className="flex flex-col gap-px" style={{ background: "var(--brand-ink)", border: "2px solid var(--brand-ink)" }}>
          {/* Status */}
          <section className="p-8 md:p-10" style={{ background: "var(--brand-cream)" }}>
            <div
              className="text-[11px] font-bold uppercase tracking-[0.22em] mb-5 flex items-center gap-3"
              style={{ color: accent }}
            >
              <span aria-hidden className="inline-block w-12 h-[2px]" style={{ background: accent }} />
              Where things stand
            </div>
            <div
              className="text-3xl md:text-5xl mb-4 leading-[1.02]"
              style={{ fontFamily: "var(--font-dm-serif)", color: "var(--brand-ink)" }}
            >
              {status?.label}
            </div>
            <p className="text-lg leading-relaxed" style={{ color: "var(--brand-gray)" }}>
              {status?.description}
            </p>
            {application.draft && (
              <p className="mt-5 text-sm" style={{ color: "var(--brand-rust)" }}>
                This application is still a draft.{" "}
                <Link href="/join/apply" className="underline underline-offset-4 font-semibold">
                  Pick up where you left off →
                </Link>
              </p>
            )}
          </section>

          {/* Details: role(s) + submitted date */}
          <section className="p-8 md:p-10 grid sm:grid-cols-2 gap-8" style={{ background: "var(--brand-paper)" }}>
            <div>
              <div className="text-[11px] font-bold uppercase tracking-[0.22em] mb-3" style={{ color: "var(--brand-gray)" }}>
                {roles.length > 1 ? "Roles you applied for" : "Role you applied for"}
              </div>
              {roles.length > 0 ? (
                <ul className="flex flex-col gap-1">
                  {roles.map((role) => (
                    <li
                      key={role}
                      className="text-xl"
                      style={{ fontFamily: "var(--font-dm-serif)", color: "var(--brand-ink)" }}
                    >
                      {role}
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="text-xl" style={{ fontFamily: "var(--font-dm-serif)", color: "var(--brand-ink)" }}>
                  General application
                </div>
              )}
            </div>
            <div>
              <div className="text-[11px] font-bold uppercase tracking-[0.22em] mb-3" style={{ color: "var(--brand-gray)" }}>
                {submittedOn ? "Submitted" : "Started"}
              </div>
              <div className="text-xl" style={{ fontFamily: "var(--font-dm-serif)", color: "var(--brand-ink)" }}>
                {submittedOn ?? formatDate(application.created_at) ?? "—"}
              </div>
            </div>
          </section>

          {/* Interview, if arranged */}
          {interview && (interviewWhen || interview.meeting_url) && (
            <section className="p-8 md:p-10" style={{ background: "var(--brand-ink)", color: "var(--brand-cream)" }}>
              <div
                className="text-[11px] font-bold uppercase tracking-[0.22em] mb-5 flex items-center gap-3"
                style={{ color: "var(--brand-ochre)" }}
              >
                <span aria-hidden className="inline-block w-12 h-[2px]" style={{ background: "var(--brand-ochre)" }} />
                Your interview
              </div>
              {interviewWhen && (
                <div
                  className="text-2xl md:text-3xl mb-2"
                  style={{ fontFamily: "var(--font-dm-serif)" }}
                >
                  {interviewWhen}
                </div>
              )}
              {interview.duration_minutes && (
                <p className="text-sm mb-5" style={{ color: "rgba(251, 248, 239, 0.7)" }}>
                  About {interview.duration_minutes} minutes. No need to prepare anything in particular.
                </p>
              )}
              {interview.meeting_url && (
                <a
                  href={interview.meeting_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center px-7 py-4 text-xs font-bold uppercase tracking-[0.16em] transition-colors"
                  style={{ background: "var(--brand-cream)", color: "var(--brand-ink)" }}
                >
                  Join the call →
                </a>
              )}
            </section>
          )}
        </div>
      )}

      {/* Feedback link — only shown when the applicant has a row, so there's
          context for why this link might be relevant. Shown regardless of
          whether feedback exists yet; the feedback page handles the empty state. */}
      {application && (
        <div className="mt-8">
          <Link
            href="/portal/feedback"
            className="flex items-center justify-between gap-4 px-8 py-6 border-2 transition-colors group hover:bg-[var(--brand-ink)]"
            style={{ borderColor: "var(--brand-ink)", background: "var(--brand-paper)" }}
          >
            <div>
              <div
                className="text-[11px] font-bold uppercase tracking-[0.22em] mb-1 group-hover:text-[var(--brand-ochre)]"
                style={{ color: "var(--brand-rust)" }}
              >
                Interview feedback
              </div>
              <div
                className="text-lg group-hover:text-[var(--brand-cream)]"
                style={{ fontFamily: "var(--font-dm-serif)", color: "var(--brand-ink)" }}
              >
                View your interview feedback
              </div>
            </div>
            <span
              aria-hidden
              className="text-xl font-light group-hover:text-[var(--brand-cream)]"
              style={{ color: "var(--brand-ink)" }}
            >
              →
            </span>
          </Link>
        </div>
      )}

      <p className="mt-12 text-sm leading-relaxed" style={{ color: "var(--brand-gray)" }}>
        We&apos;ll email you whenever something changes — there&apos;s nothing you need
        to check here. Questions? Write to us at{" "}
        <a href="mailto:hello@accqui.com" className="underline underline-offset-4 font-semibold" style={{ color: "var(--brand-ink)" }}>
          hello@accqui.com
        </a>
        .
      </p>
    </main>
  );
}
