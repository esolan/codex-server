import { NextRequest, NextResponse } from "next/server";

import { assertAppRequestAuthorized } from "@/lib/codex/auth";
import { CodexApiError } from "@/lib/codex/errors";
import { getCodexService } from "@/lib/codex/service";
import { applySessionCookie, getOrCreateSessionId } from "@/lib/codex/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type MessageRequestBody = {
  input?: string;
};

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/codex/thread/[id]/message">,
) {
  const { id } = await context.params;

  let body: MessageRequestBody;

  try {
    body = (await request.json()) as MessageRequestBody;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Request body must be valid JSON." },
      { status: 400 },
    );
  }

  if (typeof body.input !== "string") {
    return NextResponse.json(
      { ok: false, error: "The `input` field must be a string." },
      { status: 400 },
    );
  }

  try {
    assertAppRequestAuthorized(request);
    const { sessionId, isNewSession } = getOrCreateSessionId(request);
    const result = await getCodexService().sendMessage(sessionId, id, body.input);
    const response = NextResponse.json({
      ok: true,
      threadId: result.threadId,
      turnId: result.turn.id,
      turn: result.turn,
    });

    return isNewSession ? applySessionCookie(response, sessionId) : response;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to send message.";
    const status = error instanceof CodexApiError ? error.status : 500;
    return NextResponse.json({ ok: false, error: message }, { status });
  }
}
