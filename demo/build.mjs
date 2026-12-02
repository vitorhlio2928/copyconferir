// Gera uma versão estática de demonstração (sem servidor) com dados fictícios.
// Uso: node --no-warnings demo/build.mjs [pasta-de-saída]   (padrão: demo/dist)
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

const saida = resolve(process.argv[2] || 'demo/dist');
const dbTemp = join(tmpdir(), `painel-demo-${process.pid}.db`);
const env = { ...process.env, PAINEL_DB: dbTemp };

// 1. Dados fictícios num banco temporário, exportados para JSON
execFileSync(process.execPath, ['--no-warnings', 'src/seed.js'], { env, stdio: 'inherit' });
const dump = execFileSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', `
  import { db } from './src/db.js';
  const q = (s) => db.prepare(s).all();
  console.log(JSON.stringify({
    clientes: q('SELECT id, cpf, nome, email, telefone, ativo FROM clientes'),
    declaracoes: q('SELECT * FROM declaracoes'),
    darfs: q('SELECT * FROM darfs'),
  }));
`], { env, maxBuffer: 64 * 1024 * 1024 }).toString();
for (const f of [dbTemp, `${dbTemp}-wal`, `${dbTemp}-shm`]) rmSync(f, { force: true });

// 2. Página única: estilos, Chart.js (CDN), regras de cálculo, API simulada e o app
const calc = readFileSync('src/calc.js', 'utf8').replace(/^export /gm, '');
const corpo = readFileSync('public/index.html', 'utf8').match(/<body>([\s\S]*)<\/body>/)[1]
  .replace(/<script[^>]*src="\/app.js"[^>]*><\/script>/, '');
const css = readFileSync('public/styles.css', 'utf8') + `
/* Ajustes da demonstração */
html { background: var(--bg); }
.table-wrap { overflow-x: auto; }
.demo-aviso { background: #fff4d6; color: #5a4300; font-size: 12px; padding: 6px 24px; border-bottom: 1px solid #f0d58a; }
@media (max-width: 700px) {
  main, .topbar, .breadcrumb, .demo-aviso { padding-left: 16px; padding-right: 16px; }
  .tiles { grid-template-columns: 1fr 1fr; gap: 10px; }
  .total { padding: 22px 16px; }
  h2 { font-size: 18px; }
}
`;
const app = readFileSync('public/app.js', 'utf8');

const html = `<title>Painel IRPF</title>
<style>${css}</style>
${corpo.replace('<header class="topbar">', '<div class="demo-aviso">Demonstração com 60 clientes fictícios. As alterações não são salvas.</div>\n    <header class="topbar">')}
<script src="https://cdnjs.cloudflare.com/ajax/libs/Chart.js/4.4.1/chart.umd.min.js"></script>
<script>${calc}
${readFileSync('demo/mock-api.js', 'utf8')}</script>
<script type="module">${app}</script>
`;

mkdirSync(saida, { recursive: true });
writeFileSync(join(saida, 'index.html'), html);
writeFileSync(join(saida, 'data.json'), dump);
console.log(`Demonstração gerada em ${saida} (${(dump.length / 1024).toFixed(0)} KB de dados)`);
