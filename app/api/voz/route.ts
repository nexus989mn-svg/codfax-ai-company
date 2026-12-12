import { type NextRequest } from 'next/server';
import { z } from 'zod';
import { body, handle, me, sameOrigin } from '@/server/http';
import { HttpError } from '@/server/auth';
import { motivo, speak, VOZES } from '@/server/voz';
import { one, tenant } from '@/db/pool';
import { notify } from '@/core/log';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;
const In = z.object({ who: z.enum(Object.keys(VOZES) as [keyof typeof VOZES]), text: z.string().trim().min(1).max(1200) });
/** 204 quando não há voz configurada: a tela usa a voz do navegador. */
export const POST = (r: NextRequest) => handle(async () => {
  sameOrigin(r); const s = await me(); if (s.rank < 2) throw new HttpError(403, 'Seu acesso não permite esta ação');
  const p = In.safeParse(await body(r)); if (!p.success) throw new HttpError(400, 'Pedido inválido');
  const a = await speak(p.data.who, p.data.text); if (!a) { // avisa no sino, no máximo a cada 6 horas, por que a voz caiu para a do navegador
    const m = motivo; await tenant(s.companyId, async (c) => { if (!await one(c, `select 1 from notifications where title='A voz da Luna não veio do seu gateway' and at > now()-interval '6 hours'`)) await notify(c, s.companyId, 'warn', 'A voz da Luna não veio do seu gateway', `${m || 'Sem detalhe'}. Enquanto isso ela usa a voz do navegador.`, '/chaves'); }).catch(() => undefined);
    return new Response(null, { status: 204 });
  }
  return new Response(a.body, { headers: { 'content-type': a.type, 'cache-control': 'no-store' } });
}, true);
