// Teste de ponta a ponta do sincronizador: sobe o painel com um banco temporário,
// monta uma pasta do programa IRPF falsa com uma declaração FICTÍCIA, roda o
// sincronizador uma vez e confere o resultado no painel.
//
// Uso: node sync/teste-integracao.mjs [comando do sincronizador...]
//   padrão: node sync/sincronizador.cjs
//   Windows (executável): node sync/teste-integracao.mjs dist\sincronizador-irpf.exe
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { decFicticio, recFicticio, nomeArquivo, CPF_TESTE } from '../test/fixtures.js';

const comando = process.argv.length > 2 ? process.argv.slice(2) : [process.execPath, 'sync/sincronizador.cjs'];
const tmp = mkdtempSync(join(tmpdir(), 'painel-sync-'));
const PORT = 3900 + Math.floor(Math.random() * 90);
const TOKEN = 'token-de-teste';
const URL = `http://127.0.0.1:${PORT}`;

// Pasta falsa do programa IRPF
const ano = new Date().getFullYear();
const transm = join(tmp, 'rfb', `IRPF${ano}`, 'transmitidas');
const dados = join(tmp, 'rfb', `IRPF${ano}`, 'aplicacao', 'dados', CPF_TESTE);
const antigo = join(tmp, 'rfb', `IRPF${ano - 7}`, 'transmitidas'); // fora da janela de 5 anos
for (const d of [transm, dados, antigo]) mkdirSync(d, { recursive: true });
const nome = nomeArquivo({ exercicio: ano });
writeFileSync(join(transm, `${nome}.DEC`), decFicticio({ exercicio: ano }), 'latin1');
writeFileSync(join(transm, `${nome}.REC`), recFicticio(), 'latin1');
writeFileSync(join(dados, 'declaracao.xml'), '<declaracao/>');
writeFileSync(join(antigo, `${nomeArquivo({ exercicio: ano - 7 })}.DEC`), decFicticio({ exercicio: ano - 7 }), 'latin1');
const passado = new Date(Date.now() - 60_000);
for (const f of [`${nome}.DEC`, `${nome}.REC`]) utimesSync(join(transm, f), passado, passado);
utimesSync(join(dados, 'declaracao.xml'), passado, passado);

const cfgPath = join(tmp, 'app', 'sincronizador.json');
mkdirSync(join(tmp, 'app'));
// Com BOM, como o PowerShell 5 grava
writeFileSync(cfgPath, '﻿' + JSON.stringify({ url: URL, token: TOKEN, pastaIrpf: join(tmp, 'rfb'), intervaloSegundos: 60, anos: 5 }));

const servidor = spawn(process.execPath, ['--no-warnings', 'server.js'], {
  env: { ...process.env, PORT: String(PORT), PAINEL_DB: join(tmp, 'painel.db'), PAINEL_TOKEN: TOKEN },
  stdio: 'inherit',
});
const fim = (codigo) => { servidor.kill(); try { rmSync(tmp, { recursive: true, force: true }); } catch {} process.exit(codigo); };

try {
  for (let i = 0; ; i++) {
    try { await fetch(`${URL}/api/sincronizadores`); break; } catch { if (i > 50) throw new Error('painel não subiu'); await new Promise((r) => setTimeout(r, 200)); }
  }
  const rodar = (...args) => {
    const r = spawnSync(comando[0], [...comando.slice(1), ...args, '--config', cfgPath], { encoding: 'utf8', timeout: 60_000 });
    process.stdout.write(r.stdout || ''); process.stderr.write(r.stderr || '');
    return r.status;
  };

  assert.equal(rodar('--testar'), 0, '--testar deveria conectar');
  assert.equal(rodar('--uma-vez'), 0, 'primeira sincronização deveria terminar sem erro');

  const clientes = await (await fetch(`${URL}/api/clientes?q=${CPF_TESTE}`)).json();
  assert.equal(clientes.length, 1, 'cliente da declaração fictícia deveria existir');
  const cli = await (await fetch(`${URL}/api/clientes/${clientes[0].id}`)).json();
  assert.deepEqual(cli.declaracoes.map((d) => d.exercicio), [ano], 'só a declaração dentro dos 5 anos deveria entrar');
  const d = cli.declaracoes[0];
  assert.equal(d.status, 'transmitida');
  assert.equal(d.data_transmissao, '2026-05-14 14:14:04');
  assert.equal(d.rend_tributaveis, 150000);

  const sincs = await (await fetch(`${URL}/api/sincronizadores`)).json();
  assert.equal(sincs.length, 1);
  assert.equal(sincs[0].online, 1);
  assert.equal(sincs[0].arquivos, 3);
  assert.equal(sincs[0].enviados_total, 3);

  // Segunda execução: nada mudou, nada é reenviado
  assert.equal(rodar('--uma-vez'), 0);
  const sincs2 = await (await fetch(`${URL}/api/sincronizadores`)).json();
  assert.equal(sincs2[0].enviados_total, 3, 'arquivos sem mudança não deveriam ser reenviados');

  // Token errado: falha com mensagem clara
  const cfg = JSON.parse(readFileSync(cfgPath, 'utf8').replace(/^﻿/, ''));
  writeFileSync(cfgPath, JSON.stringify({ ...cfg, token: 'errado' }));
  assert.equal(rodar('--testar'), 1, 'token errado deveria falhar');

  console.log('\nTESTE DE INTEGRAÇÃO OK');
  fim(0);
} catch (e) {
  console.error('\nTESTE DE INTEGRAÇÃO FALHOU:', e.message);
  fim(1);
}
