import { NextRequest, NextResponse } from "next/server";

import { assertAppRequestAuthorized } from "@/lib/codex/auth";
import { CodexApiError } from "@/lib/codex/errors";
import { getCodexService } from "@/lib/codex/service";
import { applySessionCookie, getOrCreateSessionId } from "@/lib/codex/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type StopRequestBody = {
  turnId?: string;
};

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/codex/thread/[id]/stop">,
) {
  const { id } = await context.params;

  let body: StopRequestBody;

  try {
    body = (await request.json()) as StopRequestBody;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Request body must be valid JSON." },
      { status: 400 },
    );
  }

  if (typeof body.turnId !== "string" || body.turnId.trim().length === 0) {
    return NextResponse.json(
      { ok: false, error: "The `turnId` field must be a non-empty string." },
      { status: 400 },
    );
  }

  try {
    assertAppRequestAuthorized(request);
    const { sessionId, isNewSession } = getOrCreateSessionId(request);
    await getCodexService().interruptTurn(sessionId, id, body.turnId);
    const response = NextResponse.json({
      ok: true,
      threadId: id,
      turnId: body.turnId,
    });

    return isNewSession ? applySessionCookie(response, sessionId) : response;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to stop the turn.";
    const status = error instanceof CodexApiError ? error.status : 500;
    return NextResponse.json({ ok: false, error: message }, { status });
  }
}
