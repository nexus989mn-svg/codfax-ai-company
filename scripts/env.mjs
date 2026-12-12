import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import path from 'node:path';
export const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** Instalado pelo .exe: programa e dados ficam separados, então atualizar não toca na empresa. */
export const packed = existsSync(path.join(app, 'motor.mjs'));
export const home = packed ? path.resolve(app, '..', 'dados') : app;
export const file = path.join(home, '.env');
export const ensureEnv = () => { mkdirSync(home, { recursive: true }); if (existsSync(file)) return; const first = path.join(app, 'inicial.env'); copyFileSync(existsSync(first) ? first : path.join(app, '.env.example'), file); try { chmodSync(file, 0o600); } catch { /* Windows */ } };
export const readEnv = () => Object.fromEntries(Object.entries(parseEnv(readFileSync(file, 'utf8'))).filter(([, v]) => v !== ''));
export function setEnv(k, v) { if (/[\r\n"]/.test(v)) throw new Error('valor inválido'); const t = readFileSync(file, 'utf8'); const line = `${k}=${/[\s#'`]/.test(v) ? `"${v}"` : v}`; const re = new RegExp(`^${k}=.*$`, 'm'); writeFileSync(file, re.test(t) ? t.replace(re, () => line) : `${t.trimEnd()}\n${line}\n`); }
