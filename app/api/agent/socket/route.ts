import { NextResponse } from "next/server";

import { AGENT_SOCKET_PATH } from "@/lib/codex/agent-protocol";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json(
    {
      ok: false,
      error: "Use a websocket upgrade on this endpoint.",
      path: AGENT_SOCKET_PATH,
    },
    {
      status: 426,
      headers: {
        Upgrade: "websocket",
        Connection: "Upgrade",
      },
    },
  );
}
