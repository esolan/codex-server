import { NextRequest } from "next/server";

import { assertAppRequestAuthorized } from "@/lib/codex/auth";
import type { CodexSseEnvelope } from "@/lib/codex/remote";
import { getCodexService } from "@/lib/codex/service";
import { getSessionId } from "@/lib/codex/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const encoder = new TextEncoder();
const KEEP_ALIVE_MS = 15_000;

function formatEnvelope(envelope: CodexSseEnvelope): Uint8Array {
  return encoder.encode(`id: ${envelope.id}\ndata: ${JSON.stringify(envelope)}\n\n`);
}

function formatComment(comment: string): Uint8Array {
  return encoder.encode(`: ${comment}\n\n`);
}

export async function GET(
  request: NextRequest,
  context: RouteContext<"/api/codex/thread/[id]/stream">,
) {
  try {
    assertAppRequestAuthorized(request);
  } catch {
    return new Response("Authentication required.", { status: 401 });
  }

  const sessionId = getSessionId(request);

  if (!sessionId) {
    return new Response("Codex session is not initialized.", { status: 400 });
  }

  const { id } = await context.params;
  const service = getCodexService();
  await service.getThread(sessionId, id);

  const lastEventId = request.headers.get("last-event-id");

  let unsubscribe: (() => void) | null = null;
  let keepAlive: ReturnType<typeof setInterval> | null = null;
  let closed = false;

  const teardown = () => {
    if (closed) {
      return;
    }

    closed = true;

    if (keepAlive !== null) {
      clearInterval(keepAlive);
      keepAlive = null;
    }

    if (unsubscribe !== null) {
      unsubscribe();
      unsubscribe = null;
    }
  };

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (envelope: CodexSseEnvelope) => {
        if (closed) {
          return;
        }

        controller.enqueue(formatEnvelope(envelope));
      };

      unsubscribe = service.subscribeToThread(sessionId, id, send, lastEventId);
      controller.enqueue(formatComment("connected"));

      keepAlive = setInterval(() => {
        if (closed) {
          return;
        }

        controller.enqueue(formatComment("ping"));
      }, KEEP_ALIVE_MS);
    },
    cancel() {
      teardown();
    },
  });

  request.signal.addEventListener("abort", teardown);

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
