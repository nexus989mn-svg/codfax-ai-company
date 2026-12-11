import http from 'node:http';
import type { AddressInfo } from 'node:net';
/* Servidor de TESTE que fala o protocolo da API de IA. Só é usado por tests/; o aplicativo não tem modo simulado. */
export type Turn = { content: Record<string, unknown>[]; stop?: string; status?: number; delay?: number };
export type Brain = (req: { agent: string; messages: any[]; tools: any[]; first: string; last: any; turn: number }) => Turn; // eslint-disable-line @typescript-eslint/no-explicit-any
let n = 0;
export const tool = (name: string, input: unknown) => ({ type: 'tool_use', id: `toolu_${Date.now()}_${n++}`, name, input });
export const calls = (...c: ReturnType<typeof tool>[]): Turn => ({ content: c, stop: 'tool_use' });
export const done = (summary: string, result = summary) => calls(tool('finish', { summary, result }));
export async function modelServer(brain: Brain, port = 0) {
  const state = { brain, requests: 0, seen: [] as any[] }; // eslint-disable-line @typescript-eslint/no-explicit-any
  const s = http.createServer(async (q, r) => {
    let b = ''; for await (const d of q) b += d; const j = JSON.parse(b); state.requests++; state.seen.push(j);
    const t = state.brain({ agent: /Seu papel: ([^.]+)\./.exec(j.system[0].text)![1]!, messages: j.messages, tools: j.tools, first: j.messages[0].content[0].text, last: j.messages.at(-1), turn: j.messages.filter((m: { role: string }) => m.role === 'assistant').length });
    if (t.delay) await new Promise((x) => setTimeout(x, t.delay));
    r.writeHead(t.status ?? 200, { 'content-type': 'application/json' });
    r.end(JSON.stringify(t.status ? { error: { message: 'erro de teste' } } : { content: t.content, stop_reason: t.stop ?? 'end_turn', usage: { input_tokens: 1000, output_tokens: 200 } }));
  });
  await new Promise<void>((ok) => s.listen(port, '127.0.0.1', ok));
  return Object.assign(state, { url: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, close: () => new Promise((ok) => { s.closeAllConnections(); s.close(ok); }) });
}
