import type { NextRequest, NextResponse } from "next/server";

export const SESSION_COOKIE_NAME = "codex-session-id";

const SESSION_COOKIE_MAX_AGE = 60 * 60 * 8;

const SESSION_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
  maxAge: SESSION_COOKIE_MAX_AGE,
};

export function getSessionId(request: NextRequest): string | null {
  return request.cookies.get(SESSION_COOKIE_NAME)?.value ?? null;
}

export function getOrCreateSessionId(request: NextRequest): {
  sessionId: string;
  isNewSession: boolean;
} {
  const existing = getSessionId(request);

  return {
    sessionId: existing ?? crypto.randomUUID(),
    isNewSession: existing === null,
  };
}

export function applySessionCookie(response: NextResponse, sessionId: string): NextResponse {
  response.cookies.set(SESSION_COOKIE_NAME, sessionId, SESSION_COOKIE_OPTIONS);
  return response;
}
