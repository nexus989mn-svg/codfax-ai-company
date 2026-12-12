import { cookies } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';
import { COOKIE, HttpError, session, type Session } from './auth';
import { loadKeys } from './vault';
import { log } from '../core/log';
import { cloud } from '../db/pool';
export function sameOrigin(r: NextRequest) {
  const o = r.headers.get('origin'); const host = r.headers.get('x-forwarded-host') ?? r.headers.get('host');
  if (!o || new URL(o).host !== host) throw new HttpError(403, 'Origem não permitida');
}
export async function me(): Promise<Session> { const s = await session((await cookies()).get(COOKIE)?.value); if (!s) throw new HttpError(401, 'Entre para continuar'); await loadKeys(); return s; }
/** Endereço de quem pede. Só vale na nuvem, onde a Vercel preenche e ninguém de fora falsifica. */
export const ip = (r: NextRequest) => cloud() ? (r.headers.get('x-real-ip') ?? r.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? '?') : '';
export async function handle(fn: () => Promise<unknown>, raw = false) {
  try { const v = await fn(); if (raw && v instanceof Response) return v; return NextResponse.json({ data: v ?? null }, { headers: { 'cache-control': 'no-store' } }); }
  catch (e) {
    if (e instanceof HttpError) return NextResponse.json({ error: e.message }, { status: e.status });
    log('error', 'erro na API', { error: (e as Error).message }); return NextResponse.json({ error: 'Algo falhou no servidor. Tente de novo.' }, { status: 500 });
  }
}
export const body = async (r: NextRequest) => { if (Number(r.headers.get('content-length') ?? 0) > 200_000) throw new HttpError(413, 'Conteúdo grande demais'); return r.json().catch(() => { throw new HttpError(400, 'Dados inválidos'); }); };
