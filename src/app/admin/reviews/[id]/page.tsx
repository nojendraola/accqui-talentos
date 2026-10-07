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
import { reviewsHref } from "@/lib/admin/reviews-query";
import type { AdminSearchParams } from "@/lib/admin/applications-query";
import { ReadUnavailable } from "@/components/admin/ReadUnavailable";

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
  stay_length: string | null;
  rent_amount: string | null;
  rent_again: string | null;
  deposit_returned: string | null;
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
  flags: string[] | null;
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
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<AdminSearchParams>;
}) {
  const { id } = await params;
  const backHref = reviewsHref(await searchParams);

  const auth = await authorizeAdmin();
  if (!auth.ok) redirect("/");

  const admin = supabaseAdmin();
  const [subRes, revRes, photoRes] = await Promise.all([
    admin
      .from("review_submissions")
      .select(
        "id, reviewing_who, frustration, property_address, property_postcode, property_area, still_living, stay_length, rent_amount, rent_again, deposit_returned, is_student, university, contact_name, contact_email, overall_title, overall_rating, consent_giveaway, consent_public, source, created_at",
      )
      .eq("id", id)
      .maybeSingle(),
    admin
      .from("reviews")
      .select("id, kind, subject_name, rating, body, flags")
      .eq("submission_id", id),
    admin
      .from("review_photos")
      .select("id, storage_path")
      .eq("submission_id", id)
      .order("created_at", { ascending: true }),
  ]);

  if (subRes.error) {
    return <div className="space-y-4"><Link href={backHref}>← Back to reviews</Link><ReadUnavailable subject="this review" /></div>;
  }
  if (!subRes.data) notFound();
  // A failed reviews read must not masquerade as "no reviews written" — this is
  // the full private record, so surface the failure rather than imply blank.
  if (revRes.error) {
    console.error("admin/reviews/[id] reviews read error:", revRes.error);
  }
  const reviewsFailed = Boolean(revRes.error);
  const s = subRes.data as Submission;
  const reviews = (revRes.data ?? []) as Review[];

  // Optional photos live in a private bucket; mint short-lived signed URLs so
  // the admin can view them without making the bucket public. A failed read or
  // signing must NOT masquerade as "no photos" (same rule as the reviews read).
  const photoRows = (photoRes.data ?? []) as Array<{ id: string; storage_path: string }>;
  let photoUrls: string[] = [];
  let photosFailed = Boolean(photoRes.error);
  if (photoRes.error) {
    console.error("admin/reviews/[id] photos read error:", photoRes.error);
  }
  if (!photosFailed && photoRows.length > 0) {
    const { data: signed, error: signError } = await admin.storage
      .from("review-photos")
      .createSignedUrls(
        photoRows.map((p) => p.storage_path),
        60 * 30,
      );
    if (signError) {
      console.error("admin/reviews/[id] photo signing error:", signError);
      photosFailed = true;
    } else {
      photoUrls = (signed ?? [])
        .map((x) => x.signedUrl)
        .filter((u): u is string => Boolean(u));
      // Some paths failed to sign — flag it rather than under-report silently.
      if (photoUrls.length < photoRows.length) photosFailed = true;
    }
  }
  const byKind = new Map(reviews.map((r) => [r.kind, r]));
  const ordered = DIM_ORDER.map((k) => byKind.get(k)).filter(
    (r): r is Review => Boolean(r),
  );

  return (
    <div className="space-y-6">
      <Link
        href={backHref}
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
          <Field label="Lived there" value={orDash(s.stay_length)} />
          <Field label="Monthly rent" value={orDash(s.rent_amount)} />
          <Field label="Would rent again" value={orDash(s.rent_again)} />
          <Field label="Deposit returned" value={orDash(s.deposit_returned)} />
        </dl>
        <div className="mt-5 flex flex-col gap-4">
          {reviewsFailed ? (
            <p className="rounded-[var(--radius-md)] border border-red-300 bg-red-50 p-3 text-sm text-red-800">
              We couldn&apos;t load the written reviews for this submission (a
              read error). Refresh to try again; don&apos;t assume they were
              left blank.
            </p>
          ) : ordered.length === 0 ? (
            <p className="text-sm text-[var(--brand-gray-admin)]">
              No per-section reviews were recorded for this submission.
            </p>
          ) : null}
          {!reviewsFailed &&
            ordered.map((r) => {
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
                {(r.flags ?? []).length > 0 ? (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {(r.flags ?? []).map((f) => (
                      <span
                        key={f}
                        className="inline-block rounded-full border border-[var(--border)] px-2.5 py-1 text-xs text-[var(--brand-ink-admin)]"
                      >
                        {f}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </section>

      {/* Photos — admin only */}
      {photoUrls.length > 0 || photosFailed ? (
        <section className="rounded-[var(--radius-card)] border border-amber-300 bg-amber-50 p-6">
          <h2 className="text-sm font-semibold text-amber-900">
            &#128247; Photos &middot; admin only
          </h2>
          <p className="mt-0.5 text-xs text-amber-800">
            Uploaded with this submission. May show the property or personal
            detail; never shown publicly without review. Links expire in 30
            minutes.
          </p>
          {photosFailed ? (
            <p className="mt-3 rounded-[var(--radius-md)] border border-red-300 bg-red-50 p-3 text-sm text-red-800">
              {photoRows.length > 0 ? (
                <>
                  Couldn&apos;t load all of the photos (a signing error).{" "}
                  {photoRows.length} on record, {photoUrls.length} shown; refresh
                  to try again.
                </>
              ) : (
                <>
                  Couldn&apos;t read the photo records for this submission (a read
                  error). Refresh to try again; don&apos;t assume none were
                  uploaded.
                </>
              )}
            </p>
          ) : null}
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
            {photoUrls.map((u, i) => (
              <a
                key={i}
                href={u}
                target="_blank"
                rel="noreferrer"
                className="block overflow-hidden rounded-[var(--radius-md)] border border-amber-200"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={u}
                  alt={`Review photo ${i + 1}`}
                  className="aspect-square w-full object-cover"
                />
              </a>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
