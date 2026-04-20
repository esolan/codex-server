import { NextRequest, NextResponse } from "next/server";

import { assertAppRequestAuthorized } from "@/lib/codex/auth";
import { getCodexClient } from "@/lib/codex/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  await assertAppRequestAuthorized(request);

  const status = getCodexClient().getConnectionSnapshot();

  return NextResponse.json({
    ok: true,
    agent: status,
  });
}
