import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ExcelJS from 'exceljs';

process.env.PAINEL_DB = join(tmpdir(), `painel-planilha-${process.pid}.db`);
const { importarPlanilha } = await import('../src/importar-planilha.js');
const { db } = await import('../src/db.js');

// Planilha FICTÍCIA no mesmo formato da do escritório (título na 1ª linha, cabeçalho na 2ª)
async function planilha() {
  const wb = new ExcelJS.Workbook();
  const m = wb.addWorksheet('CLIENTES IRPF 2027');
  m.addRow(['CLIENTES IRPF 2027']);
  m.addRow(['DECLARAÇÃO', 'RESPONSÁVEL', 'INFORMAÇÕES', 'GRUPO', 'EMPRESA', 'CNPJ', 'NOME', 'CPF', 'GOV BR SENHA', 'REGISTRO DE ATA PAGO', 'PROURAÇÃO MARCEL', 'OBS']);
  m.addRow([null, null, null, 'GRUPO A', 'EMPRESA UM LTDA', '11.222.333/0001-81', 'Fulana de Teste', '529.982.247-25', 'segredo1', 'SIM', 'sim', 'obs 1']);
  m.addRow([null, null, null, 'GRUPO A', 'EMPRESA DOIS LTDA', '11.444.777/0001-61', 'FULANA DE TESTE', 52998224725, 'segredo1', null, 'NAO', 'obs 2']);
  m.addRow([null, null, 'NÃO FAZ AQUI', 'GRUPO B', 'EMPRESA TRES', null, 'CICLANO INATIVO', 1234567890, null, null, '#N/A', null]); // CPF com zero à esquerda perdido
  m.addRow([null, null, null, null, null, null, 'CPF ERRADO', '111.111.111-11', null, null, null, null]);
  const a = wb.addWorksheet('CLIENTES AVULSOS IRPF 2027');
  a.addRow([null, 'CLIENTES AVULSOS IRPF 2027']);
  a.addRow([null, 'DECLARAÇÃO ', 'RESPONSÁVEL ', 'INFORMAÇÕES ', 'NOME ', 'CPF', 'GOV BR SENHA', 'CERTIFICADO OU PROCURAÇÃO', 'OBS']);
  a.addRow([null, null, null, 'INDICAÇÃO', 'BELTRANO AVULSO', '168.995.350-09', 'segredo2', 'PROC.MARCEL', null]);
  a.addRow([null, null, null, null, 'FULANA DE TESTE', '529.982.247-25', null, null, null]); // também está na aba de mensais
  return Buffer.from(await wb.xlsx.writeBuffer());
}

test('importa clientes, junta repetidos, separa avulsos e ignora senhas', async () => {
  const r = await importarPlanilha(await planilha());
  assert.equal(r.linhas, 6);
  assert.equal(r.clientes, 3);
  assert.equal(r.inativos, 1);
  assert.deepEqual(r.rejeitadas.map((x) => x.nome), ['CPF ERRADO']);

  const cli = (cpf) => db.prepare('SELECT * FROM clientes WHERE cpf = ?').get(cpf);
  const fulana = cli('52998224725');
  assert.equal(fulana.tipo, 'mensal'); // mensal prevalece sobre avulso
  assert.equal(fulana.procuracao_marcel, 'SIM');
  assert.equal(fulana.registro_ata_pago, 'SIM');
  assert.equal(fulana.obs, 'obs 1 | obs 2');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM cliente_empresas WHERE cliente_id = ?').get(fulana.id).n, 2);

  const ciclano = cli('01234567890');
  assert.equal(ciclano.ativo, 0);
  assert.equal(ciclano.procuracao_marcel, null);

  const beltrano = cli('16899535009');
  assert.equal(beltrano.tipo, 'avulso');
  assert.equal(beltrano.certificado, 'PROC.MARCEL');

  // Nenhuma senha em nenhuma coluna
  const tudo = JSON.stringify(db.prepare('SELECT * FROM clientes').all());
  assert.ok(!/segredo/.test(tudo));

  // Reimportar não duplica
  const r2 = await importarPlanilha(await planilha());
  assert.equal(r2.novos, 0);
  assert.equal(r2.atualizados, 3);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM clientes').get().n, 3);
});
