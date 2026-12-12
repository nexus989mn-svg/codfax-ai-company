// Números brasileiros: separa só o número, confere DDD e formato, e diz se é celular (WhatsApp) ou fixo.
const DDD = new Set([11, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 24, 27, 28, 31, 32, 33, 34, 35, 37, 38, 41, 42, 43, 44, 45, 46, 47, 48, 49, 51, 53, 54, 55, 61, 62, 63, 64, 65, 66, 67, 68, 69, 71, 73, 74, 75, 77, 79, 81, 82, 83, 84, 85, 86, 87, 88, 89, 91, 92, 93, 94, 95, 96, 97, 98, 99]);

export type Fone = { ok: true; numero: string; tipo: 'celular' | 'fixo' } | { ok: false; motivo: string };

/** Recebe o texto como veio da página ("(41) 99887-7665", "+55 41 3333-4444", "0800...") e devolve 55 + DDD + número. */
export function foneBR(bruto: string): Fone {
  const t = bruto.trim();
  if (/^\+(?!55)\d/.test(t.replace(/\s/g, ''))) return { ok: false, motivo: 'número de fora do Brasil' };
  let d = t.replace(/\D/g, '');
  if (/^0(300|500|800|900)/.test(d) || /^(300|500|800|900)\d/.test(d) || /^0?(4003|4004|4020|4062)/.test(d)) return { ok: false, motivo: 'número 0800/4004 de central, não é WhatsApp' };
  d = d.replace(/^0+/, '');
  if (d.length === 10 || d.length === 11) d = `55${d}`;
  else if (/^0\d{2}(\d{10,11})$/.test(t.replace(/\D/g, ''))) d = `55${t.replace(/\D/g, '').slice(3)}`; // 0 + operadora + DDD + número
  if (!d.startsWith('55') || (d.length !== 12 && d.length !== 13)) return { ok: false, motivo: 'quantidade de dígitos errada' };
  const ddd = Number(d.slice(2, 4)); const local = d.slice(4);
  if (!DDD.has(ddd)) return { ok: false, motivo: `DDD ${d.slice(2, 4)} não existe` };
  if (local.length === 9) return local[0] === '9' ? { ok: true, numero: d, tipo: 'celular' } : { ok: false, motivo: 'celular com 9 dígitos precisa começar com 9' };
  if (/^[2-5]/.test(local)) return { ok: true, numero: d, tipo: 'fixo' };
  if (/^[6-9]/.test(local)) return { ok: true, numero: `55${d.slice(2, 4)}9${local}`, tipo: 'celular' }; // celular antigo sem o 9
  return { ok: false, motivo: 'número local inválido' };
}
