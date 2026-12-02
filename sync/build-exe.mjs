// Gera o executável do sincronizador para Windows (Node.js Single Executable Application)
// e monta a pasta de distribuição com o instalador.
//
// No Windows:   node sync/build-exe.mjs
// Em outro SO:  node sync/build-exe.mjs --node-exe caminho\para\node.exe
//               (o node.exe precisa ser da MESMA versão do Node que roda este script)
//
// Saída: dist/sincronizador/ (sincronizador-irpf.exe + instalar.cmd + ...)
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { inject } from 'postject';

const i = process.argv.indexOf('--node-exe');
const nodeExe = i > 0 ? process.argv[i + 1] : process.platform === 'win32' ? process.execPath : null;
if (!nodeExe) throw new Error('Fora do Windows, informe --node-exe com o node.exe para Windows');

const DIST = 'dist/sincronizador';
rmSync('dist', { recursive: true, force: true });
mkdirSync(DIST, { recursive: true });

// 1. Blob com o script do sincronizador
writeFileSync('dist/sea-config.json', JSON.stringify({
  main: 'sync/sincronizador.cjs',
  output: 'dist/sea-prep.blob',
  disableExperimentalSEAWarning: true,
  useSnapshot: false,
  useCodeCache: false,
}));
execFileSync(process.execPath, ['--experimental-sea-config', 'dist/sea-config.json'], { stdio: 'inherit' });

// 2. Cópia do node.exe sem a assinatura digital da Node.js Foundation (ficaria inválida)
const exe = join(DIST, 'sincronizador-irpf.exe');
copyFileSync(nodeExe, exe);
if (process.platform === 'win32') {
  try {
    execFileSync('signtool', ['remove', '/s', exe], { stdio: 'inherit' });
  } catch {
    console.warn('signtool não encontrado: seguindo com a assinatura original (será invalidada).');
  }
}

// 3. Injeta o blob no executável
await inject(exe, 'NODE_SEA_BLOB', readFileSync('dist/sea-prep.blob'), {
  sentinelFuse: 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2',
});

// 4. Instalador e leia-me
for (const f of readdirSync('sync/windows')) copyFileSync(join('sync/windows', f), join(DIST, f));

console.log(`Pronto: ${DIST}`);
