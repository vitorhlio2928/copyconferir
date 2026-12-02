import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.PAINEL_DB = join(tmpdir(), `painel-teste-${process.pid}.db`);
const { lerDec, lerRec, importarArquivoDec } = await import('../src/dec-parser.js');
const repo = await import('../src/repo.js');

import { decFicticio, recFicticio, CPF_TESTE as CPF, nomeArquivo } from './fixtures.js';

const dec = decFicticio();
const NOME = nomeArquivo();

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
  const rec = recFicticio();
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
