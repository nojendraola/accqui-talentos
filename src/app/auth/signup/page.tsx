// Sign-up page. Email + password + optional name.
// On success, Supabase emails a confirmation link (via Resend SMTP).

import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { buildMetadata } from "@/lib/seo";
import { recoveryReturnPath } from "@/lib/auth/recovery-navigation";
import { DEFAULT_NEXT } from "@/lib/auth/default-destination";
import { siteOrigin } from "@/lib/auth/site-origin";
import { AuthShell } from "@/components/auth/AuthShell";
import { SignUpForm } from "@/components/auth/SignUpForm";
import { browserIdentityMode } from "@/lib/auth/browser-identity-mode";
import { currentBrowserIdentity } from "@/lib/auth/current-browser-identity";
import { registrationAllowed } from "@/lib/auth/end-user-auth-flow";
import { productLabel, productSurface } from "@/lib/product-surface";
import { currentRewardsPolicyHref } from "@/lib/legal/rewards-policies";
import { isMemberConsentFlowEnabled, memberConsentPostLoginPath } from "@/lib/rewards/consent-flow";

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
  const surface = productSurface();
  // Renamed from `safeNext` so it does not shadow the shared helper it now
  // calls; the local prefix check it replaced passed "/\evil.com" into
  // redirect() below.
  const nextPath = memberConsentPostLoginPath(recoveryReturnPath(next, siteOrigin(), DEFAULT_NEXT), isMemberConsentFlowEnabled());

  const currentIdentity = await currentBrowserIdentity();
  if (currentIdentity.ok) redirect(nextPath);
  const canRegister = registrationAllowed(browserIdentityMode());

  const signinHref = `/auth/signin${nextPath !== DEFAULT_NEXT ? `?next=${encodeURIComponent(nextPath)}` : ""}`;

  return (
    <AuthShell
      nextPath={nextPath}
      title={<>Create your {productLabel(surface)} account</>}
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
          {isMemberConsentFlowEnabled() ? "Your Rewards policy choices are recorded separately after sign-in. Read our " : "By creating an account, you agree to our "}
          <Link href={surface === "careers" ? "/terms" : currentRewardsPolicyHref("terms")}>Terms</Link>. Our{" "}
          <Link href={surface === "careers" ? "/privacy" : currentRewardsPolicyHref("privacy")}>Privacy notice</Link> explains how we handle
          your data.{surface !== "careers" ? " Joining does not opt you into marketing." : ""}
          {surface !== "careers" ? <> <Link href="/legal">Preview the Rewards policy update</Link>.</> : null}
        </>
      }
    >
      <Suspense fallback={<div style={{ minHeight: 360 }} aria-hidden />}>
        <SignUpForm registrationEnabled={canRegister} nextPath={nextPath} />
      </Suspense>
    </AuthShell>
  );
}
