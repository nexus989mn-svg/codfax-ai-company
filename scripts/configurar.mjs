import readline from 'node:readline';
import { randomBytes } from 'node:crypto';
import { ensureEnv, readEnv, setEnv } from './env.mjs';
ensureEnv();
const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
const lines = rl[Symbol.asyncIterator](); let hide = false; const w = rl._writeToOutput?.bind(rl); if (w) rl._writeToOutput = (s) => { if (!hide || /[\r\n]/.test(s)) w(hide ? '\r\n' : s); };
const ask = async (q, secret) => { process.stdout.write(q); hide = !!secret; const r = await lines.next(); hide = false; return (r.value ?? '').trim(); };
const key = async (k, label) => { const has = readEnv()[k]; const v = await ask(`${label}${has ? ' [já configurado, Enter mantém]' : ' [Enter pula]'}: `, true); if (v) { setEnv(k, v); console.log('  salvo'); } };
const yes = async (q) => /^s/i.test(await ask(`${q} (s/n): `));
console.log('\nCONFIGURAR A CODFAX\nAs chaves ficam só no arquivo .env deste computador. O que você colar não aparece na tela.\n');
if (await yes('Usar a Nexus AI ou outro serviço no lugar da Anthropic?')) { setEnv('LLM_PROVIDER', 'openai'); await key('OPENAI_API_KEY', 'Chave do serviço de IA'); const p = await ask('Preço por milhão de tokens em US$ (entrada,saída,0,0) [Enter mantém]: '); if (/^[\d.]+(,[\d.]+){3}$/.test(p)) setEnv('MODEL_PRICE_USD', p); else if (p) console.log('  formato inválido, não salvei'); }
else { setEnv('LLM_PROVIDER', ''); await key('ANTHROPIC_API_KEY', 'Chave da Anthropic'); }
setEnv('MONITOR_COMPUTER', await yes('Deixar a Luna acompanhar processador, memória, disco e programas pesados deste computador?') ? '1' : '');
console.log('\nn8n: use uma chave NOVA. A que apareceu no chat deve ser apagada.'); await key('N8N_API_KEY', 'Chave da API do n8n');
for (const k of ['N8N_WEBHOOK_SECRET', 'PIX_WEBHOOK_SECRET']) if (!readEnv()[k]) setEnv(k, randomBytes(32).toString('hex'));
if (await yes('\nConfigurar o WhatsApp pela Evolution API agora?')) { const b = await ask('Endereço da Evolution (https://...): '); if (b) setEnv('EVOLUTION_API_BASE', b); const i = await ask('Nome da instância: '); if (i) setEnv('EVOLUTION_INSTANCE', i); await key('EVOLUTION_API_KEY', 'Chave da Evolution'); }
if (await yes('Configurar GitHub, Vercel ou Lead Hunter agora?')) { await key('GITHUB_TOKEN', 'Token do GitHub'); await key('VERCEL_TOKEN', 'Token da Vercel'); await key('EXECUTOR_TOKEN', 'Token do Lead Hunter'); }
console.log('\nPronto. Feche o INICIAR se estiver aberto e abra de novo.\n'); rl.close();
