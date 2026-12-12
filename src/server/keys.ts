import { chmod, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { cloud, tenant } from '../db/pool';
import { code, loadKeys, storeKeys, vaultBroken, wakeUrl, zapUrl } from './vault';
import { audit } from '../core/log';
import { ConfigError, callModel, cost, llmReady, model } from '../core/llm';
import { HttpError, type Session } from './auth';
/* Só no computador do dono: grava no .env local. A tela nunca recebe um valor de volta, apenas se existe. */
export const KEYS = ['LLM_PROVIDER', 'OPENAI_CHAT_URL', 'OPENAI_MODEL', 'OPENAI_API_KEY', 'MODEL_PRICE_USD', 'ANTHROPIC_API_KEY', 'N8N_BASE_URL', 'N8N_API_KEY', 'EVOLUTION_API_BASE', 'EVOLUTION_INSTANCE', 'EVOLUTION_API_KEY', 'EXECUTOR_LEADS_URL', 'GITHUB_TOKEN', 'VERCEL_TOKEN', 'EXECUTOR_TOKEN', 'MONITOR_COMPUTER', 'VOICE_URL', 'VOICE_TOKEN', 'VOICE_LUNA', 'VOICE_DIANA'] as const;
const PLAIN = new Set(['LLM_PROVIDER', 'OPENAI_CHAT_URL', 'OPENAI_MODEL', 'MODEL_PRICE_USD', 'N8N_BASE_URL', 'EVOLUTION_API_BASE', 'EVOLUTION_INSTANCE', 'EXECUTOR_LEADS_URL', 'MONITOR_COMPUTER', 'VOICE_URL', 'VOICE_LUNA', 'VOICE_DIANA']);
const local = () => process.env.CODFAX_LOCAL === '1' && !!process.env.CODFAX_HOME;
const owner = (s: Session) => { if (s.rank < 4) throw new HttpError(403, 'Só o proprietário vê as chaves'); };
export function keyStatus(s: Session) { owner(s); return { local: local() || (cloud() && !!code()), cloud: cloud(), broken: vaultBroken(), wake: cloud() ? wakeUrl() : null, zap: zapUrl(), ready: llmReady(), model: model(), keys: Object.fromEntries(KEYS.map((k) => [k, { set: !!process.env[k], value: PLAIN.has(k) ? process.env[k] ?? '' : undefined }])) }; }
const Schema = z.partialRecord(z.enum(KEYS), z.string().trim().max(500).regex(/^[^\r\n"]*$/, 'caractere inválido'));
export async function saveKeys(s: Session, body: unknown) {
  owner(s); const vault = cloud() && !!code(); if (!local() && !vault) throw new HttpError(403, 'Neste servidor, as chaves são definidas no arquivo .env'); const p = Schema.safeParse(body); if (!p.success) throw new HttpError(400, p.error.issues[0]!.message);
  const v = p.data; for (const k of ['OPENAI_CHAT_URL', 'N8N_BASE_URL', 'EVOLUTION_API_BASE', 'EXECUTOR_LEADS_URL', 'VOICE_URL'] as const) if (v[k] && !/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(v[k])) throw new HttpError(400, 'Endereços precisam começar com https'); if (v.MODEL_PRICE_USD && !/^\d+(\.\d+)?(,\d+(\.\d+)?){3}$/.test(v.MODEL_PRICE_USD)) throw new HttpError(400, 'Preço inválido'); for (const k of ['VOICE_LUNA', 'VOICE_DIANA'] as const) if (v[k] && !/^[\w-]{1,80}$/.test(v[k])) throw new HttpError(400, 'ID de voz inválido'); if (v.LLM_PROVIDER && v.LLM_PROVIDER !== 'openai') throw new HttpError(400, 'Provedor inválido');
  const names = Object.keys(v); if (!names.length) throw new HttpError(400, 'Nada para salvar'); await tenant(s.companyId, (c) => audit(c, s.companyId, `user:${s.email}`, 'keys_changed', names.join(', ')));
  if (vault) { await storeKeys(v as Record<string, string>); return { restarting: false }; }
  const file = path.join(process.env.CODFAX_HOME!, '.env'); let t = await readFile(file, 'utf8'); for (const [k, x] of Object.entries(v)) { const line = `${k}=${/[\s#'`]/.test(x!) ? `"${x}"` : x}`; const re = new RegExp(`^${k}=.*$`, 'm'); t = re.test(t) ? t.replace(re, () => line) : `${t.trimEnd()}\n${line}\n`; }
  const tmp = `${file}.novo`; await writeFile(tmp, t, { mode: 0o600 }); await chmod(tmp, 0o600).catch(() => {}); await rename(tmp, file); return { restarting: true };
}
/** Chamada de verdade, pequena: confirma chave, uso de ferramenta e contagem de tokens. Sem isso os agentes não trabalham. */
export async function testAi(s: Session) {
  owner(s); await loadKeys(true); const tool = { name: 'confirmar', description: 'Confirma o teste.', input_schema: { type: 'object', properties: { palavra: { type: 'string' } }, required: ['palavra'] } };
  try {
    const r = await callModel('Você testa a ligação com ferramentas. Responda somente chamando a ferramenta pedida.', [{ role: 'user', content: [{ type: 'text', text: 'Chame a ferramenta confirmar com palavra igual a "pronto".' }] }], [tool], AbortSignal.timeout(60_000)); const usd = cost(r.model, r.usage); const u = r.content.find((b) => b.type === 'tool_use' && b.name === 'confirmar');
    if (!u || typeof u.input?.palavra !== 'string') return { ok: false, detail: 'A IA respondeu, mas não usou a ferramenta. Assim os agentes não conseguem trabalhar: ela precisa aceitar "tools" e devolver "tool_calls".' }; if (!r.usage.input && !r.usage.cacheWrite) return { ok: false, detail: 'A IA usou a ferramenta, mas não informou os tokens gastos. O limite de gasto não funcionaria.' };
    const tk = r.usage.input + r.usage.output + r.usage.cacheRead + r.usage.cacheWrite; const tempo = (r.latency / 1000).toFixed(1).replace('.', ',');
    if (r.usage.input + r.usage.cacheRead + r.usage.cacheWrite > 3000) return { ok: true, detail: `Funciona, mas gasta demais: este teste tem umas 150 palavras e a IA cobrou ${tk.toLocaleString('pt-BR')} tokens. Ela está juntando um texto grande escondido em cada pedido (memória, instruções ou histórico próprio). Desligue isso na IA para os agentes, senão o limite acaba em minutos.` };
    return { ok: true, detail: `Funcionando. Respondeu em ${tempo} s, gastou ${tk.toLocaleString('pt-BR')} tokens e custou US$ ${usd.toFixed(5).replace('.', ',')}.` };
  } catch (e) { return { ok: false, detail: e instanceof ConfigError && /MODEL_PRICE/.test(e.message) ? 'Falta informar o preço da IA.' : (e as Error).message }; }
}
