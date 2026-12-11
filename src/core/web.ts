import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';

/** Verdadeiro só para endereços públicos: barra rede interna, loopback e metadados de nuvem. */
const blocked = new net.BlockList();
for (const [a, p] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) blocked.addSubnet(a, p, 'ipv4');
const v6 = new net.BlockList(); v6.addSubnet('2000::', 3, 'ipv6');
const v6bad = new net.BlockList(); for (const [a, p] of [['2001::', 32], ['2002::', 16], ['2001:db8::', 32]] as const) v6bad.addSubnet(a, p, 'ipv6');
export const isPublicIp = (ip: string) => net.isIPv4(ip) ? !blocked.check(ip, 'ipv4') : net.isIPv6(ip) ? v6.check(ip, 'ipv6') && !v6bad.check(ip, 'ipv6') : false;

function get(url: URL, MAX = 1_500_000): Promise<{ status: number; location?: string; type: string; body: Buffer }> {
  return new Promise((ok, fail) => {
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(host) && !isPublicIp(host)) return fail(new Error('Endereço de rede interna não é permitido'));
    const req = (url.protocol === 'https:' ? https : http).get(url, {
      timeout: 15_000, headers: { 'user-agent': 'CodfaxScout/1.0 (pesquisa publica)', accept: 'text/html,text/plain' },
      // a checagem acontece na própria conexão, então trocar o DNS no meio não adianta
      lookup: (h, o, cb) => dns.lookup(h, { ...o, all: true }, (e, list) => {
        if (e) return cb(e, '', 4);
        if (!list.length || list.some((x) => !isPublicIp(x.address))) return cb(new Error('Endereço de rede interna não é permitido'), '', 4);
        if (o.all) (cb as unknown as (e: null, l: dns.LookupAddress[]) => void)(null, list); else cb(null, list[0]!.address, list[0]!.family);
      }),
    }, (res) => {
      const parts: Buffer[] = []; let n = 0;
      res.on('data', (d: Buffer) => { n += d.length; if (n > MAX) req.destroy(new Error('Página grande demais')); else parts.push(d); });
      res.on('end', () => ok({ status: res.statusCode ?? 0, location: res.headers.location, type: res.headers['content-type'] ?? '', body: Buffer.concat(parts) }));
      res.on('error', fail);
    });
    const hard = setTimeout(() => req.destroy(new Error('A página demorou demais')), 25_000);
    req.on('close', () => clearTimeout(hard)); req.on('timeout', () => req.destroy(new Error('A página demorou demais'))); req.on('error', fail);
  });
}
const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export const toText = (h: string) => h.replace(/<(script|style|noscript|svg|template)[\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ')
  .replace(/<a\b[^>]*href=["']((?:mailto:|tel:|https?:)[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, '$2 ($1)')
  .replace(/<\/(p|div|li|h\d|tr|section|header|footer)>|<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ')
  .replace(/&(#x?[\da-f]+|\w+);/gi, (m, e: string) => { if (e[0] !== '#') return ENT[e.toLowerCase()] ?? m; const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : +e.slice(1); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ' '; })
  .replace(/[ \t\r\f\v ]+/g, ' ').replace(/ ?\n[\n ]*/g, '\n').trim();

async function follow(raw: string, max?: number) {
  let url = new URL(raw);
  for (let i = 0; i < 5; i++) {
    if (!/^https?:$/.test(url.protocol) || url.username || (url.port && !['80', '443'].includes(url.port))) throw new Error('Só páginas http ou https públicas');
    const r = await get(url, max);
    if (r.status >= 300 && r.status < 400 && r.location) { url = new URL(r.location, url); continue; }
    if (r.status !== 200) throw new Error(`A página respondeu ${r.status}`);
    return { url, type: r.type, body: r.body };
  }
  throw new Error('Redirecionamentos demais');
}
export async function fetchPage(raw: string) {
  const r = await follow(raw); if (!/text\/|xhtml/.test(r.type)) throw new Error(`Formato não suportado: ${r.type || 'desconhecido'}`); const h = r.body.toString('utf8');
  return { url: r.url.href, title: toText(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(h)?.[1] ?? '').slice(0, 200), text: toText(h).replaceAll('\0', '').slice(0, 40_000) };
}
/* Banco de imagens Openverse: só licenças que permitem uso comercial e adaptação. */
const FREE = ['cc0', 'pdm', 'by'];
const ov = async (path: string) => { const r = await fetch(`${process.env.OPENVERSE_URL || 'https://api.openverse.org'}/v1/images/${path}`, { headers: { accept: 'application/json', 'user-agent': 'codfax/1.0' }, signal: AbortSignal.timeout(15_000) }); if (!r.ok) throw new Error(`Banco de imagens respondeu ${r.status}`); return r.json(); };
export const findImages = async (q: string, wide: boolean) => ((await ov(`?${new URLSearchParams({ q, license: FREE.join(','), page_size: '12', ...(wide ? { aspect_ratio: 'wide' } : {}) })}`)).results ?? []).map((x: Record<string, unknown>) => ({ id: x.id, title: x.title, creator: x.creator, license: x.license, width: x.width, height: x.height, tags: (x.tags as { name: string }[] | undefined)?.slice(0, 8).map((t) => t.name) }));
export const imageType = (b: Buffer) => b.subarray(0, 3).equals(Buffer.from([255, 216, 255])) ? 'jpg' : b.subarray(1, 4).toString() === 'PNG' ? 'png' : b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP' ? 'webp' : null;
export async function getImage(id: string) {
  const m = await ov(`${encodeURIComponent(id)}/`); if (!FREE.includes(m.license)) throw new Error('A licença desta imagem não permite uso comercial');
  const r = await follow(m.url, 4_000_000); const ext = imageType(r.body); if (!ext) throw new Error('O arquivo não é uma imagem JPG, PNG ou WebP');
  return { ext, data: r.body.toString('base64'), credit: String(m.attribution ?? `${m.title} por ${m.creator} (${m.license})`), source: m.foreign_landing_url };
}
