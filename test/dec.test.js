import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.PAINEL_DB = join(tmpdir(), `painel-teste-${process.pid}.db`);
const { lerDec, lerRec, importarArquivoDec } = await import('../src/dec-parser.js');
const repo = await import('../src/repo.js');

// Monta uma linha de posições fixas a partir de { posição: texto }
function linha(tam, campos) {
  const a = Array(tam).fill(' ');
  for (const [pos, t] of Object.entries(campos)) [...t].forEach((c, i) => (a[Number(pos) + i] = c));
  return a.join('');
}
const v = (reais) => String(Math.round(reais * 100)).padStart(13, '0');
const CPF = '52998224725'; // CPF de teste (fictício)

const dec = [
  linha(1244, { 0: 'IRPF    20262025', 21: CPF, 39: 'FULANA DE TESTE' }),
  linha(930, { 0: `16${CPF}`, 13: 'FULANA DE TESTE', 235: 'FULANA@EXEMPLO.COM', 485: '11999990000' }),
  linha(926, {
    0: `20${CPF}`, 13: v(150000), 182: v(20000), 195: v(130000), 273: v(25000), 351: v(22000),
    364: v(0), 377: v(3000), 404: v(400000), 417: v(450000), 430: v(50000), 443: v(40000), 469: v(20000), 482: v(12000),
  }),
  linha(671, { 0: `26${CPF}`, 105: v(18000), 118: v(1000) }),
  linha(671, { 0: `26${CPF}`, 105: v(2000), 118: v(0) }),
].join('\r\n');
const NOME = `${CPF}-IRPF-A-2026-2025-ORIGI`;

test('lê identificação e totais do .DEC', () => {
  const r = lerDec(Buffer.from(dec, 'latin1'), `${NOME}.DEC`);
  assert.equal(r.cpf, CPF);
  assert.equal(r.nome, 'FULANA DE TESTE');
  assert.equal(r.email, 'fulana@exemplo.com');
  assert.equal(r.exercicio, 2026);
  assert.equal(r.ano_base, 2025);
  assert.equal(r.valores.rend_tributaveis, 150000);
  assert.equal(r.valores.imposto_pagar, 3000);
  assert.equal(r.valores.bens_fim, 450000);
  assert.equal(r.valores.dividas_inicio, 50000);
  assert.equal(r.valores.rend_isentos, 20000);
  assert.equal(r.valores.pagamentos_efetuados, 19000);
});

test('lê data de transmissão do .REC', () => {
  const rec = `HC${CPF}   1155831877\r\nRC${CPF}   14052026141404INTERNET\r\n`;
  const r = lerRec(Buffer.from(rec, 'latin1'), `${NOME}.REC`);
  assert.equal(r.cpf, CPF);
  assert.equal(r.data_transmissao, '2026-05-14 14:14:04');
});

test('importação preserva a marcação de malha fina ao reimportar', () => {
  importarArquivoDec(Buffer.from(dec, 'latin1'), `${NOME}.DEC`, 'transmitidas');
  const cli = repo.buscarClientes(CPF)[0];
  const d = repo.cliente(cli.id).declaracoes[0];
  assert.equal(d.status, 'transmitida');
  repo.marcarMalha(d.id, true, 'teste');
  importarArquivoDec(Buffer.from(dec + '\r\n', 'latin1'), `${NOME}.DEC`, 'transmitidas');
  const d2 = repo.cliente(cli.id).declaracoes[0];
  assert.equal(d2.malha, 1);
  assert.equal(d2.darfs.length, 1); // imposto a pagar gera quota
});
