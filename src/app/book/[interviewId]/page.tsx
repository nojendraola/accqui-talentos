// Candidate booking page — Server Component (Mission brand).
//
// Reached from the link we email a shortlisted candidate: /book/<interviewId>.
// The visitor is NOT authenticated — the interview-id UUID in the link is the
// capability, so we load the interview + applicant with the service-role
// client (supabaseAdmin) rather than the session client. We expose only the
// minimum: the candidate's first name, the role(s) they applied for, and any
// already-booked time / meeting link. No status, scores, or notes.
//
// The root layout sets data-brand="mission" on <html>, so the Mission tokens
// (paper, ink, rust, ochre, DM Serif headings, hard edges) apply here by
// default. We still scope the page surface explicitly for clarity.
import type { Metadata } from "next";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { getBookingUrl } from "@/lib/cal/client";
import { ROLE_LABELS } from "@/lib/constants/roles";
import { InterviewConsentForm } from "@/components/book/InterviewConsentForm";

export const metadata: Metadata = {
  title: "Book your conversation",
  robots: { index: false, follow: false },
};

const dateTimeFmt = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

// Cheap UUID v4-ish guard so a malformed id becomes a friendly not-found
// rather than a database error.
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function roleList(roleInterests: string[] | null): string[] {
  return (roleInterests ?? []).filter(Boolean).map((id) => ROLE_LABELS[id] ?? id);
}

