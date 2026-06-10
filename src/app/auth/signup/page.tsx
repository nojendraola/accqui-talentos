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

  const signinHref = `/auth/signin${safeNext !== "/portal" ? `?next=${encodeURIComponent(safeNext)}` : ""}`;

  return (
    <AuthShell
      title={<>Create your <span className="play-auth__h1-accent">accqui</span> account.</>}
      subtitle={
        <>
          Already have an account?{" "}
          <Link href={signinHref} className="play-auth__textlink play-auth__textlink--inline">
            Sign in
          </Link>
          .
        </>
      }
      legalNote={
        <>
          By creating an account, you agree to our{" "}
          <Link href="/terms">Terms</Link>. Our{" "}
          <Link href="/privacy">Privacy notice</Link> explains how we handle
          your data.
        </>
      }
    >
      <Suspense fallback={<div style={{ minHeight: 360 }} aria-hidden />}>
        <SignUpForm />
      </Suspense>
    </AuthShell>
  );
}
