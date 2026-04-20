import { NextRequest, NextResponse } from "next/server";

import { assertAppRequestAuthorized } from "@/lib/codex/auth";
import { CodexApiError } from "@/lib/codex/errors";
import { getCodexService } from "@/lib/codex/service";
import { applySessionCookie, getOrCreateSessionId } from "@/lib/codex/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: RouteContext<"/api/codex/thread/[id]">,
) {
  const { id } = await context.params;

  try {
    assertAppRequestAuthorized(request);
    const { sessionId, isNewSession } = getOrCreateSessionId(request);
    const detail = await getCodexService().getThread(sessionId, id);
    const response = NextResponse.json({
      ok: true,
      ...detail,
    });

    return isNewSession ? applySessionCookie(response, sessionId) : response;
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to read the Codex thread.";
    const status = error instanceof CodexApiError ? error.status : 500;
    return NextResponse.json({ ok: false, error: message }, { status });
  }
}
