import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  return NextResponse.json(
    {
      ok: false,
      error: "Starting new Codex threads is disabled in this remote client. Attach to an existing thread instead.",
    },
    { status: 410 },
  );
}
