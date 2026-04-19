import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  return NextResponse.json(
    {
      ok: false,
      error: "Use /api/codex/thread/:id/message to continue an existing desktop thread.",
    },
    { status: 410 },
  );
}
