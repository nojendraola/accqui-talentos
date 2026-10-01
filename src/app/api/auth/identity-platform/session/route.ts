import { NextResponse, type NextRequest } from "next/server";

import {
  IdentityPlatformSessionConfigurationError,
  identityPlatformSessionConfig,
} from "@/lib/auth/identity-platform-config";
import {
  canCreateIdentityPlatformSession,
  hasAllowedIdentityPlatformOrigin,
  newIdentityPlatformCsrfToken,
} from "@/lib/auth/identity-platform-request";
import {
  createIdentityPlatformSession,
  identityPlatformSessionDiagnostic,
  IdentityPlatformSessionRejectedError,
} from "@/lib/auth/identity-platform-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_ID_TOKEN_LENGTH = 16_384;

function unavailable(): NextResponse {
  return NextResponse.json(
    { error: "Session service unavailable." },
    { status: 503, headers: { "Cache-Control": "no-store" } },
  );
}

function disabled(): NextResponse {
  return NextResponse.json(
    { error: "Not found." },
    { status: 404, headers: { "Cache-Control": "no-store" } },
  );
}

function refused(): NextResponse {
  return NextResponse.json(
    { error: "Unable to create session." },
    { status: 401, headers: { "Cache-Control": "no-store" } },
  );
}

type ConfigResult =
  | { ok: true; config: NonNullable<ReturnType<typeof identityPlatformSessionConfig>> }
  | { ok: false; response: NextResponse };

function configOrResponse(): ConfigResult {
  try {
    const config = identityPlatformSessionConfig();
    return config
      ? { ok: true, config }
      : { ok: false, response: disabled() };
  } catch (error) {
    if (error instanceof IdentityPlatformSessionConfigurationError) {
      return { ok: false, response: unavailable() };
    }
    return { ok: false, response: unavailable() };
  }
}

export async function GET(): Promise<NextResponse> {
  const resolved = configOrResponse();
  if (!resolved.ok) return resolved.response;

  const token = newIdentityPlatformCsrfToken();
  const response = NextResponse.json(
    { csrfToken: token },
    { headers: { "Cache-Control": "no-store" } },
  );
  response.cookies.set(resolved.config.csrfCookieName, token, {
    httpOnly: false,
    secure: resolved.config.secureCookies,
    sameSite: "strict",
    path: "/",
    maxAge: 5 * 60,
    priority: "high",
  });
  return response;
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const resolved = configOrResponse();
  if (!resolved.ok) return resolved.response;
  const { config } = resolved;

  if (!canCreateIdentityPlatformSession(request, config)) return refused();
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return refused();
  }

  let idToken = "";
  try {
    const body: unknown = await request.json();
    if (typeof body === "object" && body !== null && "idToken" in body) {
      const candidate = (body as { idToken?: unknown }).idToken;
      if (typeof candidate === "string") idToken = candidate;
    }
  } catch {
    return refused();
  }
  if (!idToken || idToken.length > MAX_ID_TOKEN_LENGTH) return refused();

  try {
    const session = await createIdentityPlatformSession(idToken, config);
    const response = NextResponse.json(
      { ok: true },
      { headers: { "Cache-Control": "no-store" } },
    );
    response.cookies.set(config.sessionCookieName, session.cookie, {
      httpOnly: true,
      secure: config.secureCookies,
      sameSite: "lax",
      path: "/",
      maxAge: Math.floor(config.sessionTtlMs / 1000),
      priority: "high",
    });
    response.cookies.set(config.csrfCookieName, "", {
      httpOnly: false,
      secure: config.secureCookies,
      sameSite: "strict",
      path: "/",
      maxAge: 0,
    });
    return response;
  } catch (error) {
    if (error instanceof IdentityPlatformSessionRejectedError) return refused();
    console.error(JSON.stringify(identityPlatformSessionDiagnostic(error)));
    return unavailable();
  }
}

export async function DELETE(request: NextRequest): Promise<NextResponse> {
  const resolved = configOrResponse();
  if (!resolved.ok) return resolved.response;
  const { config } = resolved;
  if (!hasAllowedIdentityPlatformOrigin(request, config)) return refused();

  const response = NextResponse.json(
    { ok: true },
    { headers: { "Cache-Control": "no-store" } },
  );
  response.cookies.set(config.sessionCookieName, "", {
    httpOnly: true,
    secure: config.secureCookies,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  response.cookies.set(config.csrfCookieName, "", {
    httpOnly: false,
    secure: config.secureCookies,
    sameSite: "strict",
    path: "/",
    maxAge: 0,
  });
  return response;
}
