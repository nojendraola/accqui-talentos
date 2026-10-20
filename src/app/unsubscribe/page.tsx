import type { Metadata } from "next";
import { buildMetadata } from "@/lib/seo";
import { marketingSurface } from "@/lib/messaging/marketing-contract";
import { readMarketingUnsubscribeToken } from "@/lib/messaging/marketing-unsubscribe";
import { Logo } from "@/components/ui/Logo";

export const metadata: Metadata = { ...buildMetadata({
  title: "Unsubscribe",
  description: "Manage your Accqui promotional email preferences.",
  path: "/unsubscribe", noindex: true,
}), referrer: "no-referrer" };
export const dynamic = "force-dynamic";

export default async function UnsubscribePage({ searchParams }: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const params = await searchParams;
  const token = typeof params.token === "string" && params.token.length <= 4096 ? params.token.trim() : "";
  let valid = Boolean(token);
  if (marketingSurface(process.env) !== "legacy") {
    try { readMarketingUnsubscribeToken(token); } catch { valid = false; }
  }
  // Rendering or prefetching this page must never change a preference.
  return <div className="marketplace"><main id="main" className="accqui-route-state">
    <Logo variant="wordmark" size="md" asLink={false} ariaLabel="Accqui" />
    <p className="market-kicker">Email preferences</p><h1>Stop promotional emails</h1>
    <p>This changes promotional emails only. Requested service updates, security and account messages are independent.</p>
    {params.status === "requested" ? <p role="status">Your request has been received. If the link was valid, the associated promotional preference will be updated. Contact support if unexpected emails continue.</p>
      : valid ? <form method="post" action={`/api/unsubscribe?token=${encodeURIComponent(token)}`}><input type="hidden" name="intent" value="confirm" /><button className="market-button" type="submit">Unsubscribe from promotional emails</button></form>
        : <p>We could not confirm this link. No preference change is confirmed. Contact <a href="mailto:support@accqui.com">support@accqui.com</a> for help.</p>}
  </main></div>;
}
