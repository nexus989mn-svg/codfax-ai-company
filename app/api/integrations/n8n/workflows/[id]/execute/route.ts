import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id)) return NextResponse.json({ error: "invalid_workflow_id" }, { status: 400 });
  const base = process.env.N8N_BASE_URL?.replace(/\/+$/, "");
  const key = process.env.N8N_API_KEY;
  if (!base || !key) return NextResponse.json({ error: "n8n_not_configured" }, { status: 503 });

  let payload: unknown;
  try { payload = await request.json(); }
  catch { return NextResponse.json({ error: "invalid_json" }, { status: 400 }); }

  try {
    const check = await fetch(`${base}/api/v1/workflows/${id}`, {
      headers: { "X-N8N-API-KEY": key, Accept: "application/json" },
      cache: "no-store", signal: AbortSignal.timeout(12000)
    });
    if (!check.ok) return NextResponse.json({ error: "workflow_not_found_or_unavailable", upstreamStatus: check.status }, { status: check.status === 404 ? 404 : 502 });
    const workflow = await check.json();
    if (!workflow.active) return NextResponse.json({ error: "workflow_inactive", message: "Ative o workflow no n8n antes de executar." }, { status: 409 });
    const webhook = Array.isArray(workflow.nodes) ? workflow.nodes.find((node: any) => node.type === "n8n-nodes-base.webhook" && node.disabled !== true) : null;
    if (!webhook) return NextResponse.json({ error: "webhook_trigger_required", message: "O workflow precisa ter um gatilho Webhook ativo para receber tarefas do JARVIS." }, { status: 409 });
    const path = String(webhook.parameters?.path ?? "").replace(/^\/+|\/+$/g, "");
    const method = String(webhook.parameters?.httpMethod ?? "POST").toUpperCase();
    if (!path || !["POST", "PUT", "PATCH", "GET"].includes(method)) return NextResponse.json({ error: "invalid_webhook_configuration" }, { status: 409 });
    const url = `${base}/webhook/${path}`;
    const response = await fetch(method === "GET" ? `${url}?payload=${encodeURIComponent(JSON.stringify(payload))}` : url, {
      method, headers: { Accept: "application/json", ...(method === "GET" ? {} : { "Content-Type": "application/json" }) },
      ...(method === "GET" ? {} : { body: JSON.stringify(payload) }),
      cache: "no-store", signal: AbortSignal.timeout(30000)
    });
    const raw = await response.text();
    let output: unknown = raw;
    try { output = raw ? JSON.parse(raw) : null; } catch {}
    return NextResponse.json({
      accepted: response.ok,
      workflow: { id: workflow.id, name: workflow.name },
      executionStatus: response.ok ? "triggered" : "webhook_error",
      upstreamStatus: response.status, result: output, triggeredAt: new Date().toISOString()
    }, { status: response.ok ? 200 : 502 });
  } catch {
    return NextResponse.json({ error: "n8n_unreachable", message: "O servidor n8n não respondeu à chamada. Nenhuma execução foi confirmada." }, { status: 502 });
  }
}
