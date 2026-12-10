import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET() {
  const base = process.env.N8N_BASE_URL?.replace(/\/+$/, "");
  const key = process.env.N8N_API_KEY;
  if (!base || !key) {
    return NextResponse.json({ connected: false, status: !base ? "missing_base_url" : "missing_api_key", workflows: [] }, { status: 503 });
  }
  try {
    const response = await fetch(`${base}/api/v1/workflows?limit=100`, {
      headers: { "X-N8N-API-KEY": key, Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(12000)
    });
    if (!response.ok) {
      return NextResponse.json({ connected: false, status: response.status === 401 || response.status === 403 ? "invalid_credentials" : "upstream_error", workflows: [] }, { status: 502 });
    }
    const payload = await response.json();
    const workflows = Array.isArray(payload.data) ? payload.data.map((wf: any) => ({
      id: String(wf.id),
      name: String(wf.name || "Workflow sem nome"),
      active: Boolean(wf.active),
      updatedAt: wf.updatedAt || null,
      createdAt: wf.createdAt || null,
      tags: Array.isArray(wf.tags) ? wf.tags.map((tag: any) => tag.name).filter(Boolean) : []
    })) : [];
    return NextResponse.json({ connected: true, status: "connected", workflows, count: workflows.length, checkedAt: new Date().toISOString() }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ connected: false, status: "unreachable", workflows: [] }, { status: 502 });
  }
}
