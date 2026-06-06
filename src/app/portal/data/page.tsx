// GDPR self-service page for signed-in applicants.
//
// Server Component (Next 15 default). Session is read via the cookie-backed
// supabaseServer client. We only look at the applicant's own rows — matched
// by user_id OR email to cover rows created before sign-in (same pattern as
// the main portal page). The DataRights client component handles the interactive
// export and deletion actions.

import type { Metadata } from "next";
import Link from "next/link";
import { supabaseServer } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { DataRights } from "@/components/portal/DataRights";

export const metadata: Metadata = {
  title: "Your data rights",
  description:
    "Download all the data Accqui holds about you, request deletion, or get in touch about corrections.",
};

function formatDate(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(d);
}

export default async function DataRightsPage() {
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // ── Signed out ─────────────────────────────────────────────────────────────
  if (!user) {
    return (
      <main className="flex-1 px-6 py-24 md:py-32 max-w-2xl mx-auto w-full">
        <div
          className="inline-block text-[11px] font-bold uppercase tracking-[0.22em] px-4 py-2 mb-8"
          style={{ background: "var(--brand-rust)", color: "var(--brand-cream)" }}
        >
          Data rights
        </div>
        <h1
          className="text-5xl md:text-6xl leading-[0.95] tracking-tight mb-6"
          style={{ fontFamily: "var(--font-dm-serif)", color: "var(--brand-ink)" }}
        >
          Your data,{" "}
          <span className="italic" style={{ color: "var(--brand-rust)" }}>
            your call.
          </span>
        </h1>
        <p className="text-lg leading-relaxed mb-10" style={{ color: "var(--brand-gray)" }}>
          To manage your data — download it, request deletion, or correct
          something — you&apos;ll need to sign in first. We use this to make sure
          we&apos;re only showing you your own information.
        </p>
        <Link
          href="/portal"
          className="inline-flex items-center px-7 py-4 text-xs font-bold uppercase tracking-[0.16em] transition-colors hover:bg-[var(--brand-rust)]"
          style={{ background: "var(--brand-ink)", color: "var(--brand-cream)" }}
        >
          Sign in to your portal →
        </Link>
        <p className="mt-8 text-sm leading-relaxed" style={{ color: "var(--brand-gray)" }}>
          No account yet?{" "}
          <a
            href="mailto:hello@accqui.com"
            className="underline underline-offset-4 font-semibold"
            style={{ color: "var(--brand-ink)" }}
          >
            Write to us
          </a>{" "}
          and we&apos;ll handle your request directly.
        </p>
      </main>
    );
  }

  // ── Signed in: read applicant state ──────────────────────────────────────
  // Use admin client to read across both user_id and email without RLS
  // getting in the way (the user is already verified above via their session).
  const email = user.email ?? "";
  const admin = supabaseAdmin();

  const { data: applicants } = await admin
    .from("applicants")
    .select("id, full_name, data_deletion_requested_at, data_export_requested_at")
    .or(email ? `user_id.eq.${user.id},email.eq.${email}` : `user_id.eq.${user.id}`)
    .order("created_at", { ascending: false });

  // We surface the most recently set dates across all matched rows.
  let deletionRequestedAt: string | null = null;
  let exportRequestedAt: string | null = null;
  let applicantName: string | null = null;

  for (const row of applicants ?? []) {
    if (!applicantName && row.full_name) applicantName = row.full_name;
    if (row.data_deletion_requested_at) {
      if (
        !deletionRequestedAt ||
        row.data_deletion_requested_at > deletionRequestedAt
      ) {
        deletionRequestedAt = row.data_deletion_requested_at;
      }
    }
    if (row.data_export_requested_at) {
      if (
        !exportRequestedAt ||
        row.data_export_requested_at > exportRequestedAt
      ) {
        exportRequestedAt = row.data_export_requested_at;
      }
    }
  }

  const firstName = applicantName ? applicantName.split(" ")[0] : null;

  return (
    <main className="flex-1 px-6 py-20 md:py-28 max-w-3xl mx-auto w-full">
      {/* Header ── matches portal/page.tsx layout */}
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
            {firstName ? `${firstName}'s data.` : "Your data."}
          </h1>
        </div>
        <Link
          href="/portal"
          className="px-5 py-3 text-[11px] font-bold uppercase tracking-[0.16em] border-2 transition-colors hover:bg-[var(--brand-ink)] hover:text-[var(--brand-cream)]"
          style={{ borderColor: "var(--brand-ink)", color: "var(--brand-ink)" }}
        >
          ← Back to portal
        </Link>
      </div>

      {/* Rights summary ── mirrors /privacy "Your rights" section */}
      <section className="mb-10 p-8 md:p-10 border-2" style={{ borderColor: "var(--brand-ink)", background: "var(--brand-cream)" }}>
        <div
          className="text-[11px] font-bold uppercase tracking-[0.22em] mb-5 flex items-center gap-3"
          style={{ color: "var(--brand-rust)" }}
        >
          <span aria-hidden className="inline-block w-8 h-[2px]" style={{ background: "var(--brand-rust)" }} />
          Your rights
        </div>
        <p className="text-base leading-relaxed mb-4" style={{ color: "var(--brand-ink)" }}>
          Under UK GDPR you have the right to know what data we hold, to download
          a copy, to have it corrected, and to have it deleted. We take these
          rights seriously — they are not a tick-box, they are yours.
        </p>
        <ul className="text-base leading-relaxed space-y-2 pl-5 list-disc" style={{ color: "var(--brand-gray)" }}>
          <li>
            <strong style={{ color: "var(--brand-ink)" }}>Download</strong> — a complete JSON export of your application data, ready now.
          </li>
          <li>
            <strong style={{ color: "var(--brand-ink)" }}>Delete</strong> — request removal of all personal data; we act within 30 days.
          </li>
          <li>
            <strong style={{ color: "var(--brand-ink)" }}>Correct / withdraw consent</strong> — email us and we&apos;ll update it within 30 days.
          </li>
        </ul>
      </section>

      {/* Deletion already requested — surface it clearly */}
      {deletionRequestedAt && (
        <div
          className="mb-8 px-6 py-5 border-l-4 text-sm leading-relaxed"
          style={{ borderColor: "var(--brand-rust)", background: "var(--brand-paper)", color: "var(--brand-ink)" }}
          role="status"
        >
          <strong>Deletion requested on {formatDate(deletionRequestedAt)}.</strong>{" "}
          We&apos;ll remove your data within 30 days of that date and send you a
          confirmation. If you have questions, write to{" "}
          <a
            href="mailto:hello@accqui.com"
            className="underline underline-offset-4"
            style={{ color: "var(--brand-ink)" }}
          >
            hello@accqui.com
          </a>
          .
        </div>
      )}

      {/* Interactive actions panel */}
      <DataRights
        deletionRequestedAt={deletionRequestedAt}
        exportRequestedAt={exportRequestedAt}
      />

      {/* Footer note */}
      <p className="mt-12 text-sm leading-relaxed" style={{ color: "var(--brand-gray)" }}>
        Questions about how we handle data? Read our{" "}
        <Link
          href="/privacy"
          className="underline underline-offset-4 font-semibold"
          style={{ color: "var(--brand-ink)" }}
        >
          full privacy notice
        </Link>
        , or write to us at{" "}
        <a
          href="mailto:hello@accqui.com"
          className="underline underline-offset-4 font-semibold"
          style={{ color: "var(--brand-ink)" }}
        >
          hello@accqui.com
        </a>
        . You can also complain to the{" "}
        <a
          href="https://ico.org.uk/"
          target="_blank"
          rel="noopener noreferrer"
          className="underline underline-offset-4"
          style={{ color: "var(--brand-ink)" }}
        >
          ICO
        </a>{" "}
        if you&apos;re unhappy with how we&apos;ve handled your data.
      </p>
    </main>
  );
}
