import { describe, expect, it } from 'vitest';
import { parecido } from '../src/server/actions';
describe('mesmo pedido em horas diferentes', () => {
  it('junta pedidos iguais', () => {
    expect(parecido('Luna, procura clientes barbearia em Campinas e manda mensagem', 'Procurar clientes barbearias Campinas e mandar mensagem')).toBe(true);
    expect(parecido('quero relatório de quanto gastamos hoje', 'Procurar clientes barbearias Campinas')).toBe(false);
  });
});
