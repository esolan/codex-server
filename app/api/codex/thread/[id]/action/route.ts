import { NextRequest, NextResponse } from "next/server";

import { assertAppRequestAuthorized } from "@/lib/codex/auth";
import { CodexApiError } from "@/lib/codex/errors";
import type { CodexInteractionResponsePayload } from "@/lib/codex/remote";
import { getCodexService } from "@/lib/codex/service";
import { applySessionCookie, getOrCreateSessionId } from "@/lib/codex/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type ActionRequestBody = {
  requestId?: string;
  payload?: CodexInteractionResponsePayload;
};

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/codex/thread/[id]/action">,
) {
  const { id } = await context.params;

  let body: ActionRequestBody;

  try {
    body = (await request.json()) as ActionRequestBody;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Request body must be valid JSON." },
      { status: 400 },
    );
  }

  if (typeof body.requestId !== "string" || body.requestId.trim().length === 0) {
    return NextResponse.json(
      { ok: false, error: "The `requestId` field must be a non-empty string." },
      { status: 400 },
    );
  }

  if (!body.payload || typeof body.payload !== "object" || !("type" in body.payload)) {
    return NextResponse.json(
      { ok: false, error: "The `payload` field is required." },
      { status: 400 },
    );
  }

  try {
    assertAppRequestAuthorized(request);
    const { sessionId, isNewSession } = getOrCreateSessionId(request);
    await getCodexService().respondToInteraction(
      sessionId,
      id,
      body.requestId,
      body.payload,
    );
    const response = NextResponse.json({
      ok: true,
      threadId: id,
      requestId: body.requestId,
    });

    return isNewSession ? applySessionCookie(response, sessionId) : response;
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to respond to the Codex action.";
    const status = error instanceof CodexApiError ? error.status : 500;
    return NextResponse.json({ ok: false, error: message }, { status });
  }
}
