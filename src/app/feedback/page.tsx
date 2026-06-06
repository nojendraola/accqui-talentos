// Public feature-request board. Anyone can read the list and vote; anyone can
// suggest something new. Reads go through the cookie-backed server client
// (an anon select policy already allows this); writes go through the server
// actions in ./actions.ts (service role + validation).
//
// Server Component (the Next 15 default). Built with the global --brand-* vars
// + Tailwind, matching the sibling public route /portal — calmer than wrapping
// the whole landing reset, still firmly on the Mission brand: hard edges, ink
// borders, rust/ochre accents, DM Serif headings.
import type { Metadata } from "next";
import Link from "next/link";
import { supabaseServer } from "@/lib/supabase/server";
import { SubmitForm } from "@/components/feedback/SubmitForm";
import { VoteButton } from "@/components/feedback/VoteButton";

export const metadata: Metadata = {
  title: "What should we build? — Accqui",
  description:
    "Tell us what would make renting easier. Suggest a feature, vote on the ideas that matter to you, and watch what we ship. A public board for the tools tenants actually want.",
};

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

const STATUS_META: Record<
  KnownStatus,
  { label: string; fg: string; bg: string }
> = {
  shipped: { label: "Shipped", fg: "var(--brand-cream)", bg: "var(--brand-forest)" },
  planned: { label: "Planned", fg: "var(--brand-cream)", bg: "var(--brand-ink)" },
  considering: { label: "Considering", fg: "var(--brand-ink)", bg: "var(--brand-ochre)" },
  new: { label: "New idea", fg: "var(--brand-cream)", bg: "var(--brand-rust)" },
  declined: { label: "Not for now", fg: "var(--brand-cream)", bg: "var(--brand-gray)" },
};

function statusMeta(status: string) {
  return STATUS_META[(status as KnownStatus)] ?? STATUS_META.new;
}

function StatusBadge({ status }: { status: string }) {
  const meta = statusMeta(status);
  return (
    <span
      className="inline-block text-[10px] font-bold uppercase tracking-[0.18em] px-2.5 py-1"
      style={{ background: meta.bg, color: meta.fg }}
    >
      {meta.label}
    </span>
  );
}

function RequestCard({ request }: { request: FeatureRequest }) {
  return (
    <li
      className="flex gap-4 p-5 md:p-6 border-2"
      style={{ borderColor: "var(--brand-ink)", background: "var(--brand-cream)" }}
    >
      <div className="shrink-0">
        <VoteButton id={request.id} votes={request.votes} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-3 mb-1.5">
          <h3
            className="text-xl md:text-2xl leading-tight"
            style={{ fontFamily: "var(--font-dm-serif)", color: "var(--brand-ink)" }}
          >
            {request.title}
          </h3>
          <div className="shrink-0 pt-1">
            <StatusBadge status={request.status} />
          </div>
        </div>
        {request.description && (
          <p className="text-base leading-relaxed" style={{ color: "var(--brand-gray)" }}>
            {request.description}
          </p>
        )}
      </div>
    </li>
  );
}

function Section({
  eyebrow,
  requests,
}: {
  eyebrow: string;
  requests: FeatureRequest[];
}) {
  if (requests.length === 0) return null;
  return (
    <section className="space-y-4">
      <div
        className="text-[11px] font-bold uppercase tracking-[0.22em] flex items-center gap-3"
        style={{ color: "var(--brand-rust)" }}
      >
        <span aria-hidden className="inline-block w-12 h-[2px]" style={{ background: "var(--brand-rust)" }} />
        {eyebrow}
      </div>
      <ul className="flex flex-col gap-4">
        {requests.map((r) => (
          <RequestCard key={r.id} request={r} />
        ))}
      </ul>
    </section>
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
    <main
      className="min-h-screen"
      style={{ background: "var(--brand-paper)", color: "var(--brand-ink)" }}
    >
      <div className="max-w-3xl mx-auto w-full px-6 py-16 md:py-24">
        {/* Back link to home */}
        <Link
          href="/"
          className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.16em] mb-10 transition-colors hover:text-[var(--brand-rust)]"
          style={{ color: "var(--brand-gray)" }}
        >
          <span aria-hidden>←</span> Back to Accqui
        </Link>

        {/* Heading */}
        <div
          className="inline-block text-[11px] font-bold uppercase tracking-[0.22em] px-4 py-2 mb-7"
          style={{ background: "var(--brand-rust)", color: "var(--brand-cream)" }}
        >
          The board
        </div>
        <h1
          className="text-5xl md:text-7xl leading-[0.95] tracking-tight mb-6"
          style={{ fontFamily: "var(--font-dm-serif)", color: "var(--brand-ink)" }}
        >
          What should we{" "}
          <span className="italic" style={{ color: "var(--brand-rust)" }}>
            build?
          </span>
        </h1>
        <p className="text-lg leading-relaxed mb-12 max-w-2xl" style={{ color: "var(--brand-ink)" }}>
          You know what renting actually needs — you live it. Tell us the tool
          you wish existed, vote up the ideas that ring true, and watch what we
          ship. No accounts, no faff. Just say the thing.
        </p>

        {/* Submit form */}
        <div className="mb-16">
          <SubmitForm />
        </div>

        {/* The list, grouped by status */}
        {requests.length === 0 ? (
          <div
            className="border-2 p-8 md:p-10"
            style={{ borderColor: "var(--brand-ink)", background: "var(--brand-cream)" }}
          >
            <h2
              className="text-2xl md:text-3xl mb-3"
              style={{ fontFamily: "var(--font-dm-serif)", color: "var(--brand-ink)" }}
            >
              Nothing on the board yet.
            </h2>
            <p className="text-base leading-relaxed" style={{ color: "var(--brand-gray)" }}>
              Be the first to put an idea up there — whatever&apos;s been bugging
              you about renting. We&apos;re listening.
            </p>
          </div>
        ) : (
          <div className="space-y-12">
            <Section eyebrow="On the table" requests={open} />
            <Section eyebrow="Planned" requests={planned} />
            <Section eyebrow="Shipped" requests={shipped} />
            <Section eyebrow="Not for now" requests={declined} />
          </div>
        )}

        {/* Footer note */}
        <p className="mt-16 text-sm leading-relaxed" style={{ color: "var(--brand-gray)" }}>
          This board is read by the people building Accqui. We can&apos;t promise
          to build everything — but we promise to read everything. Questions?
          Write to us at{" "}
          <a
            href="mailto:hello@accqui.com"
            className="underline underline-offset-4 font-semibold"
            style={{ color: "var(--brand-ink)" }}
          >
            hello@accqui.com
          </a>
          .
        </p>
      </div>
    </main>
  );
}
