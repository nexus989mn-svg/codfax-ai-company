import { strToU8, zipSync } from 'fflate';
import { NextResponse } from 'next/server';
import { me } from '@/server/http';
import { many, tenant } from '@/db/pool';
export async function GET(_r: Request, x: { params: Promise<{ id: string }> }) {
  const s = await me().catch(() => null); const { id } = await x.params; if (!s || !/^[\da-f-]{36}$/.test(id)) return NextResponse.json({ error: 'Não encontrado' }, { status: 404 });
  const f = await tenant(s.companyId, (c) => many(c, 'select path,content,encoding from project_assets where project_id=$1', [id])); if (!f.length) return NextResponse.json({ error: 'Projeto sem arquivos' }, { status: 404 });
  return new Response(Buffer.from(zipSync(Object.fromEntries(f.map((a) => [a.path, a.encoding === 'base64' ? new Uint8Array(Buffer.from(a.content, 'base64')) : strToU8(a.content)])))), { headers: { 'content-type': 'application/zip', 'content-disposition': 'attachment; filename="projeto.zip"' } });
}
