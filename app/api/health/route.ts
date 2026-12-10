import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({
    app: "codfax-ai-company",
    status: "online",
    mode: "foundation",
    agentsRuntime: "not-connected",
    database: "not-connected",
    generatedAt: new Date().toISOString()
  });
}