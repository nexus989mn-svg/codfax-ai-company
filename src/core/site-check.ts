import path from 'node:path/posix';
export function checkSite(files: { path: string; content: string }[]): string[] {
  const out: string[] = []; const names = new Set(files.map((f) => f.path));
  if (!files.length) return ['O projeto não tem arquivos'];
  const pages = files.filter((f) => f.path.endsWith('.html'));
  if (!names.has('index.html')) out.push('Falta index.html na raiz');
  for (const p of pages) {
    const h = p.content; const add = (m: string) => out.push(`${p.path}: ${m}`);
    if (!/^\s*<!doctype html>/i.test(h)) add('falta <!doctype html>');
    if (!/<html[^>]+lang=/i.test(h)) add('falta lang na tag html');
    if (!/<title>[^<]+<\/title>/i.test(h)) add('falta título');
    if (!/<meta[^>]+name=["']viewport["']/i.test(h)) add('falta meta viewport');
    if (!/<meta[^>]+name=["']description["']/i.test(h)) add('falta meta description');
    const h1 = (h.match(/<h1[\s>]/gi) ?? []).length; if (h1 !== 1) add(`tem ${h1} títulos h1; deveria ter 1`);
    if (!/<main[\s>]/i.test(h)) add('falta a tag main');
    if (/lorem ipsum/i.test(h)) add('contém texto de enchimento');
    for (const m of h.matchAll(/<img\b[^>]*>/gi)) if (!/\balt=/.test(m[0])) add('imagem sem alt');
    for (const m of h.matchAll(/<(a|button)\b[^>]*>\s*<\/\1>/gi)) add(`${m[1]} vazio`);
    for (const m of h.matchAll(/\bhref=["']#["']/g)) { void m; add('link sem destino (href="#")'); }
    const ids = new Set([...h.matchAll(/\bid=["']([^"']+)["']/g)].map((m) => m[1]));
    for (const m of h.matchAll(/\b(src|href)=["']([^"']+)["']/g)) {
      const u = m[2]!;
      if (/^(https?:)?\/\//.test(u)) { if (m[1] === 'src' || /<link[^>]*$/.test(h.slice(0, m.index))) add(`depende de recurso externo: ${u}`); continue; }
      if (/^(mailto:|tel:|data:)/.test(u)) continue;
      if (u.startsWith('#')) { if (u.length > 1 && !ids.has(u.slice(1))) add(`âncora inexistente: ${u}`); continue; }
      const f = path.join(path.dirname(p.path), u.split(/[?#]/)[0]!); if (!names.has(f) && !names.has(path.join(f, 'index.html'))) add(`arquivo ausente: ${u}`);
    }
  }
  return [...new Set(out)];
}
