// Sincronizador do Painel IRPF
// Envia ao painel as declarações gravadas pelo programa IRPF da Receita Federal.
//
// Pastas monitoradas, para cada um dos últimos N exercícios (padrão 5):
//   <pastaIrpf>\IRPF<ano>\transmitidas\*.DEC e *.REC     declarações entregues e recibos
//   <pastaIrpf>\IRPF<ano>\aplicacao\dados\<CPF>\*.xml     declarações em andamento
//
// Uso:
//   sincronizador-irpf.exe              roda continuamente (verifica a cada intervaloSegundos)
//   sincronizador-irpf.exe --uma-vez    faz uma verificação e sai
//   sincronizador-irpf.exe --testar     testa a conexão com o painel
//   sincronizador-irpf.exe --config C:\caminho\sincronizador.json
//
// Configuração (sincronizador.json, na mesma pasta do programa):
//   { "url": "http://servidor:3000", "token": "...", "pastaIrpf": "C:\\Arquivos de Programas RFB",
//     "intervaloSegundos": 60, "anos": 5 }
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const VERSAO = '1.0.0';
const MAX_LOG = 1024 * 1024; // 1 MB, depois rotaciona
const ESPERA_ESCRITA_MS = 5000; // ignora arquivos alterados há menos de 5 s (ainda sendo gravados)

function ehExecutavel() {
  try { return require('node:sea').isSea(); } catch { return false; }
}

function pastaPadraoIrpf() {
  return process.platform === 'win32' ? 'C:\\Arquivos de Programas RFB' : path.join(os.homedir(), 'ProgramasRFB');
}

function carregarConfig(caminho) {
  let cfg = {};
  if (fs.existsSync(caminho)) {
    // PowerShell 5 grava UTF-8 com BOM; removemos antes de interpretar
    cfg = JSON.parse(fs.readFileSync(caminho, 'utf8').replace(/^\uFEFF/, ''));
  }
  return {
    url: String(cfg.url || process.env.PAINEL_URL || '').trim().replace(/\/+$/, ''),
    token: String(cfg.token || process.env.PAINEL_TOKEN || ''),
    pastaIrpf: cfg.pastaIrpf || process.env.PASTAS_IRPF || pastaPadraoIrpf(),
    intervaloSegundos: Math.max(15, Number(cfg.intervaloSegundos) || 60),
    anos: Math.min(10, Math.max(1, Number(cfg.anos) || 5)),
  };
}

// ---------- Registro (log) ----------

function criarLog(arquivo, { console: noConsole = true } = {}) {
  return (msg) => {
    const linha = `${new Date().toLocaleString('pt-BR')}  ${msg}`;
    if (noConsole) console.log(linha);
    if (!arquivo) return;
    try {
      if (fs.existsSync(arquivo) && fs.statSync(arquivo).size > MAX_LOG) fs.renameSync(arquivo, `${arquivo}.1`);
      fs.appendFileSync(arquivo, linha + os.EOL);
    } catch { /* sem log em disco não impede a sincronização */ }
  };
}

// ---------- Estado (o que já foi enviado) ----------

function lerEstado(arquivo) {
  try { return JSON.parse(fs.readFileSync(arquivo, 'utf8')); } catch { return {}; }
}

