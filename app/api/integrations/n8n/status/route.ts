import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET() {
  const base = process.env.N8N_BASE_URL?.replace(/\/+$/, "");
  const key = process.env.N8N_API_KEY;

  if (!base) {
    return NextResponse.json({ connected: false, status: "missing_base_url" }, { status: 503 });
  }
  if (!key) {
    return NextResponse.json({ connected: false, status: "missing_api_key" }, { status: 503 });
  }

  try {
    const response = await fetch(`${base}/api/v1/workflows?limit=1`, {
      headers: { "X-N8N-API-KEY": key, Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) {
      return NextResponse.json({
        connected: false,
        status: response.status === 401 || response.status === 403 ? "invalid_credentials" : "upstream_error",
        upstreamStatus: response.status
      }, { status: 502 });
    }
    const data = await response.json();
    return NextResponse.json({
      connected: true,
      status: "connected",
      workflowCountReturned: Array.isArray(data.data) ? data.data.length : 0,
      checkedAt: new Date().toISOString()
    });
  } catch {
    return NextResponse.json({ connected: false, status: "unreachable" }, { status: 502 });
  }
}