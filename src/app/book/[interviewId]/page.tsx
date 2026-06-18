// Candidate booking page — Server Component (Play design system).
//
// Reached from the link we email a shortlisted candidate: /book/<interviewId>.
// The visitor is NOT authenticated — the interview-id UUID in the link is the
// capability, so we load the interview + applicant with the service-role
// client (supabaseAdmin) rather than the session client. We expose only the
// minimum: the candidate's first name, the role(s) they applied for, and any
// already-booked time / meeting link. No status, scores, or notes.
import type { Metadata } from "next";
import Link from "next/link";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { getBookingUrl, getAppBaseUrl, getCandidateBookingPath } from "@/lib/cal/client";
import { googleCalendarUrl } from "@/lib/calendar";
import { ROLE_LABELS } from "@/lib/constants/roles";
import { InterviewConsentForm } from "@/components/book/InterviewConsentForm";
import { SlotPicker, type BookSlot } from "@/components/book/SlotPicker";
import { buildMetadata } from "@/lib/seo";
import { PlayMagneticLink } from "@/components/ui/play/PlayMagneticLink";

export const metadata: Metadata = buildMetadata({
  title: "Book your conversation",
  description:
    "Pick a time that suits you for your Accqui interview. An honest chat, not an interrogation.",
  path: "/book",
  noindex: true,
});

