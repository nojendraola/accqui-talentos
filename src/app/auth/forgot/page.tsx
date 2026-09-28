// Forgot-password request page.

import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { buildMetadata } from "@/lib/seo";
import { AuthShell } from "@/components/auth/AuthShell";
import { ForgotPasswordForm } from "@/components/auth/ForgotPasswordForm";
import { browserIdentityBootstrap } from "@/lib/auth/browser-identity-config";
import { safeNext } from "@/lib/auth/safe-next";
import { DEFAULT_NEXT } from "@/lib/auth/default-destination";
import { siteOrigin } from "@/lib/auth/site-origin";
import { authDestination } from "@/lib/auth/auth-destination";

export const metadata: Metadata = buildMetadata({
  title: "Reset password",
  description: "Request a password-reset link for your Accqui account.",
  path: "/auth/forgot",
});

export default async function ForgotPasswordPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  const nextPath = safeNext(next, siteOrigin(), DEFAULT_NEXT);
  const signinHref = `/auth/signin${nextPath !== DEFAULT_NEXT ? `?next=${encodeURIComponent(nextPath)}` : ""}`;
  const identity = browserIdentityBootstrap();
  return (
    <AuthShell
      title={<>Reset your password.</>}
      subtitle={
        <>
          Remembered it?{" "}
          <Link href={signinHref} className="play-auth__textlink play-auth__textlink--inline">
            Sign in
          </Link>
          .
        </>
      }
      destination={authDestination(nextPath)}
    >
      <Suspense fallback={<div style={{ minHeight: 220 }} aria-hidden />}>
        <ForgotPasswordForm identity={identity} />
      </Suspense>
    </AuthShell>
  );
}
