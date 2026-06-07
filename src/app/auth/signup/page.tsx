// Sign-up page. Email + password + optional name.
// On success, Supabase emails a confirmation link (via Resend SMTP).

import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { buildMetadata } from "@/lib/seo";
import { supabaseServer } from "@/lib/supabase/server";
import { AuthShell } from "@/components/auth/AuthShell";
import { SignUpForm } from "@/components/auth/SignUpForm";

export const metadata: Metadata = buildMetadata({
  title: "Create account",
  description: "Create your Accqui account.",
  path: "/auth/signup",
});

export default async function SignUpPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  const safeNext = next && next.startsWith("/") && !next.startsWith("//") ? next : "/portal";

  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  if (user) redirect(safeNext);

  return (
    <AuthShell
      kicker="New here?"
      title={<>Create your <span className="play-auth__h1-accent">accqui</span> account.</>}
      lede={
        <>
          Takes about 30 seconds. We&apos;ll send you an email to confirm.
          {" "}
          <strong style={{ color: "var(--ink)", fontWeight: 600 }}>
            Already applied for a role?
          </strong>{" "}
          <Link
            href={`/auth/signin${safeNext !== "/portal" ? `?next=${encodeURIComponent(safeNext)}` : ""}`}
            className="play-auth__textlink play-auth__textlink--inline"
          >
            Sign in instead →
          </Link>
        </>
      }
      footer={
        <span>
          Already have one?{" "}
          <Link
            href={`/auth/signin${safeNext !== "/portal" ? `?next=${encodeURIComponent(safeNext)}` : ""}`}
            className="play-auth__textlink play-auth__textlink--inline"
          >
            Sign in →
          </Link>
        </span>
      }
    >
      <Suspense fallback={<div style={{ minHeight: 360 }} aria-hidden />}>
        <SignUpForm />
      </Suspense>
    </AuthShell>
  );
}
