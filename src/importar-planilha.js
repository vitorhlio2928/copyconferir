// Importa a planilha de clientes do escritório (.xlsx) para o painel.
//
// Cada aba com colunas NOME e CPF é lida; a linha de cabeçalho é localizada
// automaticamente. Abas cujo nome contém "AVULSO" marcam os clientes como avulsos.
// A coluna de senha gov.br é IGNORADA de propósito: o painel não guarda senhas.
//
// Reimportar é seguro: a planilha atualiza os campos da ficha e as empresas dos
// clientes que aparecem nela; declarações, alertas e clientes que não estão na
// planilha não são alterados.
import ExcelJS from 'exceljs';
import { db, tx } from './db.js';
import { cpfValido, onlyDigits } from './calc.js';

const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();

// Cabeçalho da planilha (normalizado) → campo do painel
const COLUNAS = {
  NOME: 'nome',
  CPF: 'cpf',
  GRUPO: 'grupo',
  EMPRESA: 'empresa',
  CNPJ: 'cnpj',
  INFORMACOES: 'informacoes',
  'HONORARIOS PAGOS': 'honorarios_pagos',
  'REGISTRO DE ATA PAGO': 'registro_ata_pago',
  'DOC RECEBIDOS': 'doc_recebidos',
  CERTIFICADO: 'certificado',
  'CERTIFICADO OU PROCURACAO': 'certificado',
  'PROCURACAO MABIT': 'procuracao_mabit',
  'PROURACAO MABIT': 'procuracao_mabit', // grafia da planilha original
  'PROCURACAO MARCEL': 'procuracao_marcel',
  'PROURACAO MARCEL': 'procuracao_marcel',
  OBS: 'obs',
  'E-MAIL': 'email',
  EMAIL: 'email',
  TELEFONE: 'telefone',
  CELULAR: 'telefone',
};
const IGNORADAS = /SENHA/; // nunca importar senhas

const CAMPOS_TEXTO = ['grupo', 'informacoes', 'honorarios_pagos', 'registro_ata_pago', 'doc_recebidos',
  'certificado', 'procuracao_mabit', 'procuracao_marcel', 'obs', 'email', 'telefone'];

/** Valor de célula do ExcelJS → texto. */
function texto(v) {
  if (v == null) return '';
  if (typeof v === 'object') {
    if (v.richText) return v.richText.map((t) => t.text).join('');
    if ('result' in v) return texto(v.result);
    if (v.text) return texto(v.text);
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    if (v.error) return '';
  }
  return String(v).trim();
}

/** SIM / NÃO / outros valores das colunas de controle, padronizados. */
function simNao(v) {
  const n = norm(v);
  if (!n || n === '#N/A') return null;
  if (n === 'SIM' || n === 'S') return 'SIM';
  if (n === 'NAO' || n === 'N') return 'NÃO';
  if (n.startsWith('TEMPORARI')) return 'TEMPORÁRIA';
  return String(v).trim();
}
const CAMPOS_SIM_NAO = new Set(['honorarios_pagos', 'registro_ata_pago', 'doc_recebidos', 'procuracao_mabit', 'procuracao_marcel']);

function lerAbas(workbook) {
  const linhas = [];
  const abasIgnoradas = [];
  workbook.eachSheet((ws) => {
    // Cabeçalho: primeira linha (até a 10ª) que tenha NOME e CPF
    let cab = null, cabRow = 0;
    for (let r = 1; r <= Math.min(10, ws.rowCount); r++) {
      const vals = ws.getRow(r).values.map((v) => norm(texto(v)));
      if (vals.includes('NOME') && vals.includes('CPF')) { cab = vals; cabRow = r; break; }
    }
    if (!cab) { abasIgnoradas.push(ws.name); return; }
    const mapa = []; // índice da coluna → campo
    cab.forEach((h, i) => { if (h && !IGNORADAS.test(h) && COLUNAS[h]) mapa[i] = COLUNAS[h]; });
    const avulso = /AVULS/i.test(norm(ws.name));

    for (let r = cabRow + 1; r <= ws.rowCount; r++) {
      const vals = ws.getRow(r).values;
      const reg = { aba: ws.name, linha: r, tipo: avulso ? 'avulso' : 'mensal' };
      mapa.forEach((campo, i) => { if (campo) reg[campo] = texto(vals[i]); });
      if (!reg.nome && !reg.cpf) continue;
      linhas.push(reg);
    }
  });
  return { linhas, abasIgnoradas };
}

