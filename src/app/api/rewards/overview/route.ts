import { getRewardsSnapshot, RewardsGatewayError } from "@/lib/rewards/gateway";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const snapshot = await getRewardsSnapshot();
    return Response.json(snapshot, {
      headers: { "cache-control": "private, no-store" },
    });
  } catch (error) {
    const status = error instanceof RewardsGatewayError && error.status === 401 ? 401 : 503;
    return Response.json(
      {
        code: status === 401 ? "rewards_authentication_required" : "rewards_unavailable",
        message: status === 401
          ? "Please sign in again to load Rewards."
          : "Rewards are temporarily unavailable.",
      },
      { status, headers: { "cache-control": "private, no-store" } },
    );
  }
}
