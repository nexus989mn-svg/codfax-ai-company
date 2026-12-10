import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET() {
  const base = process.env.N8N_BASE_URL?.replace(/\/+$/, "");
  const key = process.env.N8N_API_KEY;
  if (!base || !key) return NextResponse.json({ error: "n8n_not_configured" }, { status: 503 });

  try {
    const response = await fetch(`${base}/api/v1/workflows?limit=100`, {
      headers: { "X-N8N-API-KEY": key, Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) return NextResponse.json({ error: "n8n_upstream_error", upstreamStatus: response.status }, { status: 502 });
    const data = await response.json();
    const workflows = Array.isArray(data.data) ? data.data.map((workflow: any) => ({
      id: workflow.id,
      name: workflow.name,
      active: Boolean(workflow.active),
      updatedAt: workflow.updatedAt ?? null,
      tags: Array.isArray(workflow.tags) ? workflow.tags.map((tag: any) => tag.name).filter(Boolean) : []
    })) : [];
    return NextResponse.json({ workflows, count: workflows.length, checkedAt: new Date().toISOString() });
  } catch {
    return NextResponse.json({ error: "n8n_unreachable" }, { status: 502 });
  }
}
