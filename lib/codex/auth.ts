import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";

import type { NextRequest, NextResponse } from "next/server";

import { CodexApiError } from "./errors";

export const APP_AUTH_COOKIE_NAME = "codex-app-auth";
const APP_AUTH_COOKIE_MAX_AGE = 60 * 60 * 12;

const APP_AUTH_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
  maxAge: APP_AUTH_COOKIE_MAX_AGE,
};

function secureCompare(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);

  if (leftBuffer.length !== rightBuffer.length) {
    return false;
  }

  return timingSafeEqual(leftBuffer, rightBuffer);
}

function normalizeOptionalSecret(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : null;
}

export function getConfiguredAppAccessToken(): string | null {
  return normalizeOptionalSecret(process.env.APP_ACCESS_TOKEN);
}

export function isAppAccessProtectionEnabled(): boolean {
  return getConfiguredAppAccessToken() !== null;
}

export function isAppRequestAuthorized(request: NextRequest): boolean {
  const configuredToken = getConfiguredAppAccessToken();

  if (!configuredToken) {
    return true;
  }

  return request.cookies.get(APP_AUTH_COOKIE_NAME)?.value === "1";
}

export function assertAppRequestAuthorized(request: NextRequest): void {
  if (!isAppRequestAuthorized(request)) {
    throw new CodexApiError(401, "Authentication required.");
  }
}

export function verifyAppAccessToken(token: string): boolean {
  const configuredToken = getConfiguredAppAccessToken();

  if (!configuredToken) {
    return true;
  }

  return secureCompare(token.trim(), configuredToken);
}

export function applyAppAuthCookie(response: NextResponse): NextResponse {
  response.cookies.set(APP_AUTH_COOKIE_NAME, "1", APP_AUTH_COOKIE_OPTIONS);
  return response;
}

export function clearAppAuthCookie(response: NextResponse): NextResponse {
  response.cookies.set(APP_AUTH_COOKIE_NAME, "", {
    ...APP_AUTH_COOKIE_OPTIONS,
    maxAge: 0,
  });
  return response;
}

export function getConfiguredAgentSecret(): string | null {
  return normalizeOptionalSecret(process.env.AGENT_SECRET);
}

export function isAgentSocketAuthorized(request: IncomingMessage): boolean {
  const configuredSecret = getConfiguredAgentSecret();

  if (!configuredSecret) {
    return true;
  }

  const headerValue = request.headers["x-agent-secret"];
  const providedSecret =
    typeof headerValue === "string"
      ? headerValue
      : Array.isArray(headerValue)
        ? headerValue[0] ?? ""
        : "";

  return secureCompare(providedSecret, configuredSecret);
}
