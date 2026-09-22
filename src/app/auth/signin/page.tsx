// Sign-in page. Email + password OR Google OAuth (magic link was removed).
//
// If already signed in, redirect to ?next= or /portal immediately — no point
// showing them a sign-in form they can't act on without signing out first.

import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { buildMetadata } from "@/lib/seo";
import { supabaseServer } from "@/lib/supabase/server";
import { safeNext } from "@/lib/auth/safe-next";
import { siteOrigin } from "@/lib/auth/site-origin";
import { AuthShell } from "@/components/auth/AuthShell";
import { SignInForm } from "@/components/auth/SignInForm";

export const metadata: Metadata = buildMetadata({
  title: "Sign in",
  description: "Sign in to your Accqui account.",
  path: "/auth/signin",
});

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; reauth?: string }>;
}) {
  const { next, reauth } = await searchParams;
  // Renamed from `safeNext` so it does not shadow the shared helper it now
  // calls; the local prefix check it replaced passed "/\evil.com" into
  // redirect() below.
  const nextPath = safeNext(next, siteOrigin());

  // Bypass if already signed in — UNLESS the page that sent them here was told
  // by a downstream service that the session it holds is not usable. Without
  // that exception the two disagree in a loop: the destination redirects here
  // because the session was refused, and this page redirects straight back
  // because a cookie exists. The customer sees flicker and never a form.
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  if (user && reauth !== "1") redirect(nextPath);

  const signupHref = `/auth/signup${nextPath !== "/portal" ? `?next=${encodeURIComponent(nextPath)}` : ""}`;

  return (
    <AuthShell
      title={<>Sign in to Accqui</>}
      subtitle={
        <>
          Don&apos;t have an account?{" "}
          <Link href={signupHref} className="play-auth__textlink play-auth__textlink--inline">
            Sign up
          </Link>
          .
        </>
      }
      legalNote={
        <>
          By signing in, you agree to our <Link href="/terms">Terms</Link>.
          Our <Link href="/privacy">Privacy notice</Link> explains how we
          handle your data.
        </>
      }
    >
      <Suspense fallback={<div style={{ minHeight: 280 }} aria-hidden />}>
        <SignInForm />
      </Suspense>
    </AuthShell>
  );
}
