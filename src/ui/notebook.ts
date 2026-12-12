// No notebook do dono, a Luna do app também abre programas, sites e pastas pelo ajudante local (se ele estiver ligado).
const LOCAL = 'http://127.0.0.1:47811';
let codigo: string | null | undefined;
const comPrazo = (ms: number) => AbortSignal.timeout(ms);
async function pegarCodigo() {
  if (codigo !== undefined) return codigo;
  if (typeof navigator === 'undefined' || !/Windows/i.test(navigator.userAgent)) return (codigo = null);
  try { const r = await fetch(`${LOCAL}/codigo`, { signal: comPrazo(1500) }); codigo = r.ok ? ((await r.json()) as { codigo?: string }).codigo ?? null : null; } catch { codigo = null; }
  return codigo;
}
/** Devolve a fala quando o notebook fez o pedido; null quando é coisa da equipe (ou não está no notebook). */
export async function pedirNotebook(texto: string): Promise<string | null> {
  const c = await pegarCodigo(); if (!c) return null;
  try {
    const r = await fetch(`${LOCAL}/pedido`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-luna': c }, body: JSON.stringify({ texto }), signal: comPrazo(4000) });
    if (!r.ok) { codigo = undefined; return null; }
    const d = (await r.json()) as { local?: boolean; fala?: string }; return d.local ? d.fala ?? 'Feito.' : null;
  } catch { return null; }
}
/** Conta ao notebook como a Luna está, para o átomo de luz na tela acompanhar. */
export async function avisarEstado(modo: 'ouvindo' | 'pensando' | 'falando' | 'mudo' | 'off') {
  const c = await pegarCodigo(); if (!c) return;
  try { await fetch(`${LOCAL}/estado`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-luna': c }, body: JSON.stringify({ modo }), signal: comPrazo(2000) }); } catch { /* notebook sem o ajudante */ }
}
