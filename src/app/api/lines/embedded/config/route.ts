import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { getEmbeddedConfig } from "@/lib/lines/embedded-config";

export async function GET() {
  try {
    await requireRole("viewer");
    const config = getEmbeddedConfig();
    return NextResponse.json({
      enabled: config.enabled,
      appId: config.appId,
      configId: config.configId,
      graphVersion: config.graphVersion,
      missing: config.missing,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
