import { cloud } from '../db/pool';
/* Adaptador da API da Anthropic. Sem chave ele falha de forma explícita: não há resposta simulada. */
export type Block = { type: string; [k: string]: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
export interface Msg { role: 'user' | 'assistant'; content: Block[] }
export interface Usage { input: number; output: number; cacheRead: number; cacheWrite: number; searches: number }
export interface Reply { content: Block[]; stop: string; usage: Usage; model: string; latency: number }
export class ConfigError extends Error { constructor(public code: string, m: string) { super(m); } }
export class TransientError extends Error { constructor(m: string, public retryAfter = 0) { super(m); } }

// US$ por milhão de tokens: entrada, saída, gravação e leitura de cache (tabela oficial, dez/2026).
const PRICES: Record<string, [number, number, number, number]> = {
  'claude-fable-5-2': [8, 40, 10, 0.2], 'claude-opus-5-5': [4, 20, 5, 0.2], 'claude-sonnet-5-5': [2, 10, 2.5, 0.1],
  'claude-haiku-5-5': [0.5, 2.5, 0.625, 0.05], // usa a faixa mais cara (>100 mil tokens) para nunca subestimar
};
const SEARCH_USD = 0.01;
/* LLM_PROVIDER=openai usa qualquer API compatível com chat/completions (Nexus AI, OpenRouter, OpenAI). */
const compat = () => process.env.LLM_PROVIDER === 'openai';
export const model = () => compat() ? process.env.OPENAI_MODEL || 'nexus-auto' : process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';
export const llmReady = () => !!(compat() ? process.env.OPENAI_API_KEY && process.env.OPENAI_CHAT_URL : process.env.ANTHROPIC_API_KEY);
export const MAX_OUT = 12000;
// na nuvem o turno acaba em 5 minutos; a resposta precisa caber nele
const limit = () => Number(process.env.LLM_TIMEOUT_MS ?? (cloud() ? 205_000 : 290_000));
function price(m: string) {
  const env = process.env.MODEL_PRICE_USD?.split(',').map(Number);
  const p = env?.length === 4 && env.every((x) => x >= 0) ? env : PRICES[m];
  if (!p) throw new ConfigError('llm_config', `Preço do modelo "${m}" desconhecido. Defina MODEL_PRICE_USD para o orçamento funcionar.`);
  return p as [number, number, number, number];
}
export function cost(m: string, u: Usage) {
  const [i, o, w, r] = price(m);
  return (u.input * i + u.output * o + u.cacheWrite * w + u.cacheRead * r) / 1e6 + u.searches * SEARCH_USD;
}
/** Teto de custo da próxima chamada, para reservar orçamento antes de gastar. */
export const worstCase = (system: string, messages: Msg[], tools: unknown[]) =>
  cost(model(), { input: 0, cacheWrite: Math.ceil(JSON.stringify([system, messages, tools]).length / 3), output: MAX_OUT, cacheRead: 0, searches: 0 });

export async function callModel(system: string, messages: Msg[], tools: unknown[], signal: AbortSignal): Promise<Reply> {
  const key = compat() ? process.env.OPENAI_API_KEY : process.env.ANTHROPIC_API_KEY;
  if (compat() && (!key || !process.env.OPENAI_CHAT_URL)) throw new ConfigError('llm_config', 'Falta a chave ou o endereço da IA. Coloque em Chaves (OPENAI_API_KEY e OPENAI_CHAT_URL no .env).');
  if (!key) throw new ConfigError('llm_config', 'Nenhuma chave de IA configurada. Coloque a chave em Chaves (ANTHROPIC_API_KEY no .env).');
  const t0 = Date.now();
  let res: Response;
  try {
    res = await (compat() ? fetch(process.env.OPENAI_CHAT_URL!, { method: 'POST', signal: AbortSignal.any([signal, AbortSignal.timeout(limit())]), headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body: JSON.stringify(toChat(system, messages, tools)) }) : fetch(`${process.env.LLM_BASE_URL || 'https://api.anthropic.com'}/v1/messages`, {
      method: 'POST', signal: AbortSignal.any([signal, AbortSignal.timeout(limit())]),
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: model(), max_tokens: MAX_OUT, system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }], messages: withCache(messages), tools }),
    }));
  } catch (e) { if (signal.aborted) throw e; throw new TransientError(`Sem resposta da IA: ${(e as Error).message}${((e as Error).cause as { code?: string })?.code ? ` (${((e as Error).cause as { code?: string }).code})` : ''}`); }
  if (!res.ok) {
    const j = await res.json().catch(() => ({})) as { error?: { message?: string } };
    const m = `IA respondeu ${res.status}: ${j.error?.message ?? 'sem detalhe'}`;
    if (res.status === 401 || res.status === 403 || res.status === 404 || /credit balance/i.test(m)) throw new ConfigError('llm_config', m);
    if (res.status === 429 || res.status >= 500) throw new TransientError(m, Number(res.headers.get('retry-after')) || 0);
    throw new Error(m);
  }
  const j = await res.json().catch(() => { throw new TransientError('Resposta da IA veio incompleta'); });
  if (compat()) return fromChat(j, Date.now() - t0);
  const u = j.usage ?? {};
  return { content: j.content, stop: j.stop_reason, model: model(), latency: Date.now() - t0,
    usage: { input: u.input_tokens ?? 0, output: u.output_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0, searches: u.server_tool_use?.web_search_requests ?? 0 } };
}
function toChat(system: string, ms: Msg[], tools: unknown[]) {
  const messages: Record<string, unknown>[] = [{ role: 'system', content: system }];
  for (const m of ms) {
    const text = m.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
    if (m.role === 'assistant') { const tc = m.content.filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id, type: 'function', function: { name: b.name, arguments: JSON.stringify(b.input) } })); messages.push({ role: 'assistant', content: text || null, ...(tc.length ? { tool_calls: tc } : {}) }); }
    else { for (const b of m.content) if (b.type === 'tool_result') messages.push({ role: 'tool', tool_call_id: b.tool_use_id, content: `${b.is_error ? 'ERRO: ' : ''}${b.content}` }); if (text) messages.push({ role: 'user', content: text }); }
  }
  return { model: model(), max_tokens: MAX_OUT, messages, tools: (tools as Block[]).filter((t) => t.input_schema).map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input_schema } })) };
}
function fromChat(j: any, latency: number): Reply { // eslint-disable-line @typescript-eslint/no-explicit-any
  const c = j.choices?.[0]; if (!c?.message) throw new TransientError('A IA devolveu uma resposta sem conteúdo');
  if (!j.usage) throw new ConfigError('llm_config', 'O provedor de IA não informa o uso de tokens, então o orçamento não pode ser controlado.');
  const content: Block[] = c.message.content ? [{ type: 'text', text: c.message.content }] : [];
  for (const t of c.message.tool_calls ?? []) { let input: unknown; try { input = JSON.parse(t.function.arguments || '{}'); } catch { input = {}; } content.push({ type: 'tool_use', id: t.id, name: t.function.name, input }); }
  const cached = j.usage.prompt_tokens_details?.cached_tokens ?? 0;
  return { content, stop: c.finish_reason === 'length' ? 'max_tokens' : c.finish_reason === 'content_filter' ? 'refusal' : 'end_turn', model: model(), latency, usage: { input: j.usage.prompt_tokens - cached, output: j.usage.completion_tokens, cacheRead: cached, cacheWrite: 0, searches: 0 } };
}
function withCache(ms: Msg[]): Msg[] {
  const last = ms.at(-1);
  if (last?.role !== 'user' || !last.content.length) return ms;
  const c = [...last.content]; c[c.length - 1] = { ...c[c.length - 1]!, cache_control: { type: 'ephemeral' } };
  return [...ms.slice(0, -1), { role: 'user', content: c }];
}
