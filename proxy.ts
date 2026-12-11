import { NextResponse, type NextRequest } from 'next/server';
/* Fechado por padrão: sem cookie de sessão, só passam as portas listadas. A sessão em si é conferida no banco por cada rota. */
const OPEN = [/^\/entrar$/, /^\/api\/auth\/(login|setup|logout|recover)$/, /^\/api\/turno$/, /^\/api\/whatsapp$/, /^\/api\/health$/, /^\/api\/pix$/, /^\/preview\/[\w-]{32}\//, /^\/luna\/luna\.bin$/, /^\/icon\.svg$/, /^\/apple-icon\.png$/, /^\/manifest\.webmanifest$/, /^\/app-(192|512)\.png$/, /^\/codfax-logo\.jpg$/, /^\/_next\/static\//];
export function proxy(r: NextRequest) {
  const p = r.nextUrl.pathname; if (OPEN.some((x) => x.test(p)) || r.cookies.has('codfax_session')) return NextResponse.next();
  return p.startsWith('/api/') ? NextResponse.json({ error: 'Entre para continuar' }, { status: 401 }) : NextResponse.redirect(new URL('/entrar', r.url));
}
export const config = { matcher: '/:path*' };
