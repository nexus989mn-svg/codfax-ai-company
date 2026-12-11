import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { one, system, tenant } from '@/db/pool';
import { confirmCharge } from '@/core/charges';
import { securityEvent } from '@/core/security';
import { loadKeys } from '@/server/vault';
export const dynamic = 'force-dynamic';
/* Aviso de pagamento vindo do seu banco ou do n8n. Exige assinatura, horário recente e valor exato. */
export async function POST(r: Request) {
  await loadKeys();
  const secret = process.env.PIX_WEBHOOK_SECRET; if (!secret || secret.length < 24) return Response.json({ error: 'Confirmação automática desligada' }, { status: 503 });
  const ts = r.headers.get('x-codfax-timestamp') ?? ''; const raw = (await r.text()).slice(0, 5000); const want = Buffer.from(`sha256=${createHmac('sha256', secret).update(`${ts}.${raw}`).digest('hex')}`); const got = Buffer.from(r.headers.get('x-codfax-signature') ?? '');
  if (got.length !== want.length || !timingSafeEqual(got, want) || !(Math.abs(Date.now() / 1000 - Number(ts)) < 300)) await system((c) => securityEvent(c, null, 'bad_signature', 'pix'));
  if (got.length !== want.length || !timingSafeEqual(got, want) || !(Math.abs(Date.now() / 1000 - Number(ts)) < 300)) return Response.json({ error: 'Assinatura inválida' }, { status: 401 });
  let j: unknown; try { j = JSON.parse(raw); } catch { j = null; } const p = z.object({ txid: z.string().max(40), amount_cents: z.number().int().positive() }).safeParse(j); if (!p.success) return Response.json({ error: 'Dados inválidos' }, { status: 400 });
  const ch = await system((c) => one(c, 'select id,company_id,amount_cents,status from charges where txid=$1', [p.data.txid])); if (!ch) return Response.json({ error: 'Cobrança não encontrada' }, { status: 404 });
  if (ch.amount_cents !== p.data.amount_cents) return Response.json({ error: 'Valor diferente da cobrança' }, { status: 409 });
  if (ch.status === 'cancelled') return Response.json({ error: 'Cobrança cancelada: confira manualmente' }, { status: 409 });
  return Response.json({ confirmed: await tenant(ch.company_id, (c) => confirmCharge(c, ch, 'webhook:pix')) || ch.status === 'paid' });
}
