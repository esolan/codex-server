import { NextRequest, NextResponse } from "next/server";

import { assertAppRequestAuthorized } from "@/lib/codex/auth";
import { getCodexService } from "@/lib/codex/service";
import { CodexApiError } from "@/lib/codex/errors";
import { applySessionCookie, getOrCreateSessionId } from "@/lib/codex/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    assertAppRequestAuthorized(request);
    const { sessionId, isNewSession } = getOrCreateSessionId(request);
    const result = await getCodexService().listThreads(sessionId);
    const response = NextResponse.json({
      ok: true,
      ...result,
    });

    return isNewSession ? applySessionCookie(response, sessionId) : response;
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to list Codex threads.";
    const status = error instanceof CodexApiError ? error.status : 500;
    return NextResponse.json({ ok: false, error: message }, { status });
  }
}
