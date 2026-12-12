import { cloud } from '../db/pool';
import { log } from '../core/log';
/* Fala com a voz do gateway do dono. Só a Luna e a Diana falam. O token nunca sai do servidor e o áudio passa por aqui. */
export const VOZES = { luna: 'VOICE_LUNA', diana: 'VOICE_DIANA' } as const;
const DEFAULT: Record<string, string> = { VOICE_URL: 'https://intelligent-ai-router.lovable.app/api/public/v1/audio/speech', VOICE_LUNA: '7197b571-8d1f-48c2-b79f-a7d19eef5590', VOICE_DIANA: '663b730b-71c8-4026-a450-88812905ea37' };
const env = (k: string) => process.env[k] || DEFAULT[k] || '';
export const voiceReady = () => !!process.env.VOICE_TOKEN;
const MAX = 6 * 1024 * 1024;
export let motivo = '';
/** Devolve o áudio da voz configurada, ou null; o porquê fica em `motivo` para o teste em Chaves. */
export async function speak(who: keyof typeof VOZES, text: string): Promise<{ type: string; body: ArrayBuffer } | null> {
  motivo = '';
  if (!voiceReady()) { motivo = 'Falta o token da voz em Chaves'; return null; } const url = env('VOICE_URL'); if (!/^https:\/\//.test(url) && !(!cloud() && /^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url))) { motivo = 'Endereço do gateway de voz inválido'; return null; }
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.VOICE_TOKEN}` }, body: JSON.stringify({ input: text, voice_id: env(VOZES[who]), clone: true }), signal: AbortSignal.timeout(80_000) });
    if (!r.ok) { const t = (await r.text().catch(() => '')).slice(0, 200); motivo = `O gateway de voz respondeu ${r.status}${t ? `: ${t}` : ''}`; log('warn', 'gateway de voz recusou', { status: r.status }); return null; }
    const t = r.headers.get('content-type') ?? ''; if (t.startsWith('audio/')) return { type: t, body: await small(r) };
    const j = await r.json() as Record<string, unknown>; const d = (j.data && typeof j.data === 'object' ? j.data : {}) as Record<string, unknown>;
    const b64 = [j.audio, j.audio_base64, d.audio, d.audio_base64].find((x): x is string => typeof x === 'string' && x.length > 100);
    if (b64) { const buf = Buffer.from(b64.replace(/^data:[^,]+,/, ''), 'base64'); if (buf.byteLength > MAX) throw new Error('áudio grande demais'); return { type: 'audio/mpeg', body: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer }; }
    const a = [j.url, j.audio_url, d.url, d.audio_url].find((x): x is string => typeof x === 'string'); if (!a || !/^https:\/\//.test(a)) { motivo = `O gateway respondeu sem o endereço do áudio (${JSON.stringify(j).slice(0, 160)})`; log('warn', 'gateway de voz sem endereço do áudio'); return null; }
    const f = await fetch(a, { signal: AbortSignal.timeout(30_000), redirect: 'follow' }); if (!f.ok) { motivo = `Não consegui baixar o áudio (${f.status})`; return null; } const ft = f.headers.get('content-type') ?? 'audio/mpeg';
    return { type: ft.startsWith('audio/') ? ft : 'audio/mpeg', body: await small(f) };
  } catch (e) { motivo = /timeout|abort/i.test((e as Error).message) ? 'O gateway de voz demorou demais para responder' : `Falha no gateway de voz: ${(e as Error).message}`; log('warn', 'gateway de voz falhou', { error: (e as Error).message }); return null; }
}
async function small(r: Response) { const n = Number(r.headers.get('content-length') ?? 0); if (n > MAX) throw new Error('áudio grande demais'); const b = await r.arrayBuffer(); if (b.byteLength > MAX) throw new Error('áudio grande demais'); return b; }
