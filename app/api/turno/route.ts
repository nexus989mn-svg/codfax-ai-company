import { after } from 'next/server';
import { cloud } from '@/db/pool';
import { log } from '@/core/log';
import { runShift } from '@/core/engine';
import { clockOk, loadKeys, nudge } from '@/server/vault';
import { pending } from '@/core/engine';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;
/* Chamada pelo despertador do banco. Responde na hora e trabalha em seguida. */
export async function POST(r: Request) {
  if (!cloud() || !await clockOk(r.headers.get('authorization'), new URL(r.url).searchParams.get('k'))) return Response.json({ error: 'Não autorizado' }, { status: 401 });
  after(async () => { try { await loadKeys(true); if (await runShift() === 'feito' && await pending()) await nudge(); } catch (e) { log('error', 'turno falhou', { error: (e as Error).message }); } });
  return Response.json({ ok: true }, { status: 202 });
}
/* O cron da Vercel e alguns agendadores só sabem fazer GET. */
export const GET = POST;
