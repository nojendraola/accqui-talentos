import { nativeWalletExchange } from "@/lib/rewards/native-wallet-exchange";

export const runtime = "nodejs";
export async function GET(request: Request, context: {
  params: Promise<{ platform: string; passId: string; token: string }>;
}) {
  return nativeWalletExchange(request, await context.params);
}
// Framework-generated HEAD could execute GET and consume a link before a tap.
export function HEAD() {
  return new Response(null, { status: 405, headers: { "cache-control": "private, no-store", "referrer-policy": "no-referrer" } });
}
