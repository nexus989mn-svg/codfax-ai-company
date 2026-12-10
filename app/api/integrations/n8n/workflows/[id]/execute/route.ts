import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id)) return NextResponse.json({ error: "invalid_workflow_id" }, { status: 400 });

  const base = process.env.N8N_BASE_URL?.replace(/\/+$/, "");
  const key = process.env.N8N_API_KEY;
  if (!base || !key) return NextResponse.json({ error: "n8n_not_configured" }, { status: 503 });

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  try {
    const workflowResponse = await fetch(`${base}/api/v1/workflows/${id}`, {
      headers: { "X-N8N-API-KEY": key, Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(15000)
    });
    if (!workflowResponse.ok) return NextResponse.json({ error: "workflow_not_found_or_unavailable" }, { status: workflowResponse.status === 404 ? 404 : 502 });
    const workflow = await workflowResponse.json();
    if (!workflow.active) return NextResponse.json({ error: "workflow_inactive", message: "Ative o workflow no n8n antes de executá-lo." }, { status: 409 });

    const webhook = Array.isArray(workflow.nodes) ? workflow.nodes.find((node: any) =>
      node.type === "n8n-nodes-base.webhook" && node.disabled !== true
    ) : null;
    if (!webhook) return NextResponse.json({ error: "webhook_trigger_required", message: "Este workflow não possui um gatilho Webhook ativo. Ele não pode ser disparado por esta central." }, { status: 409 });

    const path = String(webhook.parameters?.path ?? "").replace(/^\/+|\/+$/g, "");
    const method = String(webhook.parameters?.httpMethod ?? "POST").toUpperCase();
    if (!path || !["POST", "PUT", "PATCH", "GET"].includes(method)) {
      return NextResponse.json({ error: "invalid_webhook_configuration" }, { status: 409 });
    }

    const url = `${base}/webhook/${path}`;
    const init: RequestInit = {
      method,
      headers: { Accept: "application/json", ...(method === "GET" ? {} : { "Content-Type": "application/json" }) },
      cache: "no-store",
      signal: AbortSignal.timeout(30000)
    };
    if (method !== "GET") init.body = JSON.stringify(payload);
    const result = await fetch(method === "GET" ? `${url}?payload=${encodeURIComponent(JSON.stringify(payload))}` : url, init);
    const text = await result.text();
    let output: unknown = text;
    try { output = text ? JSON.parse(text) : null; } catch { /* preserve plain text response */ }
    return NextResponse.json({
      accepted: result.ok,
      workflow: { id: workflow.id, name: workflow.name },
      executionStatus: result.ok ? "triggered" : "webhook_error",
      upstreamStatus: result.status,
      result: output,
      triggeredAt: new Date().toISOString()
    }, { status: result.ok ? 200 : 502 });
  } catch {
    return NextResponse.json({ error: "n8n_unreachable" }, { status: 502 });
  }
}
