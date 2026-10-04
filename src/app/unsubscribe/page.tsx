import type { Metadata } from "next";
import { buildMetadata } from "@/lib/seo";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { suppressEmail } from "@/lib/email/suppression";
import { marketingSurface } from "@/lib/messaging/marketing-contract";
import { readMarketingUnsubscribeToken } from "@/lib/messaging/marketing-unsubscribe";

// Public unsubscribe confirmation page. Keyed entirely off ?token. No auth.
//
// Privacy doctrine: we must never reveal whether a given token (or the address
// behind it) exists in our system. A missing token and an unknown token render
// the SAME neutral message; only a real, matched token gets the explicit
// success copy. The neutral copy never confirms or denies a specific address.
//
// noindex: a tokened URL must never be indexed by a crawler.
export const metadata: Metadata = buildMetadata({
  title: "Unsubscribe",
  description:
    "Manage your email preferences for Accqui. Use the link from your email to unsubscribe.",
  path: "/unsubscribe",
  noindex: true,
});
if (marketingSurface(process.env) !== "legacy") metadata.referrer = "no-referrer";

// Reading ?token and writing to the DB at render time both opt this route into
// dynamic rendering; make that explicit so it is never statically cached.
export const dynamic = "force-dynamic";

// Minimal on-brand shell, matching the public prose pages (see /privacy, /heard)
// but without the marketing nav: someone unsubscribing should land somewhere
// calm, not be funnelled back into the site.
function UnsubscribeShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="dsgn-play">
      <main id="main">
        <article className="play-prose">{children}</article>
      </main>
    </div>
  );
}

/**
 * Idempotently suppress the address behind a token, if the token matches a
 * recipient. Returns whether a real recipient was matched (so the page can
 * choose success vs neutral copy). Never throws: a logging/DB hiccup must not
 * turn an unsubscribe link into an error page.
 */
async function suppressByToken(token: string): Promise<boolean> {
  try {
    const supabase = supabaseAdmin();
    const { data: row } = await supabase
      .from("restart_london_recipients")
      .select("id, email")
      .eq("unsubscribe_token", token)
      .maybeSingle();

    if (!row?.email) return false;

    const email = row.email.toLowerCase().trim();

    // Add to the global suppression list (idempotent on its own side).
    await suppressEmail(email, "unsubscribe", "restart-london");

    // Mark the recipient row so the send pipeline skips it. Idempotent: setting
    // suppressed=true again is a no-op.
    await supabase
      .from("restart_london_recipients")
      .update({ suppressed: true })
      .eq("id", row.id);

    return true;
  } catch (err) {
    // Best-effort: never break the unsubscribe action on an internal error.
    console.error("[unsubscribe] suppression failed:", err);
    return false;
  }
}

export default async function UnsubscribePage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const params = await searchParams;
  const raw = params.token;
  // Only a single string token is valid. Arrays (?token=a&token=b) and missing
  // values fall through to the neutral message.
  const token = typeof raw === "string" ? raw.trim() : "";

  if (marketingSurface(process.env) !== "legacy") {
    let valid = false;
    try { readMarketingUnsubscribeToken(token); valid = true; } catch { /* No token/PII/error output. */ }
    return (
      <UnsubscribeShell>
        <header className="play-prose__header">
          <p className="play-prose__lede">Email preferences</p>
          <h1 className="play-prose__h1">Stop promotional emails</h1>
        </header>
        <p>This changes promotional emails only. Requested tickets, security and account messages are independent.</p>
        {valid ? (
          <form method="post" action={`/api/unsubscribe?token=${encodeURIComponent(token)}`}>
            <button type="submit">Unsubscribe from promotional emails</button>
          </form>
        ) : (
          <p>We could not confirm this link. No preference change is confirmed. Contact support@accqui.com for help.</p>
        )}
      </UnsubscribeShell>
    );
  }

  const unsubscribed = token ? await suppressByToken(token) : false;

  if (unsubscribed) {
    return (
      <UnsubscribeShell>
        <header className="play-prose__header">
          <p className="play-prose__lede">Email preferences</p>
          <h1 className="play-prose__h1">You have been unsubscribed.</h1>
        </header>
        <p>
          You will not receive further emails from Accqui. If you ever change
          your mind, you are welcome back. Until then, thank you for your time.
        </p>
        <footer className="play-prose__meta">
          Questions? Write to{" "}
          <a href="mailto:hello@accqui.com">hello@accqui.com</a>.
        </footer>
      </UnsubscribeShell>
    );
  }

  // Neutral branch: identical for a missing token and an unknown token. We do
  // not reveal whether the link was valid or whether any address exists.
  return (
    <UnsubscribeShell>
      <header className="play-prose__header">
        <p className="play-prose__lede">Email preferences</p>
        <h1 className="play-prose__h1">Email preferences</h1>
      </header>
      <p>
        If that link was valid, the address has been removed and will not
        receive further emails from Accqui. If you keep receiving emails you did
        not expect, write to{" "}
        <a href="mailto:hello@accqui.com">hello@accqui.com</a> and we will sort
        it.
      </p>
    </UnsubscribeShell>
  );
}
