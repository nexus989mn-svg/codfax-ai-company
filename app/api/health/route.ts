import { one, system } from '@/db/pool';
import { alive } from '@/core/engine';
export const dynamic = 'force-dynamic';
export async function GET() {
  try { const w = await system((c) => one(c, `select count(*) as n from worker_heartbeats where beat_at>now()-${alive()}`)); return Response.json({ db: true, worker: w!.n > 0 }, { status: w!.n > 0 ? 200 : 503 }); }
  catch { return Response.json({ db: false, worker: false }, { status: 503 }); }
}
