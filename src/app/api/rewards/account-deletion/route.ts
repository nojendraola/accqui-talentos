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
    return NextResponse.json({ code }, { status: downstream.status });
  }

  const response = NextResponse.json({ deleted: true });
  const names = identityPlatformCookieNames();
  for (const name of [names.session, names.csrf]) {
    response.cookies.set(name, "", { httpOnly: name === names.session, secure: names.secure, sameSite: "lax", path: "/", maxAge: 0 });
  }
  return response;
}
