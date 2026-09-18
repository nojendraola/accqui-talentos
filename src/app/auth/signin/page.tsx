// Sign-in page. Email + password OR Google OAuth (magic link was removed).
//
// If already signed in, redirect to ?next= or /portal immediately — no point
// showing them a sign-in form they can't act on without signing out first.

import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import type { Metadata } from "next";
import { buildMetadata } from "@/lib/seo";
import { supabaseServer } from "@/lib/supabase/server";
import { safeNext } from "@/lib/auth/safe-next";
import { siteOrigin } from "@/lib/auth/site-origin";
import { AuthShell } from "@/components/auth/AuthShell";
import { SignInForm } from "@/components/auth/SignInForm";
import { browserIdentityBootstrap } from "@/lib/auth/browser-identity-config";
import { identityPlatformSessionConfig } from "@/lib/auth/identity-platform-config";
import { verifyIdentityPlatformSession } from "@/lib/auth/identity-platform-session";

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
  // Renamed from `safeNext` so it does not shadow the shared helper it now
  // calls; the local prefix check it replaced passed "/\evil.com" into
  // redirect() below.
  const nextPath = safeNext(next, siteOrigin());
  const identity = browserIdentityBootstrap();

  // Bypass if already signed in.
  if (identity.mode === "identity-platform") {
    let hasIdentityPlatformSession = false;
    try {
      const config = identityPlatformSessionConfig();
      const sessionCookie = config
        ? (await cookies()).get(config.sessionCookieName)?.value
        : undefined;
      if (config && sessionCookie) {
        await verifyIdentityPlatformSession(sessionCookie, config);
        hasIdentityPlatformSession = true;
      }
    } catch {
      // Invalid/revoked cookies are treated as signed out. The session route
      // remains the authority and never exposes its verdict to the browser.
    }
    if (hasIdentityPlatformSession) redirect(nextPath);
  } else {
    const supabase = await supabaseServer();
    const { data: { user } } = await supabase.auth.getUser();
    if (user) redirect(nextPath);
  }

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
        <SignInForm identity={identity} nextPath={nextPath} />
      </Suspense>
    </AuthShell>
  );
}
