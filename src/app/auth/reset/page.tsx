// Reset-password page — shown AFTER user clicks the recovery link.
// By this point a session is active (either via /auth/callback ?code=
// exchange, or via the globally-mounted HashSessionHandler picking up
// the implicit-flow hash).

import Link from "next/link";
import type { Metadata } from "next";
import { buildMetadata } from "@/lib/seo";
import { AuthShell } from "@/components/auth/AuthShell";
import { ResetPasswordForm } from "@/components/auth/ResetPasswordForm";
import { browserIdentityBootstrap } from "@/lib/auth/browser-identity-config";
import { recoveryActionNext, recoveryHref } from "@/lib/auth/recovery-navigation";
import { siteOrigin } from "@/lib/auth/site-origin";

export const metadata: Metadata = buildMetadata({
  title: "Set new password",
  description: "Pick a new password for your Accqui account.",
  path: "/auth/reset",
});

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{
    mode?: string | string[];
    oobCode?: string | string[];
    next?: string;
    continueUrl?: string;
    returnTo?: string;
  }>;
}) {
  const { mode, oobCode, next, continueUrl, returnTo } = await searchParams;
  const nextPath = recoveryActionNext(returnTo ?? next, continueUrl, siteOrigin());
  const identity = browserIdentityBootstrap();
  return (
    <AuthShell
      nextPath={nextPath}
      title={<>Pick a new password.</>}
      subtitle={
        <>
          Changed your mind?{" "}
          <Link href={recoveryHref("/auth/signin", nextPath, siteOrigin(), { reauth: true })} className="play-auth__textlink play-auth__textlink--inline">
            Back to sign-in
          </Link>
          .
        </>
      }
    >
      <ResetPasswordForm
        identity={identity}
        actionMode={typeof mode === "string" ? mode : undefined}
        oobCode={typeof oobCode === "string" ? oobCode : undefined}
        nextPath={nextPath}
      />
    </AuthShell>
  );
}
