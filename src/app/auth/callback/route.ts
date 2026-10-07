import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";
import { safeNext } from "@/lib/auth/safe-next";
import { authFlowOrigin } from "@/lib/auth/site-origin";
import { browserIdentityMode } from "@/lib/auth/browser-identity-mode";
import { identityPlatformCallbackDecision } from "@/lib/auth/end-user-auth-flow";
import { productSignedInHome, productSurface } from "@/lib/product-surface";
import { recoveryActionNext } from "@/lib/auth/recovery-navigation";

export const dynamic = "force-dynamic";

/**
 * Complete OAuth in the first callback response.
 *
 * This used to render a page which forwarded the one-time code to a second
 * route with client-side JavaScript. That extra request let the session-refresh
 * proxy inspect the temporary PKCE cookie before the exchange and also made it
 * easy to lose the original `next` query. Exchanging here is the standard SSR
 * flow: one code, one server response, one cookie write, one final redirect.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const origin = authFlowOrigin(url.searchParams.get("returnOrigin") ?? url.origin);
  const home = productSignedInHome(productSurface());
  const next = safeNext(url.searchParams.get("next"), origin, home);
  const decision = identityPlatformCallbackDecision(
    browserIdentityMode(),
    url.searchParams.get("mode") ?? undefined,
    url.searchParams.get("oobCode") ?? undefined,
    { next: recoveryActionNext(url.searchParams.get("next") ?? undefined, url.searchParams.get("continueUrl") ?? undefined, origin), origin },
  );
  if (decision.kind === "redirect") {
    return NextResponse.redirect(new URL(decision.path, origin));
  }

  const code = url.searchParams.get("code");
  if (!code) return NextResponse.redirect(new URL(`/auth/signin?error=auth&next=${encodeURIComponent(next)}`, origin));

  const { error } = await (await supabaseServer()).auth.exchangeCodeForSession(code);
  if (error) {
    return NextResponse.redirect(new URL(`/auth/signin?error=auth&next=${encodeURIComponent(next)}`, origin));
  }
  return NextResponse.redirect(new URL(next, origin));
}
