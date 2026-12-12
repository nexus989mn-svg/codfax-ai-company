import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { reset } from './support/env';
import { closePool } from '../src/db/pool';
import { execute, health, zapExists } from '../src/core/integrations';
import { foneBR } from '../src/core/phone';
import { limpo, paraZap } from '../src/core/texto';

// Evolution de mentira no formato da instância que está rodando (Executor de Leads V4).
const enviados: string[] = [];
const srv = http.createServer((req, res) => {
  const ok = (b: unknown) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(b)); };
  if (req.headers.apikey !== 'GLOBAL') { res.writeHead(401); return res.end('{}'); }
  if (req.url?.startsWith('/instance/fetchInstances')) return ok([{ id: '90EE82A3-B0B4-4D91-A42C-4E5104A00AD8', name: 'Executor de Leads V4', connectionStatus: 'open' }]);
  if (req.url?.startsWith('/instance/connectionState/')) return ok({ instance: { instanceName: 'Executor de Leads V4', state: 'open' } });
  if (req.url?.startsWith('/chat/whatsappNumbers/')) { let b = ''; req.on('data', (x) => { b += x; }); req.on('end', () => { const n = JSON.parse(b).numbers[0] as string; ok([{ exists: n.endsWith('7665'), jid: `${n}@s.whatsapp.net`, number: n }]); }); return; }
  if (req.url?.startsWith('/message/sendText/')) { enviados.push(decodeURIComponent(req.url.split('/').pop()!)); return ok({ key: { id: 'MSG1' } }); }
  res.writeHead(404); res.end('{}');
});
beforeAll(async () => { await reset(); await new Promise<void>((r) => srv.listen(4988, '127.0.0.1', () => r())); Object.assign(process.env, { EVOLUTION_API_BASE: 'http://127.0.0.1:4988', EVOLUTION_API_KEY: 'GLOBAL', EVOLUTION_INSTANCE: '90EE82A3-B0B4-4D91-A42C-4E5104A00AD8' }); });
afterAll(async () => { srv.close(); await closePool(); for (const k of ['EVOLUTION_API_BASE', 'EVOLUTION_API_KEY', 'EVOLUTION_INSTANCE']) delete process.env[k]; });

describe('Evolution (sem mexer na conexão)', () => {
  it('conecta e envia pela instância que está rodando', async () => {
    expect(await health('whatsapp')).toMatchObject({ authenticated: true });
    await execute('send_whatsapp', { to: '5541998877665', body: 'oi' }, 'a1'); expect(enviados.at(-1)).toBe('Executor de Leads V4');
  });
  it('confere se o número tem WhatsApp antes de entregar ao Rafael', async () => {
    expect(await zapExists('5541998877665')).toMatchObject({ exists: true }); expect(await zapExists('5541998881132')).toMatchObject({ exists: false });
  });
});

describe('número e texto', () => {
  it('separa só o número brasileiro certo', () => {
    expect(foneBR('(41) 99887-7665')).toEqual({ ok: true, numero: '5541998877665', tipo: 'celular' });
    expect(foneBR('554198877665')).toMatchObject({ ok: true, numero: '5541998877665' });
    expect(foneBR('+55 41 3333-4444')).toMatchObject({ ok: true, tipo: 'fixo' });
    for (const t of ['0800 123 4567', '4004-0001', '(20) 99999-9999', '11 9999-999', '+1 415 555 1234', '41 99887-7665 / 41 3333-4444']) expect(foneBR(t).ok, t).toBe(false);
  });
  it('tira a marcação da IA da tela e da mensagem do WhatsApp', () => {
    const ia = '### Proposta\n**Loggi** tem `5541999990000`.\n<think>pensando</think>Oi';
    expect(limpo(ia)).toBe('Proposta\nLoggi tem 5541999990000.\nOi'); expect(paraZap(ia)).toBe('Proposta\n*Loggi* tem 5541999990000.\nOi');
  });
});
