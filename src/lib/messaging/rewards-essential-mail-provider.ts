import "server-only";
import type { RenderedEmail } from "@/lib/email/templates";

export type RewardsProviderOutcome = { outcome: "sent"; providerMessageId: string }
  | { outcome: "blocked"; code: "provider_configuration_invalid" | "provider_reconciliation_required" };
type Environment = Readonly<Record<string, string | undefined>>;

/** One attempt only. A timeout/missing acceptance never becomes resend authority. */
export async function sendRewardsEssentialMail(input: {
  to: string; deliveryKey: string; rendered: RenderedEmail;
}, environment: Environment = process.env, transport: typeof fetch = fetch): Promise<RewardsProviderOutcome> {
  const key = environment.REWARDS_ESSENTIAL_RESEND_API_KEY;
  const from = environment.REWARDS_ESSENTIAL_FROM_EMAIL;
  if (!key || !/^re_[A-Za-z0-9_-]+$/u.test(key) || !from
    || !/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@(?:mail\.)?accqui\.com$/u.test(from)
    || !/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/u.test(input.to)
    || input.to.length > 254 || !/^[0-9a-f]{64}$/u.test(input.deliveryKey)
    || !input.rendered.subject || /[\r\n]/u.test(input.rendered.subject) || input.rendered.subject.length > 200
    || !input.rendered.html || !input.rendered.text
    || Buffer.byteLength(input.rendered.html) + Buffer.byteLength(input.rendered.text) > 200_000) {
    return { outcome: "blocked", code: "provider_configuration_invalid" };
  }
  try {
    const response = await transport("https://api.resend.com/emails", {
      method: "POST", signal: AbortSignal.timeout(20_000),
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Idempotency-Key": `rewards-essential-${input.deliveryKey}` },
      body: JSON.stringify({ from: `Accqui Rewards <${from}>`, to: [input.to], reply_to: "support@accqui.com",
        subject: input.rendered.subject, text: input.rendered.text, html: input.rendered.html }),
    });
    // Do not echo provider bodies: they may contain recipient or credential data.
    if (!response.ok) return { outcome: "blocked", code: "provider_reconciliation_required" };
    const body = await response.json() as { id?: unknown };
    if (typeof body.id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u.test(body.id)) {
      return { outcome: "blocked", code: "provider_reconciliation_required" };
    }
    return { outcome: "sent", providerMessageId: body.id };
  } catch { return { outcome: "blocked", code: "provider_reconciliation_required" }; }
}
