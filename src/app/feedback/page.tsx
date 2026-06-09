// Public feature-request board. Anyone can read the list and vote; anyone can
// suggest something new. Reads go through the cookie-backed server client
// (an anon select policy already allows this); writes go through the server
// actions in ./actions.ts (service role + validation).
//
// Server Component (the Next 15 default). Ported to the Play design system
// (dsgn-play scope, community.css + play-base.css + forms.css).
import type { Metadata } from "next";
import Link from "next/link";
import { supabaseServer } from "@/lib/supabase/server";
import { SubmitForm } from "@/components/feedback/SubmitForm";
import { VoteButton } from "@/components/feedback/VoteButton";
import { PublicNav } from "@/components/marketing/PublicNav";
import { buildMetadata } from "@/lib/seo";

// Phase 6 audit fix: title was "What should we build? — Accqui" which
// combined with the root template gave "What should we build? — Accqui
// · Accqui TalentOS" (brand appeared twice). The template handles the
// brand suffix.
export const metadata: Metadata = buildMetadata({
  title: "What should we build?",
  description:
    "Tell us what would make renting easier. Suggest a feature, vote on the ideas that matter to you, and watch what we ship. A public board for the tools tenants actually want.",
  path: "/feedback",
});

// Reads can vary with the session and we want votes to feel live, so opt out
// of static caching for this route.
export const dynamic = "force-dynamic";

type FeatureRequest = {
  id: string;
  title: string;
  description: string | null;
  votes: number;
  status: string;
  created_at: string;
};

// `status` is free text in the schema. These are the values we drive the UI
// from; anything unrecognised falls back to the "new" treatment so the board
// never breaks on an unexpected value.
type KnownStatus = "new" | "considering" | "planned" | "shipped" | "declined";

// Map schema status values to Play status modifier classes + display labels
const STATUS_PLAY: Record<KnownStatus, { cls: string; label: string }> = {
  shipped:    { cls: "play-status--shipped",  label: "Shipped" },
  planned:    { cls: "play-status--planned",  label: "Planned" },
  considering:{ cls: "play-status--triaged",  label: "Considering" },
  new:        { cls: "play-status--open",     label: "New idea" },
  declined:   { cls: "play-status--declined", label: "Not for now" },
};

function statusPlay(status: string) {
  return STATUS_PLAY[(status as KnownStatus)] ?? { cls: "play-status--triaged", label: "New idea" };
}

function StatusBadge({ status }: { status: string }) {
  const { cls, label } = statusPlay(status);
  return (
    <span className={`play-status ${cls}`}>
      {label}
    </span>
  );
}

function RequestCard({ request }: { request: FeatureRequest }) {
  return (
    <li className="play-thread__item">
      <div className="play-thread__item-main">
        <div className="play-thread__item-meta">
          <StatusBadge status={request.status} />
        </div>
        <h3 className="play-thread__item-title">{request.title}</h3>
        {request.description && (
          <p className="play-thread__item-body">{request.description}</p>
        )}
      </div>
      <VoteButton id={request.id} votes={request.votes} />
    </li>
  );
}

