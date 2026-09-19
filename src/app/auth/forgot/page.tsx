// Forgot-password request page.

import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { buildMetadata } from "@/lib/seo";
import { AuthShell } from "@/components/auth/AuthShell";
import { ForgotPasswordForm } from "@/components/auth/ForgotPasswordForm";
import { browserIdentityBootstrap } from "@/lib/auth/browser-identity-config";

export const metadata: Metadata = buildMetadata({
  title: "Reset password",
  description: "Request a password-reset link for your Accqui account.",
  path: "/auth/forgot",
});

export default function ForgotPasswordPage() {
  const identity = browserIdentityBootstrap();
  return (
    <AuthShell
      title={<>Reset your password.</>}
      subtitle={
        <>
          Remembered it?{" "}
          <Link href="/auth/signin" className="play-auth__textlink play-auth__textlink--inline">
            Sign in
          </Link>
          .
        </>
      }
    >
      <Suspense fallback={<div style={{ minHeight: 220 }} aria-hidden />}>
        <ForgotPasswordForm identity={identity} />
      </Suspense>
    </AuthShell>
  );
}