export default async function BookInterviewPage({
  params,
}: {
  params: Promise<{ interviewId: string }>;
}) {
  const { interviewId } = await params;

  // Look up the interview + its applicant (service role; the id is the
  // capability). Two small queries — the schema has no PostgREST embed.
  let interview:
    | {
        scheduled_at: string | null;
        meeting_url: string | null;
        applicant_id: string;
        interview_recording_consent: boolean;
        interview_transcript_consent: boolean;
        feedback_processing_consent: boolean;
      }
    | null = null;
  let applicant: { full_name: string; role_interests: string[] } | null = null;

  if (UUID_RE.test(interviewId)) {
    const db = supabaseAdmin();
    const { data: iv } = await db
      .from("interviews")
      .select(
        "scheduled_at, meeting_url, applicant_id, interview_recording_consent, interview_transcript_consent, feedback_processing_consent",
      )
      .eq("id", interviewId)
      .maybeSingle();
    if (iv) {
      interview = iv;
      const { data: app } = await db
        .from("applicants")
        .select("full_name, role_interests")
        .eq("id", iv.applicant_id)
        .maybeSingle();
      if (app) applicant = app;
    }
  }

  // Friendly, on-brand not-found for unknown / malformed links.
  if (!interview) {
    return (
      <Surface>
        <Eyebrow>Accqui · TalentOS</Eyebrow>
        <h1
          className="mt-4 text-4xl leading-[1.05] md:text-5xl"
          style={{ fontFamily: "var(--font-dm-serif)" }}
        >
          We couldn&apos;t find that{" "}
          <span className="italic" style={{ color: "var(--brand-rust)" }}>
            invitation
          </span>
          .
        </h1>
        <p className="mt-6 max-w-prose text-lg leading-relaxed text-[var(--brand-gray)]">
          This link may have expired, or it might be slightly mistyped. The
          easiest fix is to open the link straight from the email we sent you. If
          it still won&apos;t work, just reply to that email and we&apos;ll sort
          it out together.
        </p>
        <Signature />
      </Surface>
    );
  }

  const firstName =
    (applicant?.full_name ?? "").trim().split(/\s+/)[0] || "there";
  const roles = roleList(applicant?.role_interests ?? null);
  const bookingUrl = getBookingUrl();
  const alreadyBooked = Boolean(interview.scheduled_at);

  return (
    <Surface>
      <Eyebrow>Accqui · TalentOS</Eyebrow>
      <h1
        className="mt-4 text-4xl leading-[1.05] md:text-5xl"
        style={{ fontFamily: "var(--font-dm-serif)" }}
      >
        Let&apos;s{" "}
        <span className="italic" style={{ color: "var(--brand-rust)" }}>
          talk
        </span>
        , {firstName}.
      </h1>

      <p className="mt-6 max-w-prose text-lg leading-relaxed text-[var(--brand-gray)]">
        We&apos;ve read your application properly — and we&apos;d love a proper
        conversation
        {roles.length > 0 ? (
          <>
            {" "}
            about the{" "}
            <span className="font-medium text-[var(--brand-ink)]">
              {roles.join(" / ")}
            </span>{" "}
            work
          </>
        ) : null}
        . It&apos;s an honest chat, not an interrogation: we want to understand
        how you think and what you&apos;d want to build with us. Come as you are.
      </p>

      {/* Already-booked summary, if an admin has recorded the details. */}
      {alreadyBooked && (
        <div className="mt-10 border-2 border-[var(--brand-ink)] bg-[var(--brand-cream)] p-6">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-[var(--brand-rust)]">
            You&apos;re booked in
          </p>
          <p className="mt-2 text-xl text-[var(--brand-ink)]">
            {dateTimeFmt.format(new Date(interview.scheduled_at as string))}
          </p>
          {interview.meeting_url ? (
            <p className="mt-3">
              <a
                href={interview.meeting_url}
                target="_blank"
                rel="noreferrer noopener"
                className="inline-block border-2 border-[var(--brand-ink)] bg-[var(--brand-ink)] px-5 py-2.5 text-sm font-semibold text-[var(--brand-paper)] transition-opacity hover:opacity-90"
              >
                Join the call →
              </a>
            </p>
          ) : (
            <p className="mt-3 text-sm text-[var(--brand-gray)]">
              We&apos;ll send the joining link nearer the time.
            </p>
          )}
        </div>
      )}

      {/* Booking call-to-action / fallback. We always offer it — handy if the
          candidate needs to rebook even after a time is set. */}
      <div className="mt-10">
        {bookingUrl ? (
          <>
            <a
              href={bookingUrl}
              target="_blank"
              rel="noreferrer noopener"
              className="inline-block border-2 border-[var(--brand-ink)] bg-[var(--brand-rust)] px-7 py-3.5 text-base font-semibold text-[var(--brand-paper)] transition-opacity hover:opacity-90"
            >
              {alreadyBooked ? "Pick a different time →" : "Choose a time →"}
            </a>
            <p className="mt-3 text-sm text-[var(--brand-gray)]">
              Opens our booking page in a new tab. Pick whatever genuinely suits
              you.
            </p>
          </>
        ) : (
          // No Cal link configured yet — graceful fallback.
          <div className="border-2 border-dashed border-[var(--brand-ink)]/40 bg-[var(--brand-cream)] p-6">
            <p className="text-base leading-relaxed text-[var(--brand-ink)]">
              We&apos;re lining up a few times to offer you and will email them
              across shortly. Nothing more to do for now — keep an eye on your
              inbox.
            </p>
          </div>
        )}
      </div>

      <p className="mt-10 max-w-prose text-sm leading-relaxed text-[var(--brand-gray)]">
        If none of the times work, just reply to our email and we&apos;ll find
        something that does.
      </p>

      {/* Consent panel — mounted after the booking CTA so it doesn't distract
          from the primary action, but is clearly visible on the same page. */}
      <InterviewConsentForm
        interviewId={interviewId}
        initialRecording={interview.interview_recording_consent}
        initialTranscript={interview.interview_transcript_consent}
        initialFeedbackProcessing={interview.feedback_processing_consent}
      />

      <Signature />
    </Surface>
  );
}

// ── Mission-branded layout primitives (local; the page is a standalone public
// surface, so we keep its furniture self-contained rather than importing admin
// components). ──────────────────────────────────────────────────────────────

function Surface({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-screen bg-[var(--brand-paper)] px-6 py-16 text-[var(--brand-ink)] md:py-24">
      <div className="mx-auto max-w-2xl">{children}</div>
    </main>
  );
}

function Eyebrow({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-xs font-bold uppercase tracking-[0.2em] text-[var(--brand-rust)]">
      {children}
    </p>
  );
}

function Signature() {
  return (
    <p
      className="mt-12 text-lg italic"
      style={{ fontFamily: "var(--font-dm-serif)", color: "var(--brand-rust)" }}
    >
      — Ola, Accqui
    </p>
  );
}
