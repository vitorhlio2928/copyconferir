import { test } from 'node:test';
import assert from 'node:assert/strict';
import { livroCaixaAno, gerarQuotas, cpfValido } from '../src/calc.js';

// Valores do relatório "Histórico do Caixa" de referência (2022 e 2025).
// Montamos uma declaração cujas linhas a)–e) batem com o relatório e conferimos f) e g).
const dec = (renda, gastos, outros, variacao) => ({
  exercicio: 2022, ano_base: 2021, rend_tributaveis: renda, imposto_retido: 0, rend_isentos: 0, rend_exclusivos: 0,
  pagamentos_efetuados: gastos, doacoes: 0, imposto_pagar: 0, resultado_rural: 0, outros_recursos: outros,
  bens_inicio: 0, bens_fim: variacao, dividas_inicio: 0, dividas_fim: 0,
});

test('saldo e média mensal batem com o relatório de referência', () => {
  const a = livroCaixaAno(dec(280882.72, 35656.58, 1176.59, -1021445.20));
  assert.equal(a.saldo, 1267847.93);
  assert.equal(a.media_mensal, 105653.99);
  const b = livroCaixaAno(dec(542020.14, 3008660.52, 0, -3294687.52));
  assert.equal(b.saldo, 828047.14);
  assert.equal(b.media_mensal, 69003.93);
  const c = livroCaixaAno(dec(235480.76, 11412.14, 0, 260144.08));
  assert.equal(c.saldo, -36075.46);
});

test('quotas do DARF', () => {
  const q = gerarQuotas(2026, 3000, 3);
  assert.deepEqual(q.map((x) => x.vencimento), ['2026-05-29', '2026-06-30', '2026-07-31']);
  assert.equal(q.reduce((s, x) => s + x.valor, 0), 3000);
  assert.equal(gerarQuotas(2026, 90, 8).length, 1);
  assert.equal(gerarQuotas(2026, 120, 8).length, 2);
});

test('CPF', () => {
  assert.equal(cpfValido('529.982.247-25'), true);
  assert.equal(cpfValido('111.111.111-11'), false);
});
