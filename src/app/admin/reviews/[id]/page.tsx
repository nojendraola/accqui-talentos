// Review detail — the founder's full view of ONE submission. Admin only.
//
// Unlike the dashboard (aggregates, anonymous), this page deliberately shows
// EVERYTHING: who wrote it (name, email, full address, student/university) and
// exactly what they said in each section (landlord, agent, property, area),
// plus the overall title/rating, frustration, and consents. The private block
// is clearly marked; public display always stays anonymised.
//
// Reads use supabaseAdmin() (service role, bypasses RLS). The /admin layout
// gates the tree and we re-check authorizeAdmin() because the read bypasses RLS.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { authorizeAdmin } from "@/lib/admin/guards";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const metadata: Metadata = { title: "Review detail" };
export const dynamic = "force-dynamic";

const dateFmt = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

const DIM_LABEL: Record<string, string> = {
  landlord: "Landlord",
  agent: "Letting agent",
  property: "Property",
  area: "Area",
};
const DIM_ORDER = ["landlord", "agent", "property", "area"] as const;

interface Submission {
  id: string;
  reviewing_who: string | null;
  frustration: string | null;
  property_address: string | null;
  property_postcode: string | null;
  property_area: string | null;
  still_living: boolean | null;
  is_student: boolean | null;
  university: string | null;
  contact_name: string | null;
  contact_email: string | null;
  overall_title: string | null;
  overall_rating: number | null;
  consent_giveaway: boolean | null;
  consent_public: boolean | null;
  source: string | null;
  created_at: string;
}
interface Review {
  id: string;
  kind: string;
  subject_name: string | null;
  rating: number | null;
  body: string | null;
}

function Stars({ rating }: { rating: number | null }) {
  if (typeof rating !== "number" || rating <= 0) {
    return <span className="text-xs text-[var(--brand-gray-admin)]">n/a</span>;
  }
  const filled = Math.max(0, Math.min(5, Math.round(rating)));
  return (
    <span
      className="whitespace-nowrap tracking-[1px] text-base"
      aria-label={`${filled} out of 5`}
    >
      <span className="text-amber-500">{"★".repeat(filled)}</span>
      <span className="text-[var(--border)]">{"★".repeat(5 - filled)}</span>
    </span>
  );
}

function orDash(v: string | null) {
  const t = (v ?? "").trim();
  return t === "" ? (
    <span className="text-[var(--brand-gray-admin)]">Not given</span>
  ) : (
    t
  );
}
function yesNo(v: boolean | null): string {
  return v === true ? "Yes" : v === false ? "No" : "Not given";
}

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-[var(--brand-gray-admin)]">
        {label}
      </dt>
      <dd className="mt-0.5 text-sm text-[var(--brand-ink-admin)]">{value}</dd>
    </div>
  );
}

export default async function ReviewDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  const auth = await authorizeAdmin();
  if (!auth.ok) redirect("/");

  const admin = supabaseAdmin();
  const [subRes, revRes] = await Promise.all([
    admin
      .from("review_submissions")
      .select(
        "id, reviewing_who, frustration, property_address, property_postcode, property_area, still_living, is_student, university, contact_name, contact_email, overall_title, overall_rating, consent_giveaway, consent_public, source, created_at",
      )
      .eq("id", id)
      .maybeSingle(),
    admin
      .from("reviews")
      .select("id, kind, subject_name, rating, body")
      .eq("submission_id", id),
  ]);

  if (subRes.error || !subRes.data) notFound();
  const s = subRes.data as Submission;
  const reviews = (revRes.data ?? []) as Review[];
  const byKind = new Map(reviews.map((r) => [r.kind, r]));
  const ordered = DIM_ORDER.map((k) => byKind.get(k)).filter(
    (r): r is Review => Boolean(r),
  );

  return (
    <div className="space-y-6">
      <Link
        href="/admin/reviews"
        className="inline-block text-sm font-medium text-[var(--brand-navy)] hover:underline"
      >
        &larr; Back to reviews
      </Link>

      {/* Header */}
      <header className="rounded-[var(--radius-card)] border border-[var(--border)] bg-white p-6 shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
        <p className="text-xs font-medium uppercase tracking-[0.18em] text-[var(--brand-gold)]">
          Review
        </p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[var(--brand-navy)]">
          {orDash(s.overall_title)}
        </h1>
        <div className="mt-2 flex flex-wrap items-center gap-4">
          <Stars rating={s.overall_rating} />
          <span className="text-sm text-[var(--brand-gray-admin)]">
            Submitted {dateFmt.format(new Date(s.created_at))}
          </span>
        </div>
      </header>

      {/* Private / who — admin only */}
      <section className="rounded-[var(--radius-card)] border border-amber-300 bg-amber-50 p-6">
        <h2 className="text-sm font-semibold text-amber-900">
          &#128274; Private &middot; admin only
        </h2>
        <p className="mt-0.5 text-xs text-amber-800">
          Who wrote this. Never shown publicly; reviews are published
          anonymously without these details.
        </p>
        <dl className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Name" value={orDash(s.contact_name)} />
          <Field
            label="Email"
            value={
              s.contact_email ? (
                <a
                  className="text-[var(--brand-navy)] underline"
                  href={`mailto:${s.contact_email}`}
                >
                  {s.contact_email}
                </a>
              ) : (
                orDash(null)
              )
            }
          />
          <Field label="Full address" value={orDash(s.property_address)} />
          <Field label="Postcode" value={orDash(s.property_postcode)} />
          <Field label="Area" value={orDash(s.property_area)} />
          <Field label="Still living there" value={yesNo(s.still_living)} />
          <Field
            label="University student"
            value={
              s.is_student === true
                ? `Yes${
                    (s.university ?? "").trim()
                      ? ` · ${s.university}`
                      : ""
                  }`
                : yesNo(s.is_student)
            }
          />
          <Field label="Giveaway entry" value={yesNo(s.consent_giveaway)} />
          <Field
            label="Consented to public display"
            value={yesNo(s.consent_public)}
          />
          <Field label="Source" value={orDash(s.source)} />
        </dl>
      </section>

      {/* What they said */}
      <section className="rounded-[var(--radius-card)] border border-[var(--border)] bg-white p-6 shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
        <h2 className="text-sm font-semibold text-[var(--brand-navy)]">
          What they said
        </h2>
        <dl className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Reviewing" value={orDash(s.reviewing_who)} />
          <Field label="Biggest frustration" value={orDash(s.frustration)} />
        </dl>
        <div className="mt-5 flex flex-col gap-4">
          {ordered.length === 0 && (
            <p className="text-sm text-[var(--brand-gray-admin)]">
              No per-section reviews were recorded for this submission.
            </p>
          )}
          {ordered.map((r) => {
            const body = (r.body ?? "").trim();
            const subject = (r.subject_name ?? "").trim();
            return (
              <div
                key={r.id}
                className="rounded-[var(--radius-md)] border border-[var(--border)] p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-[var(--brand-ink-admin)]">
                    {DIM_LABEL[r.kind] ?? r.kind}
                    {subject ? (
                      <span className="font-normal text-[var(--brand-gray-admin)]">
                        {" · "}
                        {subject}
                      </span>
                    ) : null}
                  </h3>
                  <Stars rating={r.rating} />
                </div>
                <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-[var(--brand-ink-admin)]">
                  {body || (
                    <span className="text-[var(--brand-gray-admin)]">
                      No written review
                    </span>
                  )}
                </p>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
