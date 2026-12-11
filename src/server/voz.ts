import { cloud } from '../db/pool';
import { log } from '../core/log';
/* Fala com a voz do gateway do dono. Só a Luna e a Diana falam. O token nunca sai do servidor e o áudio passa por aqui. */
export const VOZES = { luna: 'VOICE_LUNA', diana: 'VOICE_DIANA' } as const;
const DEFAULT: Record<string, string> = { VOICE_URL: 'https://intelligent-ai-router.lovable.app/api/public/v1/audio/speech', VOICE_LUNA: '7197b571-8d1f-48c2-b79f-a7d19eef5590', VOICE_DIANA: '663b730b-71c8-4026-a450-88812905ea37' };
const env = (k: string) => process.env[k] || DEFAULT[k] || '';
export const voiceReady = () => !!process.env.VOICE_TOKEN;
const MAX = 6 * 1024 * 1024;
export async function speak(who: keyof typeof VOZES, text: string): Promise<{ type: string; body: ArrayBuffer } | null> {
  if (!voiceReady()) return null; const url = env('VOICE_URL'); if (!/^https:\/\//.test(url) && !(!cloud() && /^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url))) return null;
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.VOICE_TOKEN}` }, body: JSON.stringify({ input: text, voice_id: env(VOZES[who]), clone: true, language: 'pt' }), signal: AbortSignal.timeout(60_000) });
    if (!r.ok) { log('warn', 'gateway de voz recusou', { status: r.status }); return null; }
    const t = r.headers.get('content-type') ?? ''; if (t.startsWith('audio/')) return { type: t, body: await small(r) };
    const j = await r.json() as { url?: string; audio_url?: string }; const a = j.url ?? j.audio_url; if (!a || !/^https:\/\//.test(a)) { log('warn', 'gateway de voz sem endereço do áudio'); return null; }
    const f = await fetch(a, { signal: AbortSignal.timeout(60_000), redirect: 'follow' }); if (!f.ok) return null; const ft = f.headers.get('content-type') ?? 'audio/mpeg';
    return { type: ft.startsWith('audio/') ? ft : 'audio/mpeg', body: await small(f) };
  } catch (e) { log('warn', 'gateway de voz falhou', { error: (e as Error).message }); return null; }
}
async function small(r: Response) { const n = Number(r.headers.get('content-length') ?? 0); if (n > MAX) throw new Error('áudio grande demais'); const b = await r.arrayBuffer(); if (b.byteLength > MAX) throw new Error('áudio grande demais'); return b; }