const dateTimeFmt = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Europe/London",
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
        duration_minutes: number | null;
        applicant_id: string;
        offered_slots: unknown;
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
        "scheduled_at, meeting_url, duration_minutes, applicant_id, offered_slots, interview_recording_consent, interview_transcript_consent, feedback_processing_consent",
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
      <div className="dsgn-play">
        <a href="#main" className="play-skip">Skip to content</a>
        <main id="main" className="play-join">
          <div className="play-join__hero">
            <div className="play-join__kicker">Accqui · interviews</div>
            <h1 className="play-join__h1">
              We couldn&apos;t find that{" "}
              <span className="play-join__h1-accent">invitation</span>.
            </h1>
            <p className="play-join__standfirst">
              This link may have expired, or it might be slightly mistyped. The
              easiest fix is to open the link straight from the email we sent you. If
              it still won&apos;t work, just reply to that email and we&apos;ll sort
              it out together.
            </p>
            {/* Phase 2 audit fix: not-found state had no exit. Adding a
                back-to-home link so users with a broken link aren't stranded. */}
            <div className="play-join__cta-row" style={{ justifyContent: "center", marginTop: "32px" }}>
              <Link href="/" className="play-btn play-btn-ghost">
                ← Back to Accqui
              </Link>
            </div>
            <Signature />
          </div>
        </main>
      </div>
    );
  }

  const firstName =
    (applicant?.full_name ?? "").trim().split(/\s+/)[0] || "there";
  const roles = roleList(applicant?.role_interests ?? null);
  const bookingUrl = getBookingUrl();
  const alreadyBooked = Boolean(interview.scheduled_at);
  const offeredSlots: BookSlot[] = Array.isArray(interview.offered_slots)
    ? (interview.offered_slots as BookSlot[]).filter(
        (s) => s && typeof s.start === "string",
      )
    : [];
  const showSlotPicker = !alreadyBooked && offeredSlots.length > 0;
  const icsUrl = `/book/${interviewId}/calendar`;
  const googleUrl =
    alreadyBooked && interview.scheduled_at
      ? googleCalendarUrl({
          title: "Accqui interview",
          startIso: interview.scheduled_at,
          durationMinutes: interview.duration_minutes ?? 30,
          description:
            "Your Accqui interview. An honest conversation, not an interrogation.",
          location:
            interview.meeting_url ??
            `${getAppBaseUrl()}${getCandidateBookingPath(interviewId)}`,
        })
      : "";

  return (
    <div className="dsgn-play">
      <a href="#main" className="play-skip">Skip to content</a>
      <main id="main" className="play-join">
        <div className="play-join__hero">
          {/* Kicker badge */}
          <div className="play-join__kicker">Accqui · interviews</div>

          {/* Hero heading */}
          <h1 className="play-join__h1">
            Let&apos;s{" "}
            <span className="play-join__h1-accent">talk</span>, {firstName}.
          </h1>

          {/* Standfirst */}
          <p className="play-join__standfirst">
            We&apos;ve read your application, and we&apos;d love a proper
            conversation
            {roles.length > 0 ? (
              <>
                {" "}
                about the{" "}
                <strong>{roles.join(" / ")}</strong>{" "}
                work
              </>
            ) : null}
            . It&apos;s an honest chat, not an interrogation: we want to understand
            how you think and what you&apos;d want to build with us. Come as you are.
          </p>

          {/* Already-booked summary, if an admin has recorded the details. */}
          {alreadyBooked && (
            <div className="play-card" style={{ marginTop: "clamp(28px, 4vw, 40px)" }}>
              <span className="play-badge play-badge--lime">
                <span className="play-badge__dot" />
                You&apos;re booked in
              </span>
              <p style={{ marginTop: "12px", fontSize: "18px", fontWeight: 600, color: "var(--ink)" }}>
                {dateTimeFmt.format(new Date(interview.scheduled_at as string))}{" "}
                <span style={{ fontSize: "13px", fontWeight: 400, color: "var(--muted)" }}>
                  (UK time)
                </span>
              </p>
              {interview.meeting_url ? (
                <p style={{ marginTop: "16px" }}>
                  <a
                    href={interview.meeting_url}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="play-btn play-btn-primary play-btn--sm"
                  >
                    Join the call →
                  </a>
                </p>
              ) : (
                <p style={{ marginTop: "12px", fontSize: "14px", color: "var(--muted)" }}>
                  We&apos;ll send the joining link nearer the time.
                </p>
              )}
              {/* Add to calendar — Google link + a universal .ics download. */}
              <div style={{ marginTop: "16px", display: "flex", flexWrap: "wrap", gap: "10px" }}>
                <a
                  href={googleUrl}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="play-btn play-btn-ghost play-btn--sm"
                >
                  Add to Google Calendar
                </a>
                <a href={icsUrl} className="play-btn play-btn-ghost play-btn--sm">
                  Apple / Outlook (.ics)
                </a>
              </div>
            </div>
          )}

          {/* Booking. When the admin has offered specific slots and nothing is
              booked yet, the candidate picks one inline (writes the time directly).
              Otherwise we fall back to the Cal.com link, or a "we'll email times"
              note when no link is configured. The Cal CTA also stays available as a
              rebook option once a time is set. */}
          {showSlotPicker ? (
            <SlotPicker interviewId={interviewId} slots={offeredSlots} />
          ) : (
            <>
              <div className="play-join__cta-row">
                {bookingUrl ? (
                  <PlayMagneticLink
                    href={bookingUrl}
                    target="_blank"
                    className="play-btn play-btn-primary"
                  >
                    {alreadyBooked ? "Pick a different time →" : "Pick a time that suits you →"}
                  </PlayMagneticLink>
                ) : (
                  // No Cal link configured yet — graceful fallback.
                  <div className="play-card play-card--muted">
                    <p style={{ fontSize: "16px", lineHeight: "1.6", color: "var(--ink)" }}>
                      We&apos;re lining up a few times to offer you and will email them
                      across shortly. Nothing more to do for now. Keep an eye on your
                      inbox.
                    </p>
                  </div>
                )}
              </div>

              {bookingUrl && (
                <p style={{ marginTop: "12px", fontSize: "14px", color: "var(--muted)" }}>
                  Opens our booking page in a new tab. Pick whatever suits you.
                </p>
              )}
            </>
          )}

          <p style={{ marginTop: "clamp(28px, 4vw, 40px)", fontSize: "15px", lineHeight: "1.6", color: "var(--muted)", maxWidth: "56ch" }}>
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
        </div>
      </main>
    </div>
  );
}

// ── Play-flavoured local primitives ─────────────────────────────────────────

function Signature() {
  return (
    <p
      style={{
        marginTop: "clamp(40px, 6vw, 64px)",
        fontSize: "18px",
        fontStyle: "italic",
        color: "var(--muted)",
        // Phase 3 audit fix: var(--font-dm-serif) is declared in layout.tsx
        // but never actually used by any Play CSS — the italic sign-off
        // should pick a system serif consistent with letters.css:302.
        fontFamily: "Georgia, 'Times New Roman', serif",
      }}
    >
      Ola, Accqui
    </p>
  );
}
