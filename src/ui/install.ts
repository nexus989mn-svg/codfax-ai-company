'use client';
/* O navegador avisa uma vez, cedo, que o app pode ser instalado; guardamos o aviso para o botão. */
type Ev = Event & { prompt: () => Promise<unknown> }; let ev: Ev | null = null; const subs = new Set<() => void>(); const set = (e: Ev | null) => { ev = e; subs.forEach((f) => f()); };
if (typeof window !== 'undefined') { addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); set(e as Ev); }); addEventListener('appinstalled', () => set(null)); }
export const prompt = { sub: (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; }, get: () => ev, run: async () => { const e = ev; set(null); await e?.prompt(); } };
