// Forgot-password request page.

import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { buildMetadata } from "@/lib/seo";
import { AuthShell } from "@/components/auth/AuthShell";
import { ForgotPasswordForm } from "@/components/auth/ForgotPasswordForm";

export const metadata: Metadata = buildMetadata({
  title: "Reset password",
  description: "Request a password-reset link for your Accqui account.",
  path: "/auth/forgot",
});

export default function ForgotPasswordPage() {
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
        <ForgotPasswordForm />
      </Suspense>
    </AuthShell>
  );
}
