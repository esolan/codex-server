export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return new Response(
    "Use /api/codex/thread/:id/stream for thread-scoped live updates.",
    { status: 410 },
  );
}