function salvarEstado(arquivo, estado) {
  const tmp = `${arquivo}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(estado));
  fs.renameSync(tmp, arquivo);
}

// ---------- Varredura ----------

function listar(dir) {
  try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
}

/** Arquivos a monitorar, com .DEC antes de .REC (o recibo precisa da declaração já criada). */
function encontrarArquivos(raiz, anos, agora = new Date()) {
  const pastasAno = new Set(Array.from({ length: anos }, (_, i) => `IRPF${agora.getFullYear() - i}`));
  const achados = [];
  for (const prog of listar(raiz)) {
    if (!prog.isDirectory() || !pastasAno.has(prog.name.toUpperCase())) continue;
    const transm = path.join(raiz, prog.name, 'transmitidas');
    for (const f of listar(transm)) {
      if (f.isFile() && /\.(DEC|REC)$/i.test(f.name)) achados.push({ caminho: path.join(transm, f.name), pasta: 'transmitidas' });
    }
    const dados = path.join(raiz, prog.name, 'aplicacao', 'dados');
    for (const cpf of listar(dados)) {
      if (!cpf.isDirectory()) continue;
      for (const f of listar(path.join(dados, cpf.name))) {
        if (f.isFile() && /\.xml$/i.test(f.name)) achados.push({ caminho: path.join(dados, cpf.name, f.name), pasta: 'em_andamento' });
      }
    }
  }
  const ordem = (c) => (/\.DEC$/i.test(c) ? 0 : /\.xml$/i.test(c) ? 1 : 2);
  return achados.sort((a, b) => ordem(a.caminho) - ordem(b.caminho) || a.caminho.localeCompare(b.caminho));
}

/** Assinatura simples de versão do arquivo: muda quando ele é regravado. */
function assinatura(st) {
  return `${Math.trunc(st.mtimeMs)}:${st.size}`;
}

// ---------- Comunicação com o painel ----------

function cabecalhos(cfg) {
  return cfg.token ? { 'x-painel-token': cfg.token } : {};
}

class ErroConexao extends Error {}

async function chamar(cfg, rota, opcoes = {}) {
  let r;
  try {
    r = await fetch(`${cfg.url}${rota}`, { ...opcoes, headers: { ...cabecalhos(cfg), ...opcoes.headers }, signal: AbortSignal.timeout(60_000) });
  } catch (e) {
    throw new ErroConexao(`sem conexão com ${cfg.url} (${e.cause?.code || e.cause?.message || e.message})`);
  }
  let corpo = null;
  try { corpo = await r.json(); } catch { /* resposta sem JSON */ }
  if (r.status === 401) throw new ErroConexao('token recusado pelo painel (confira o token no sincronizador.json)');
  if (!r.ok) throw new Error(corpo?.erro || `HTTP ${r.status}`);
  return corpo;
}

async function enviarArquivo(cfg, arq) {
  const form = new FormData();
  form.append('pasta', arq.pasta);
  form.append('arquivos', new Blob([fs.readFileSync(arq.caminho)]), path.basename(arq.caminho));
  const r = await chamar(cfg, '/api/importar/dec', { method: 'POST', body: form });
  return Array.isArray(r) ? r[0] : r;
}

async function testarConexao(cfg) {
  await chamar(cfg, '/api/sincronizador/ping');
}

async function enviarSinal(cfg, info) {
  await chamar(cfg, '/api/sincronizador/heartbeat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ hostname: os.hostname(), versao: VERSAO, pasta: cfg.pastaIrpf, ...info }),
  });
}

// ---------- Ciclo de sincronização ----------

/**
 * Uma verificação completa: envia arquivos novos/alterados e manda o sinal de vida.
 * Retorna { arquivos, enviados, pendentes, erro }.
 */
async function ciclo(cfg, estado, log, agora = Date.now()) {
  if (!fs.existsSync(cfg.pastaIrpf)) {
    const erro = `pasta do programa IRPF não encontrada: ${cfg.pastaIrpf}`;
    log(erro);
    await enviarSinal(cfg, { arquivos: 0, enviados: 0, pendentes: 0, erro }).catch(() => {});
    return { arquivos: 0, enviados: 0, pendentes: 0, erro };
  }

  const arquivos = encontrarArquivos(cfg.pastaIrpf, cfg.anos, new Date(agora));
  let enviados = 0, pendentes = 0, erro = null;

  for (const arq of arquivos) {
    let st;
    try { st = fs.statSync(arq.caminho); } catch { continue; } // apagado durante a varredura
    if (agora - st.mtimeMs < ESPERA_ESCRITA_MS) continue; // ainda sendo gravado
    const sig = assinatura(st);
    if (estado[arq.caminho] === sig) continue;

    try {
      const r = await enviarArquivo(cfg, arq);
      estado[arq.caminho] = sig;
      enviados++;
      const quem = [r?.nome, r?.cpf && `CPF ${r.cpf}`, r?.exercicio].filter(Boolean).join(' | ');
      log(`Enviado: ${path.basename(arq.caminho)}${quem ? ` (${quem})` : ''}${r?.ok === false ? ` - ${r.aviso}` : ''}`);
    } catch (e) {
      if (e instanceof ErroConexao) { erro = e.message; break; } // painel fora do ar: tenta no próximo ciclo
      pendentes++;
      erro = `${path.basename(arq.caminho)}: ${e.message}`;
      log(`Falha ao enviar ${arq.caminho}: ${e.message}`);
    }
  }

  if (erro && !pendentes) {
    log(`Painel indisponível: ${erro}`);
    pendentes = arquivos.filter((a) => {
      try { return estado[a.caminho] !== assinatura(fs.statSync(a.caminho)); } catch { return false; }
    }).length;
  }
  try {
    await enviarSinal(cfg, { arquivos: arquivos.length, enviados, pendentes, erro });
  } catch (e) {
    if (!erro) log(`Não foi possível avisar o painel: ${e.message}`);
  }
  return { arquivos: arquivos.length, enviados, pendentes, erro };
}

// ---------- Instância única ----------

function obterTrava(arquivo) {
  try {
    const pid = Number(fs.readFileSync(arquivo, 'utf8'));
    if (pid && pid !== process.pid) {
      try { process.kill(pid, 0); return false; } catch { /* processo antigo já terminou */ }
    }
  } catch { /* sem trava */ }
  fs.writeFileSync(arquivo, String(process.pid));
  const liberar = () => { try { if (Number(fs.readFileSync(arquivo, 'utf8')) === process.pid) fs.unlinkSync(arquivo); } catch {} };
  process.on('exit', liberar);
  for (const sinal of ['SIGINT', 'SIGTERM']) process.on(sinal, () => process.exit(0));
  return true;
}

// ---------- Programa principal ----------

async function main(argv) {
  const arg = (nome) => { const i = argv.indexOf(nome); return i >= 0 ? argv[i + 1] : undefined; };
  if (argv.includes('--versao')) { console.log(VERSAO); return 0; }

  const pastaPrograma = ehExecutavel() ? path.dirname(process.execPath) : __dirname;
  const arqConfig = path.resolve(arg('--config') || path.join(pastaPrograma, 'sincronizador.json'));
  const pastaDados = path.dirname(arqConfig);
  const log = criarLog(path.join(pastaDados, 'sincronizador.log'));
  const cfg = carregarConfig(arqConfig);

  if (!cfg.url) {
    log(`Configuração incompleta: informe "url" em ${arqConfig}`);
    return 1;
  }
  if (argv.includes('--testar')) {
    try { await testarConexao(cfg); log(`Conexão com ${cfg.url} OK.`); return 0; } catch (e) { log(`Falha: ${e.message}`); return 1; }
  }

  const umaVez = argv.includes('--uma-vez');
  if (!umaVez && !obterTrava(path.join(pastaDados, 'sincronizador.lock'))) {
    log('O sincronizador já está em execução neste computador.');
    return 0;
  }

  const arqEstado = path.join(pastaDados, 'estado.json');
  const estado = lerEstado(arqEstado);
  log(`Sincronizador ${VERSAO} iniciado. Painel: ${cfg.url} | Pasta: ${cfg.pastaIrpf} | Últimos ${cfg.anos} exercícios`);

  for (;;) {
    let r;
    try {
      r = await ciclo(cfg, estado, log);
      salvarEstado(arqEstado, estado);
    } catch (e) {
      log(`Erro inesperado: ${e.stack || e.message}`);
    }
    if (umaVez) return r && !r.erro ? 0 : 1;
    if (r?.enviados) log(`${r.enviados} arquivo(s) enviado(s); ${r.arquivos} monitorado(s).`);
    await new Promise((ok) => setTimeout(ok, cfg.intervaloSegundos * 1000));
  }
}

module.exports = { VERSAO, carregarConfig, encontrarArquivos, ciclo, testarConexao, criarLog, main };

if (require.main === module || ehExecutavel()) {
  main(process.argv.slice(2)).then((codigo) => process.exit(codigo), (e) => { console.error(e); process.exit(1); });
}
