// Forgot-password request page.

import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { buildMetadata } from "@/lib/seo";
import { AuthShell } from "@/components/auth/AuthShell";
import { ForgotPasswordForm } from "@/components/auth/ForgotPasswordForm";
import { browserIdentityBootstrap } from "@/lib/auth/browser-identity-config";
import { recoveryHref, recoveryReturnPath } from "@/lib/auth/recovery-navigation";
import { siteOrigin } from "@/lib/auth/site-origin";

export const metadata: Metadata = buildMetadata({
  title: "Reset password",
  description: "Request a password-reset link for your Accqui account.",
  path: "/auth/forgot",
});

export default async function ForgotPasswordPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const identity = browserIdentityBootstrap();
  const nextPath = recoveryReturnPath((await searchParams).next, siteOrigin());
  return (
    <AuthShell
      nextPath={nextPath}
      title={<>Reset your password.</>}
      subtitle={
        <>
          Remembered it?{" "}
          <Link href={recoveryHref("/auth/signin", nextPath, siteOrigin(), { reauth: true })} className="play-auth__textlink play-auth__textlink--inline">
            Sign in
          </Link>
          .
        </>
      }
    >
      <Suspense fallback={<div style={{ minHeight: 220 }} aria-hidden />}>
        <ForgotPasswordForm identity={identity} nextPath={nextPath} />
      </Suspense>
    </AuthShell>
  );
}
