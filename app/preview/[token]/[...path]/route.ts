import { createHash } from 'node:crypto';
import { one, system, tenant } from '@/db/pool';
/* Sandbox do que os agentes criam: origem isolada, sem cookies e sem rede. */
const TYPES: Record<string, string> = { html: 'text/html', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', json: 'application/json', svg: 'image/svg+xml', jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', txt: 'text/plain', md: 'text/plain' };
export async function GET(_r: Request, x: { params: Promise<{ token: string; path: string[] }> }) {
  const { token, path } = await x.params; const l = await system((c) => one(c, 'select company_id,project_id from preview_links where token_hash=$1 and expires_at>now()', [createHash('sha256').update(token).digest('hex')]));
  const f = l && await tenant(l.company_id, (c) => one(c, 'select content,encoding from project_assets where project_id=$1 and path=$2', [l.project_id, path.join('/')]));
  if (!f) return new Response('Arquivo não encontrado ou link vencido', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  const bin = f.encoding === 'base64'; const type = TYPES[path.at(-1)!.split('.').pop()!] ?? 'text/plain';
  return new Response(bin ? Buffer.from(f.content, 'base64') : f.content, { headers: { 'content-type': bin ? type : `${type}; charset=utf-8`, 'cache-control': 'no-store', 'access-control-allow-origin': '*', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
    'content-security-policy': "sandbox allow-scripts; default-src 'self' 'unsafe-inline' data:; connect-src 'none'; form-action 'none'; frame-ancestors 'self'" } });
}
