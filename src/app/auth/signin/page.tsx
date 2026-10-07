// Sign-in page. Email + password OR Google OAuth (magic link was removed).
//
// If already signed in, redirect to ?next= or /portal immediately — no point
// showing them a sign-in form they can't act on without signing out first.

import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { buildMetadata } from "@/lib/seo";
import { recoveryReturnPath } from "@/lib/auth/recovery-navigation";
import { DEFAULT_NEXT } from "@/lib/auth/default-destination";
import { siteOrigin } from "@/lib/auth/site-origin";
import { AuthShell } from "@/components/auth/AuthShell";
import { SignInForm } from "@/components/auth/SignInForm";
import { browserIdentityBootstrap } from "@/lib/auth/browser-identity-config";
import { currentBrowserIdentity } from "@/lib/auth/current-browser-identity";
import { productLabel, productSurface } from "@/lib/product-surface";
import { isMemberConsentFlowEnabled, memberConsentPostLoginPath } from "@/lib/rewards/consent-flow";

export const metadata: Metadata = buildMetadata({
  title: "Sign in",
  description: "Sign in to your Accqui account.",
  path: "/auth/signin",
});

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; reauth?: string; intent?: string }>;
}) {
  const { next, reauth, intent } = await searchParams;
  const surface = productSurface();
  // Renamed from `safeNext` so it does not shadow the shared helper it now
  // calls; the local prefix check it replaced passed "/\evil.com" into
  // redirect() below.
  const requestedNext = recoveryReturnPath(next, siteOrigin(), DEFAULT_NEXT);
  const nextPath = memberConsentPostLoginPath(requestedNext, intent !== "delete" && isMemberConsentFlowEnabled());
  const identity = browserIdentityBootstrap();

  // Main's provider-neutral resolver, kept: in dual mode it redirects only for
  // exact UID equality (or the explicit, bounded legacy grace), never for a
  // one-sided or mismatched session.
  //
  // The `reauth` exception is kept too, and is about a different failure. A
  // destination can be told by a DOWNSTREAM service that the session it holds
  // is not usable; without the exception the two disagree in a loop — the
  // destination redirects here because the session was refused, and this page
  // redirects straight back because the identity looks fine from here. The
  // customer sees flicker and never a form.
  const currentIdentity = await currentBrowserIdentity();
  if (currentIdentity.ok && reauth !== "1") redirect(nextPath);

  const signupHref = `/auth/signup${nextPath !== DEFAULT_NEXT ? `?next=${encodeURIComponent(nextPath)}` : ""}`;

  return (
    <AuthShell
      nextPath={nextPath}
      title={<>Sign in to {productLabel(surface)}</>}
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
          {isMemberConsentFlowEnabled() ? "Your Rewards policy choices are recorded separately after sign-in. Read our " : "By signing in, you agree to our "}<Link href="/terms">Terms</Link>.
          Our <Link href="/privacy">Privacy notice</Link> explains how we
          handle your data.
        </>
      }
    >
      <Suspense fallback={<div style={{ minHeight: 280 }} aria-hidden />}>
        <SignInForm identity={identity} nextPath={nextPath} accountDeletion={intent === "delete"} />
      </Suspense>
    </AuthShell>
  );
}
