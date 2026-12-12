/* Pix "copia e cola" estático no padrão BR Code (EMV) do Banco Central. Só recebe: aqui não existe código que envie dinheiro. */
const f = (id: string, v: string) => { if (v.length > 99) throw new Error('Campo do Pix longo demais'); return `${id}${String(v.length).padStart(2, '0')}${v}`; };
const plain = (s: string, n: number) => s.normalize('NFD').replace(/[^\x20-\x7e]/g, '').replace(/[^\w .-]/g, '').trim().slice(0, n).trim();
export function crc16(s: string) { let c = 0xffff; for (let i = 0; i < s.length; i++) { c ^= s.charCodeAt(i) << 8; for (let k = 0; k < 8; k++) c = (c & 0x8000 ? (c << 1) ^ 0x1021 : c << 1) & 0xffff; } return c.toString(16).toUpperCase().padStart(4, '0'); }
const cpf = (d: string) => { if (!/^\d{11}$/.test(d) || /^(\d)\1+$/.test(d)) return false; for (const n of [9, 10]) { let s = 0; for (let i = 0; i < n; i++) s += +d[i]! * (n + 1 - i); if ((s * 10) % 11 % 10 !== +d[n]!) return false; } return true; };
/** Aceita a chave como as pessoas digitam e devolve no formato do Pix. Nulo se não for uma chave válida. */
export function normalizeKey(raw: string, type: string): string | null {
  const s = raw.trim(), d = s.replace(/\D/g, '');
  if (type === 'email') return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) && s.length <= 77 ? s.toLowerCase() : null;
  if (type === 'telefone') return /^(55)?\d{10,11}$/.test(d) ? `+55${d.length > 11 ? d.slice(2) : d}` : null;
  if (type === 'cpf') return cpf(d) ? d : null;
  if (type === 'cnpj') { const c = s.replace(/[.\-/\s]/g, '').toUpperCase(); return /^[A-Z\d]{12}\d{2}$/.test(c) ? c : null; }
  return /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(s) ? s.toLowerCase() : null;
}
export function pixCode(i: { key: string; name: string; city: string; cents: number; txid: string }) {
  if (!/^[A-Za-z0-9]{1,25}$/.test(i.txid)) throw new Error('Identificador de cobrança inválido');
  const s = f('00', '01') + f('26', f('00', 'br.gov.bcb.pix') + f('01', i.key)) + f('52', '0000') + f('53', '986') + f('54', (i.cents / 100).toFixed(2)) + f('58', 'BR') + f('59', plain(i.name, 25)) + f('60', plain(i.city, 15)) + f('62', f('05', i.txid)) + '6304';
  return s + crc16(s);
}
