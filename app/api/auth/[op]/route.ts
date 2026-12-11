import type { NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { z } from 'zod';
import { body, handle, ip, sameOrigin } from '@/server/http';
import { COOKIE, HttpError, login, logout, recover, setup } from '@/server/auth';
const Login = z.object({ email: z.email('E-mail inválido'), password: z.string().min(1).max(200), unlock: z.boolean().default(false) });
const Setup = z.object({ company: z.string().trim().min(1, 'Informe o nome da empresa').max(120), profile: z.string().max(6000).default(''), name: z.string().trim().min(1, 'Informe seu nome').max(80), email: z.email('E-mail inválido'), password: z.string().min(10, 'A senha precisa de pelo menos 10 caracteres').max(200), token: z.string().max(200).optional(), goal_cents: z.number().int().min(1).max(1e12).optional(), goal_days: z.number().int().min(1).max(366).optional(), daily_usd: z.number().min(0).max(1000).optional(), autopilot: z.boolean().optional() });
const Recover = z.object({ email: z.email('E-mail inválido'), token: z.string().min(1).max(200), password: z.string().min(10, 'A senha precisa de pelo menos 10 caracteres').max(200) });
export const POST = (r: NextRequest, x: { params: Promise<{ op: string }> }) => handle(async () => {
  sameOrigin(r); const { op } = await x.params; const jar = await cookies();
  if (op === 'logout') { const t = jar.get(COOKIE)?.value; if (t) await logout(t); jar.delete(COOKIE); return; }
  if (op === 'recover') { const p = Recover.safeParse(await body(r)); if (!p.success) throw new HttpError(400, p.error.issues[0]!.message); return recover({ ...p.data, from: ip(r) }); }
  const p = (op === 'setup' ? Setup : op === 'login' ? Login : null)?.safeParse(await body(r));
  if (!p) throw new HttpError(404, 'Operação desconhecida'); if (!p.success) throw new HttpError(400, p.error.issues[0]!.message);
  const token = op === 'setup' ? await setup({ ...(p.data as z.infer<typeof Setup>), from: ip(r) }) : await login(p.data.email, p.data.password, (p.data as z.infer<typeof Login>).unlock, ip(r));
  jar.set(COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: (r.headers.get('x-forwarded-proto') ?? r.nextUrl.protocol).startsWith('https'), path: '/', maxAge: 14 * 86400 });
});
