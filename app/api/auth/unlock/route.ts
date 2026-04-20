import { NextRequest, NextResponse } from "next/server";

import {
  applyAppAuthCookie,
  getConfiguredAppAccessToken,
  verifyAppAccessToken,
} from "@/lib/codex/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type UnlockRequestBody = {
  token?: string;
};

export async function POST(request: NextRequest) {
  const configuredToken = getConfiguredAppAccessToken();

  if (!configuredToken) {
    return NextResponse.json({
      ok: true,
      authenticated: true,
      protectionEnabled: false,
    });
  }

  let body: UnlockRequestBody;

  try {
    body = (await request.json()) as UnlockRequestBody;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Request body must be valid JSON." },
      { status: 400 },
    );
  }

  if (typeof body.token !== "string") {
    return NextResponse.json(
      { ok: false, error: "The `token` field must be a string." },
      { status: 400 },
    );
  }

  if (!verifyAppAccessToken(body.token)) {
    return NextResponse.json(
      { ok: false, error: "Invalid access token." },
      { status: 401 },
    );
  }

  return applyAppAuthCookie(
    NextResponse.json({
      ok: true,
      authenticated: true,
      protectionEnabled: true,
    }),
  );
}
