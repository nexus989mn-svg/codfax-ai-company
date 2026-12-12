import os from 'node:os';
import { statfs } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { cloud, many, system } from '../db/pool';
import { log, notify } from './log';
/* Saúde do computador onde o motor roda. Só números e nomes de programas: nunca tela, teclado, arquivos ou navegação. Liga com MONITOR_COMPUTER=1. */
const run = promisify(execFile); let prev: { idle: number; total: number } | null = null;
const cpu = () => { const t = os.cpus().reduce((a, c) => ({ idle: a.idle + c.times.idle, total: a.total + Object.values(c.times).reduce((x, y) => x + y, 0) }), { idle: 0, total: 0 }); const p = prev; prev = t; return p && t.total > p.total ? Math.round(100 * (1 - (t.idle - p.idle) / (t.total - p.total))) : null; };
async function heavy(): Promise<{ name: string; mb: number }[]> {
  try {
    if (process.platform === 'win32') { const j = JSON.parse((await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Get-Process | Group-Object Name | ForEach-Object { [pscustomobject]@{name=$_.Name;mb=[math]::Round(($_.Group | Measure-Object WorkingSet64 -Sum).Sum/1MB)} } | Sort-Object mb -Descending | Select-Object -First 6 | ConvertTo-Json'], { timeout: 12_000, windowsHide: true })).stdout); return Array.isArray(j) ? j : [j]; }
    const m = new Map<string, number>(); for (const l of (await run('ps', ['-Ao', 'rss=,comm='], { timeout: 5000 })).stdout.trim().split('\n')) { const x = /^\s*(\d+)\s+(.+)$/.exec(l); if (x) { const n = x[2]!.split('/').pop()!; m.set(n, (m.get(n) ?? 0) + +x[1]! / 1024); } }
    return [...m].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([name, mb]) => ({ name, mb: Math.round(mb) }));
  } catch { return []; }
}
export async function sample() {
  const d = await statfs(process.cwd()); const gb = (n: number) => Math.round(n / 1e8) / 10;
  return { system: `${os.type()} ${os.release()}`, cpu: cpu(), mem: Math.round(100 * (1 - os.freemem() / os.totalmem())), mem_total_gb: gb(os.totalmem()), disk: Math.round(100 * (1 - d.bavail / d.blocks)), disk_free_gb: gb(d.bavail * d.bsize), uptime_h: Math.round(os.uptime() / 360) / 10, programs: await heavy() };
}
let hot = 0;
export async function monitor() {
  if (process.env.MONITOR_COMPUTER !== '1' || cloud()) return;
  try {
    const s = await sample(); hot = s.mem >= 93 ? hot + 1 : 0;
    await system(async (c) => {
      await c.query('insert into computer_status(host,data) values ($1,$2) on conflict (host) do update set data=$2,at=now()', [os.hostname(), s]);
      for (const co of await many(c, 'select id from companies')) { if (s.disk >= 92) await notify(c, co.id, 'warn', 'Disco quase cheio', `O computador ${os.hostname()} está com pouco espaço livre.`, '/controle'); if (hot >= 8) await notify(c, co.id, 'warn', 'Memória no limite', `O computador ${os.hostname()} está há alguns minutos quase sem memória livre.`, '/controle'); }
    });
  } catch (e) { log('warn', 'monitor do computador falhou', { error: (e as Error).message }); }
}
