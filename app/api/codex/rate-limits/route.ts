import { NextRequest, NextResponse } from "next/server";

import { assertAppRequestAuthorized } from "@/lib/codex/auth";
import { getCodexClient } from "@/lib/codex/client";
import { CodexApiError } from "@/lib/codex/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    assertAppRequestAuthorized(request);
    const rateLimits = await getCodexClient().getRateLimits();
    return NextResponse.json({
      ok: true,
      rateLimits,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to load rate limits.";
    const status = error instanceof CodexApiError ? error.status : 500;
    return NextResponse.json({ ok: false, error: message }, { status });
  }
}
