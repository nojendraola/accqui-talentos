// Reset-password page — shown AFTER user clicks the recovery link.
// By this point a session is active (either via /auth/callback ?code=
// exchange, or via the globally-mounted HashSessionHandler picking up
// the implicit-flow hash).

import Link from "next/link";
import type { Metadata } from "next";
import { buildMetadata } from "@/lib/seo";
import { AuthShell } from "@/components/auth/AuthShell";
import { ResetPasswordForm } from "@/components/auth/ResetPasswordForm";

export const metadata: Metadata = buildMetadata({
  title: "Set new password",
  description: "Pick a new password for your Accqui account.",
  path: "/auth/reset",
});

export default function ResetPasswordPage() {
  return (
    <AuthShell
      kicker="Almost done"
      title={<>Pick a new password.</>}
      lede="Make it something only you know."
      footer={
        <span>
          Changed your mind?{" "}
          <Link href="/auth/signin" className="play-auth__textlink play-auth__textlink--inline">
            Back to sign-in →
          </Link>
        </span>
      }
    >
      <ResetPasswordForm />
    </AuthShell>
  );
}
