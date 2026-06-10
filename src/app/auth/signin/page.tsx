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
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  const safeNext = next && next.startsWith("/") && !next.startsWith("//") ? next : "/portal";

  // Bypass if already signed in.
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  if (user) redirect(safeNext);

  const signupHref = `/auth/signup${safeNext !== "/portal" ? `?next=${encodeURIComponent(safeNext)}` : ""}`;

  return (
    <AuthShell
      title={<>Sign in to <span className="play-auth__h1-accent">accqui</span>.</>}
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
