// Sincronizador: envia ao Painel IRPF os arquivos .DEC/.REC gravados pelo programa IRPF da Receita.
// Uso (no Windows, com Node 22+):
//   set PAINEL_URL=http://servidor:3000
//   set PAINEL_TOKEN=seu-token
//   node sincronizar.mjs            -> envia uma vez
//   node sincronizar.mjs --vigiar   -> envia e repete a cada 5 minutos
//
// Pastas procuradas (as mesmas que o programa IRPF usa), nos últimos 5 exercícios:
//   <raiz>\IRPF<ano>\transmitidas\*.DEC e *.REC   (declarações entregues e recibos)
//   <raiz>\IRPF<ano>\aplicacao\dados\<CPF>\*.xml (declarações em andamento; guardadas para leitura futura)
// <raiz> padrão: C:\Arquivos de Programas RFB no Windows, ~/ProgramasRFB nos demais. Ajuste com PASTAS_IRPF.
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';

const URL_PAINEL = process.env.PAINEL_URL || 'http://localhost:3000';
const TOKEN = process.env.PAINEL_TOKEN || '';
const RAIZ = process.env.PASTAS_IRPF || (process.platform === 'win32' ? 'C:\\Arquivos de Programas RFB' : join(homedir(), 'ProgramasRFB'));
const ESTADO = join(homedir(), '.painel-irpf-sync.json');

async function listar(dir) {
  try { return await readdir(dir, { withFileTypes: true }); } catch { return []; }
}

async function encontrarArquivos() {
  const anoAtual = new Date().getFullYear();
  const anos = Array.from({ length: 5 }, (_, i) => `IRPF${anoAtual - i}`);
  const achados = [];
  for (const prog of await listar(RAIZ)) {
    if (!prog.isDirectory() || !anos.includes(prog.name.toUpperCase())) continue;
    const transm = join(RAIZ, prog.name, 'transmitidas');
    for (const f of await listar(transm)) {
      if (f.isFile() && /\.(DEC|REC)$/i.test(f.name)) achados.push({ caminho: join(transm, f.name), pasta: 'transmitidas' });
    }
    const dados = join(RAIZ, prog.name, 'aplicacao', 'dados');
    for (const cpf of await listar(dados)) {
      if (!cpf.isDirectory()) continue;
      for (const f of await listar(join(dados, cpf.name))) {
        if (f.isFile() && /\.xml$/i.test(f.name)) achados.push({ caminho: join(dados, cpf.name, f.name), pasta: 'em_andamento' });
      }
    }
  }
  // .DEC antes do .REC, para o recibo encontrar a declaração já criada
  return achados.sort((a, b) => /\.REC$/i.test(a.caminho) - /\.REC$/i.test(b.caminho));
}

async function sincronizar() {
  let estado = {};
  try { estado = JSON.parse(await readFile(ESTADO, 'utf8')); } catch {}
  const arquivos = await encontrarArquivos();
  let enviados = 0;
  for (const a of arquivos) {
    const { mtimeMs } = await stat(a.caminho);
    if (estado[a.caminho] === mtimeMs) continue; // já enviado e não mudou
    const form = new FormData();
    form.append('pasta', a.pasta);
    form.append('arquivos', new Blob([await readFile(a.caminho)]), a.caminho.split(/[\\/]/).pop());
    const r = await fetch(`${URL_PAINEL}/api/importar/dec`, { method: 'POST', body: form, headers: TOKEN ? { 'x-painel-token': TOKEN } : {} });
    const j = await r.json();
    if (!r.ok) { console.error(`Erro em ${a.caminho}: ${j.erro}`); continue; }
    console.log(`${a.caminho}: ${j[0]?.cpf ?? '?'} ${j[0]?.exercicio ?? ''} ${j[0]?.aviso ?? ''}`);
    estado[a.caminho] = mtimeMs;
    enviados++;
  }
  await writeFile(ESTADO, JSON.stringify(estado));
  console.log(`${new Date().toLocaleString('pt-BR')}: ${arquivos.length} arquivo(s) encontrados, ${enviados} enviado(s).`);
}

await sincronizar();
if (process.argv.includes('--vigiar')) setInterval(() => sincronizar().catch(console.error), 5 * 60 * 1000);
