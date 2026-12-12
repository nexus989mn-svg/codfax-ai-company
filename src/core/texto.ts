// A IA às vezes manda marcação de Markdown (**, ###, crases) e pedaços de raciocínio. Isso não pode chegar ao cliente nem à tela.
const base = (s: string) => String(s ?? '')
  .replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/<\/?think>/gi, '')
  .replace(/\r\n?/g, '\n').replace(/[​-‍﻿]/g, '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
  .replace(/```[a-z]*\n?/gi, '').replace(/`([^`\n]*)`/g, '$1').replace(/`/g, '')
  .replace(/^\s{0,3}#{1,6}\s*/gm, '').replace(/^\s*>\s?/gm, '').replace(/^\s*[-*_]{3,}\s*$/gm, '')
  .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '$1 ($2)');
/** Texto para o WhatsApp: negrito vira *assim*, sem títulos nem crases. */
export const paraZap = (s: string) => base(s).replace(/\*\*([^*\n]+)\*\*/g, '*$1*').replace(/__([^_\n]+)__/g, '_$1_').replace(/\*{2,}/g, '').replace(/\n{3,}/g, '\n\n').trim();
/** Texto para mostrar na tela: sem marcação nenhuma. */
export const limpo = (s: string) => base(s).replace(/\*\*([^*\n]+)\*\*/g, '$1').replace(/__([^_\n]+)__/g, '$1').replace(/\*{2,}/g, '').replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