/** Junta as linhas de um mesmo CPF (pessoa com várias empresas ou nas duas abas). */
function agrupar(linhas) {
  const porCpf = new Map();
  const rejeitadas = [];
  for (const l of linhas) {
    let cpf = onlyDigits(l.cpf);
    if (cpf && cpf.length < 11) cpf = cpf.padStart(11, '0'); // Excel remove zeros à esquerda
    if (!cpf) { rejeitadas.push({ ...l, motivo: 'sem CPF' }); continue; }
    if (!cpfValido(cpf)) { rejeitadas.push({ ...l, motivo: `CPF inválido (${l.cpf})` }); continue; }
    if (!l.nome) { rejeitadas.push({ ...l, motivo: 'sem nome' }); continue; }

    const c = porCpf.get(cpf) ?? { cpf, nome: norm(l.nome), tipo: l.tipo, empresas: [], linhas: [] };
    if (l.tipo === 'mensal') c.tipo = 'mensal'; // mensal prevalece sobre avulso
    c.linhas.push(`${l.aba}:${l.linha}`);
    if (l.empresa || l.cnpj) c.empresas.push({ empresa: l.empresa?.replace(/\s+/g, ' ').trim() || null, cnpj: onlyDigits(l.cnpj) || null });
    for (const f of CAMPOS_TEXTO) {
      let v = CAMPOS_SIM_NAO.has(f) ? simNao(l[f]) : l[f]?.replace(/\s+/g, ' ').trim() || null;
      if (!v) continue;
      if (f === 'email') v = v.toLowerCase();
      if (f === 'telefone') v = onlyDigits(v) || null;
      if (!v) continue;
      // Valores diferentes em linhas repetidas são combinados (observações, grupos)
      if (!c[f]) c[f] = v;
      else if (!c[f].split(' | ').includes(v)) c[f] = CAMPOS_SIM_NAO.has(f) ? (v === 'SIM' ? 'SIM' : c[f]) : `${c[f]} | ${v}`;
    }
    porCpf.set(cpf, c);
  }
  return { clientes: [...porCpf.values()], rejeitadas };
}

/** Clientes marcados como "não faz aqui" entram como inativos. */
const inativo = (c) => /NAO FAZ AQUI/.test(norm(c.informacoes));

export async function lerPlanilha(buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const { linhas, abasIgnoradas } = lerAbas(wb);
  return { ...agrupar(linhas), totalLinhas: linhas.length, abasIgnoradas };
}

export async function importarPlanilha(buffer) {
  const { clientes, rejeitadas, totalLinhas, abasIgnoradas } = await lerPlanilha(buffer);
  let novos = 0, atualizados = 0, inativos = 0;

  tx(() => {
    const busca = db.prepare('SELECT id FROM clientes WHERE cpf = ?');
    const insere = db.prepare(`
      INSERT INTO clientes (cpf, nome, email, telefone, ativo, tipo, grupo, informacoes, procuracao_mabit, procuracao_marcel,
        certificado, registro_ata_pago, doc_recebidos, honorarios_pagos, obs, origem)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'planilha')`);
    const atualiza = db.prepare(`
      UPDATE clientes SET nome = ?, email = COALESCE(?, email), telefone = COALESCE(?, telefone), ativo = ?, tipo = ?,
        grupo = ?, informacoes = ?, procuracao_mabit = ?, procuracao_marcel = ?, certificado = ?, registro_ata_pago = ?,
        doc_recebidos = ?, honorarios_pagos = ?, obs = ?, origem = COALESCE(origem, 'planilha')
      WHERE id = ?`);
    const limpaEmpresas = db.prepare('DELETE FROM cliente_empresas WHERE cliente_id = ?');
    const insereEmpresa = db.prepare('INSERT OR IGNORE INTO cliente_empresas (cliente_id, empresa, cnpj) VALUES (?, ?, ?)');

    for (const c of clientes) {
      const ativo = inativo(c) ? 0 : 1;
      if (!ativo) inativos++;
      const campos = [c.grupo, c.informacoes, c.procuracao_mabit, c.procuracao_marcel, c.certificado,
        c.registro_ata_pago, c.doc_recebidos, c.honorarios_pagos, c.obs].map((v) => v ?? null);
      const existe = busca.get(c.cpf);
      let id;
      if (existe) {
        atualiza.run(c.nome, c.email ?? null, c.telefone ?? null, ativo, c.tipo, ...campos, existe.id);
        id = existe.id; atualizados++;
      } else {
        id = Number(insere.run(c.cpf, c.nome, c.email ?? null, c.telefone ?? null, ativo, c.tipo, ...campos).lastInsertRowid);
        novos++;
      }
      limpaEmpresas.run(id);
      for (const e of c.empresas) insereEmpresa.run(id, e.empresa, e.cnpj);
    }
  });

  return {
    linhas: totalLinhas,
    clientes: clientes.length,
    novos, atualizados, inativos,
    repetidos: clientes.filter((c) => c.linhas.length > 1).length,
    rejeitadas: rejeitadas.map((r) => ({ aba: r.aba, linha: r.linha, nome: r.nome || null, motivo: r.motivo })),
    abasIgnoradas,
  };
}