export default async function FeedbackPage() {
  const supabase = await supabaseServer();

  // Highest-voted first, then newest. The public anon select policy covers this.
  const { data, error } = await supabase
    .from("feature_requests")
    .select("id, title, description, votes, status, created_at")
    .order("votes", { ascending: false })
    .order("created_at", { ascending: false });

  if (error) {
    console.error("feedback page read error:", error);
  }

  const requests: FeatureRequest[] = data ?? [];

  // Group sensibly: celebrate what's shipped, show what's planned distinctly,
  // and gather everything still open (new + considering) under one heading so
  // the board reads as "done / coming / on the table". Declined sits quietly
  // at the bottom. Within each group the votes-desc order is preserved.
  const shipped = requests.filter((r) => r.status === "shipped");
  const planned = requests.filter((r) => r.status === "planned");
  const declined = requests.filter((r) => r.status === "declined");
  const open = requests.filter(
    (r) => !["shipped", "planned", "declined"].includes(r.status),
  );

  return (
    <div className="dsgn-play">
      <a href="#main" className="play-skip">Skip to content</a>
      <PublicNav />
      <main id="main" className="play-thread">
        <div className="play-thread__container">

          {/* Back link to home */}
          <Link href="/" className="play-thread__back">
            <span aria-hidden>←</span> Back to Accqui
          </Link>

          {/* Page header */}
          <header className="play-thread__header">
            <p className="play-eyebrow">The board</p>
            <h1
              className="play-thread__h1"
              style={{
                fontFamily: "var(--font-sans)",
                fontSize: "var(--fs-h1)",
                fontWeight: "var(--fw-medium)",
                letterSpacing: "var(--track-display)",
                lineHeight: "var(--lh-display)",
              }}
            >
              What should we build?
            </h1>
            <p
              className="play-thread__lede"
              style={{ fontSize: "var(--fs-body-lg)", color: "var(--muted)" }}
            >
              You know what renting actually needs — you live it. Tell us the tool
              you wish existed, vote up the ideas that ring true, and watch what we
              ship. No accounts, no faff. Just say the thing.
            </p>
          </header>

          {/* Status filters — per unified design v2 §6.12: the four
              non-interactive presentational chips were misleading (they
              looked clickable but did nothing). We keep the wrapper
              with role="presentation" so the existing test contract
              that asserts on .play-thread__filters with role="presentation"
              and no role="listitem" descendants still holds, but we
              render a single passive "Showing all" mono label inside it.
              When real filtering ships, swap this span for a row of
              <button>/<a> elements with proper semantics. */}
          <div className="play-thread__filters" role="presentation">
            <span
              style={{
                fontFamily: "var(--font-mono)",
                fontSize: "var(--fs-mono-xs)",
                fontWeight: "var(--fw-medium)",
                letterSpacing: "var(--track-mono)",
                textTransform: "uppercase",
                color: "var(--muted)",
              }}
            >
              Showing all
            </span>
          </div>

          {/* Submit form */}
          <SubmitForm />

          {/* The list, grouped by status */}
          {requests.length === 0 ? (
            <div className="play-thread__empty" role="status">
              <h2>Nothing on the board yet.</h2>
              <p>
                Be the first to put an idea up there — whatever&apos;s been bugging
                you about renting. We&apos;re listening.
              </p>
            </div>
          ) : (
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "var(--space-5)",
                marginTop: "var(--space-5)",
              }}
            >
              {open.length > 0 && (
                <section aria-label="On the table">
                  <h2
                    style={{
                      fontFamily: "var(--font-sans)",
                      fontSize: "var(--fs-h3)",
                      fontWeight: "var(--fw-semibold)",
                      letterSpacing: "var(--track-tight)",
                      lineHeight: "var(--lh-tight)",
                      color: "var(--ink)",
                      margin: "0 0 var(--space-3) 0",
                    }}
                  >
                    On the table
                  </h2>
                  <ul className="play-thread__list">
                    {open.map((r) => <RequestCard key={r.id} request={r} />)}
                  </ul>
                </section>
              )}
              {planned.length > 0 && (
                <section aria-label="Planned">
                  <h2
                    style={{
                      fontFamily: "var(--font-sans)",
                      fontSize: "var(--fs-h3)",
                      fontWeight: "var(--fw-semibold)",
                      letterSpacing: "var(--track-tight)",
                      lineHeight: "var(--lh-tight)",
                      color: "var(--ink)",
                      margin: "0 0 var(--space-3) 0",
                    }}
                  >
                    Planned
                  </h2>
                  <ul className="play-thread__list">
                    {planned.map((r) => <RequestCard key={r.id} request={r} />)}
                  </ul>
                </section>
              )}
              {shipped.length > 0 && (
                <section aria-label="Shipped">
                  <h2
                    style={{
                      fontFamily: "var(--font-sans)",
                      fontSize: "var(--fs-h3)",
                      fontWeight: "var(--fw-semibold)",
                      letterSpacing: "var(--track-tight)",
                      lineHeight: "var(--lh-tight)",
                      color: "var(--ink)",
                      margin: "0 0 var(--space-3) 0",
                    }}
                  >
                    Shipped
                  </h2>
                  <ul className="play-thread__list">
                    {shipped.map((r) => <RequestCard key={r.id} request={r} />)}
                  </ul>
                </section>
              )}
              {declined.length > 0 && (
                <section aria-label="Not for now">
                  <h2
                    style={{
                      fontFamily: "var(--font-sans)",
                      fontSize: "var(--fs-h3)",
                      fontWeight: "var(--fw-semibold)",
                      letterSpacing: "var(--track-tight)",
                      lineHeight: "var(--lh-tight)",
                      color: "var(--muted-2)",
                      margin: "0 0 var(--space-3) 0",
                    }}
                  >
                    Not for now
                  </h2>
                  <ul className="play-thread__list">
                    {declined.map((r) => <RequestCard key={r.id} request={r} />)}
                  </ul>
                </section>
              )}
            </div>
          )}

          {/* Footer note */}
          <p
            style={{
              marginTop: "var(--space-6)",
              fontSize: "var(--fs-body-sm)",
              lineHeight: "var(--lh-body)",
              color: "var(--muted)",
            }}
          >
            This board is read by the people building Accqui. We can&apos;t promise
            to build everything — but we promise to read everything. Questions?
            Write to us at{" "}
            <a
              href="mailto:hello@accqui.com"
              style={{
                color: "var(--blue-ink)",
                textDecoration: "underline",
                textUnderlineOffset: "4px",
                textDecorationThickness: "1.5px",
                fontWeight: "var(--fw-medium)",
              }}
            >
              hello@accqui.com
            </a>
            .
          </p>

        </div>
      </main>
    </div>
  );
}
