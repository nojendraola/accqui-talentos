// Email confirmation, reached from the confirmation email (Identity Platform).

import Link from "next/link";
import type { Metadata } from "next";
import { buildMetadata } from "@/lib/seo";
import { AuthShell } from "@/components/auth/AuthShell";
import { VerifyEmailPanel } from "@/components/auth/VerifyEmailPanel";

export const metadata: Metadata = {
  ...buildMetadata({
    title: "Confirm your email",
    description: "Confirm the email address for your Accqui account.",
    path: "/auth/verify-email",
  }),
  robots: { index: false, follow: false },
};

export default function VerifyEmailPage() {
  return (
    <AuthShell
      title={<>Confirm your email.</>}
      subtitle={
        <>
          One tap and your account is ready. Already confirmed?{" "}
          <Link href="/auth/signin" className="play-auth__textlink play-auth__textlink--inline">
            Sign in
          </Link>
          .
        </>
      }
    >
      <VerifyEmailPanel />
    </AuthShell>
  );
}
