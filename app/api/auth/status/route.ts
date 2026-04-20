import { NextRequest, NextResponse } from "next/server";

import {
  isAppAccessProtectionEnabled,
  isAppRequestAuthorized,
} from "@/lib/codex/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: NextRequest) {
  const protectionEnabled = isAppAccessProtectionEnabled();

  return NextResponse.json({
    ok: true,
    authenticated: isAppRequestAuthorized(request),
    protectionEnabled,
  });
}
