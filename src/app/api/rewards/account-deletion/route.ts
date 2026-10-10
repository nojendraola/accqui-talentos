import { NextResponse } from "next/server";
import { identityPlatformCookieNames } from "@/lib/auth/identity-platform-config";
import { rewardsApiFetch } from "@/lib/rewards/private-api-transport";

function apiOrigin(): string | null {
  const raw = process.env.REWARDS_API_BASE_URL?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return null;
    return url.origin;
  } catch {
    return null;
  }
}

function idToken(value: unknown): string | null {
  return typeof value === "string" && value.length >= 20 && value.length <= 16_384 && value.split(".").length === 3
    ? value
    : null;
}

export async function POST(request: Request) {
  const origin = apiOrigin();
  const body = await request.json().catch(() => null) as { idToken?: unknown } | null;
  const credential = idToken(body?.idToken);
  if (!origin || !credential) return NextResponse.json({ code: "account_deletion_unavailable" }, { status: 503 });

  let downstream: Response;
  try {
    downstream = await rewardsApiFetch(`${origin}/v1/member/account`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${credential}`, accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    return NextResponse.json({ code: "account_deletion_unavailable" }, { status: 503 });
  }
  if (downstream.status !== 204) {
    const payload = await downstream.json().catch(() => ({})) as { code?: unknown };
    const code = typeof payload.code === "string" ? payload.code : "account_deletion_unavailable";
    // 503 account_deletion_cleanup_pending means the account IS closed and an
    // external cleanup step (retained rent documents, a provider retry) is
    // still pending. It is a closure, not a failure: the member no longer
    // exists, so reporting an error would invite a retry that cannot succeed.
    if (downstream.status === 503 && code === "account_deletion_cleanup_pending") {
      return closed({ status: "cleanup_pending" });
    }
    return NextResponse.json({ code }, { status: downstream.status });
  }

  return closed({ deleted: true });
}

/** Clears this site's Rewards sign-in cookies only after the API confirmed a closure. */
function closed(body: { deleted: true } | { status: "cleanup_pending" }) {
  let names: ReturnType<typeof identityPlatformCookieNames>;
  try {
    names = identityPlatformCookieNames();
  } catch {
    // The account is already closed. Say so plainly rather than turning a
    // completed closure into an error the member would retry. Nothing retries
    // clearing these cookies, so the member is told how to clear them.
    console.error("Rewards account deletion: account closed but browser session cookies could not be cleared");
    return NextResponse.json({ status: "session_not_cleared" });
  }
  const response = NextResponse.json(body);
  for (const name of [names.session, names.csrf]) {
    response.cookies.set(name, "", { httpOnly: name === names.session, secure: names.secure, sameSite: "lax", path: "/", maxAge: 0 });
  }
  return response;
}
