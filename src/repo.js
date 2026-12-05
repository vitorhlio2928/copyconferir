import { db, tx } from './db.js';
import { onlyDigits, cpfValido, gerarQuotas, livroCaixaAno, alertasDeclaracao, darfAtrasado, hojeISO } from './calc.js';

const NUM_FIELDS = [
  'rend_tributaveis', 'rend_isentos', 'rend_exclusivos', 'imposto_devido', 'imposto_retido',
  'imposto_restituir', 'imposto_pagar', 'pagamentos_efetuados', 'doacoes', 'resultado_rural',
  'outros_recursos', 'bens_inicio', 'bens_fim', 'dividas_inicio', 'dividas_fim',
];
const STATUS = new Set(['em_andamento', 'transmitida', 'finalizada']);

export function upsertCliente({ cpf, nome, email = null, telefone = null, ativo = 1 }) {
  const c = onlyDigits(cpf);
  if (!cpfValido(c)) throw new Error(`CPF inválido: ${cpf}`);
  if (!nome?.trim()) throw new Error(`Nome obrigatório para o CPF ${cpf}`);
  db.prepare(`
    INSERT INTO clientes (cpf, nome, email, telefone, ativo) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(cpf) DO UPDATE SET
      nome = excluded.nome,
      email = COALESCE(excluded.email, clientes.email),
      telefone = COALESCE(excluded.telefone, clientes.telefone),
      ativo = excluded.ativo
  `).run(c, nome.trim().toUpperCase(), email, telefone, ativo ? 1 : 0);
  return db.prepare('SELECT * FROM clientes WHERE cpf = ?').get(c);
}

/** Grava/atualiza a declaração do exercício e recalcula as quotas (mantendo as já pagas). */
export function upsertDeclaracao(clienteId, dec, origem = 'manual') {
  const exercicio = Number(dec.exercicio);
  if (!(exercicio >= 2000 && exercicio <= 2100)) throw new Error(`Exercício inválido: ${dec.exercicio}`);
  const row = {
    cliente_id: clienteId,
    exercicio,
    ano_base: Number(dec.ano_base ?? exercicio - 1),
    retificadora: dec.retificadora ? 1 : 0,
    modelo: dec.modelo === 'simplificada' ? 'simplificada' : 'completa',
    status: STATUS.has(dec.status) ? dec.status : 'em_andamento',
    recibo: dec.recibo ?? null,
    data_transmissao: dec.data_transmissao ?? null,
    num_quotas: Number(dec.num_quotas ?? 1),
    debito_automatico: dec.debito_automatico ? 1 : 0,
    malha: dec.malha ? 1 : 0,
    malha_motivo: dec.malha_motivo ?? null,
    origem,
  };
  for (const f of NUM_FIELDS) row[f] = Number(dec[f] ?? 0) || 0;

  const cols = Object.keys(row);
  const updates = cols.filter((c) => c !== 'cliente_id' && c !== 'exercicio').map((c) => `${c} = excluded.${c}`);
  db.prepare(`
    INSERT INTO declaracoes (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})
    ON CONFLICT(cliente_id, exercicio) DO UPDATE SET ${updates.join(', ')}, atualizado_em = datetime('now')
  `).run(...cols.map((c) => row[c]));
  const d = db.prepare('SELECT * FROM declaracoes WHERE cliente_id = ? AND exercicio = ?').get(clienteId, exercicio);

  // Quotas: recalcula, preservando pagamentos já registrados (pelo número da quota).
  const pagos = new Map(
    db.prepare('SELECT quota, pago, data_pagamento FROM darfs WHERE declaracao_id = ?').all(d.id).map((q) => [q.quota, q]),
  );
  const pagosInformados = new Set((dec.quotas_pagas ?? []).map(Number));
  db.prepare('DELETE FROM darfs WHERE declaracao_id = ?').run(d.id);
  const ins = db.prepare('INSERT INTO darfs (declaracao_id, quota, vencimento, valor, pago, data_pagamento) VALUES (?, ?, ?, ?, ?, ?)');
  for (const q of gerarQuotas(exercicio, d.imposto_pagar, d.num_quotas)) {
    const ant = pagos.get(q.quota);
    const debitada = d.debito_automatico && q.vencimento <= hojeISO();
    const pago = pagosInformados.has(q.quota) || debitada ? 1 : ant?.pago ?? 0;
    ins.run(d.id, q.quota, q.vencimento, q.valor, pago, ant?.data_pagamento ?? null);
  }
  return d;
}

/** Importa { clientes: [{cpf, nome, email, declaracoes: [...] }] }. Retorna resumo. */
export function importarJson(payload, origem = 'json') {
  const lista = Array.isArray(payload) ? payload : payload?.clientes;
  if (!Array.isArray(lista)) throw new Error('JSON deve ser uma lista de clientes ou { "clientes": [...] }');
  const erros = [];
  let clientes = 0, declaracoes = 0;
  tx(() => {
    for (const [i, c] of lista.entries()) {
      try {
        const cli = upsertCliente(c);
        clientes++;
        for (const d of c.declaracoes ?? []) { upsertDeclaracao(cli.id, d, origem); declaracoes++; }
      } catch (e) {
        erros.push(`item ${i + 1}: ${e.message}`);
      }
    }
  });
  return { clientes, declaracoes, erros };
}

// ---------- Consultas ----------

export function exercicios() {
  return db.prepare('SELECT DISTINCT exercicio FROM declaracoes ORDER BY exercicio DESC').all().map((r) => r.exercicio);
}

function darfsPorDeclaracao(ids) {
  const map = new Map(ids.map((id) => [id, []]));
  if (!ids.length) return map;
  for (const q of db.prepare(`SELECT * FROM darfs WHERE declaracao_id IN (${ids.map(() => '?').join(',')}) ORDER BY quota`).all(...ids)) {
    map.get(q.declaracao_id).push(q);
  }
  return map;
}

/** Declarações de um exercício com cliente e alertas calculados. */
export function declaracoesComAlertas(exercicio) {
  const decs = db.prepare(`
    SELECT d.*, c.nome, c.cpf, c.email, c.ativo
    FROM declaracoes d JOIN clientes c ON c.id = d.cliente_id
    WHERE d.exercicio = ? ORDER BY c.nome
  `).all(exercicio);
  const darfs = darfsPorDeclaracao(decs.map((d) => d.id));
  const hoje = hojeISO();
  return decs.map((d) => ({
    ...d,
    darfs: darfs.get(d.id),
    caixa: livroCaixaAno(d),
    alertas: alertasDeclaracao(d, darfs.get(d.id), hoje),
  }));
}

export function dashboard(exercicio) {
  const anos = exercicios();
  const ex = Number(exercicio) || anos[0] || new Date().getFullYear();
  const decs = declaracoesComAlertas(ex);

  const serie = db.prepare(`
    SELECT exercicio, ROUND(SUM(imposto_restituir), 2) AS restituir, ROUND(SUM(imposto_pagar), 2) AS pagar, COUNT(*) AS qtd
    FROM declaracoes WHERE exercicio BETWEEN ? AND ? GROUP BY exercicio ORDER BY exercicio
  `).all(ex - 4, ex);
  const atual = serie.find((s) => s.exercicio === ex) ?? { restituir: 0, pagar: 0 };
  const ant = serie.find((s) => s.exercicio === ex - 1);
  const variacao = (a, b) => (b ? Math.round(((a - b) / b) * 10000) / 100 : null);

  const conta = (k) => decs.filter((d) => d.alertas[k]).length;
  return {
    exercicio: ex,
    exercicios: anos,
    serie,
    totais: {
      restituir: atual.restituir, restituir_variacao: variacao(atual.restituir, ant?.restituir),
      pagar: atual.pagar, pagar_variacao: variacao(atual.pagar, ant?.pagar),
    },
    informacoes: {
      clientes_ativos: db.prepare('SELECT COUNT(*) AS n FROM clientes WHERE ativo = 1').get().n,
      declaracoes: decs.length,
      transmitidas: decs.filter((d) => d.status === 'transmitida' || d.status === 'finalizada').length,
      finalizadas: decs.filter((d) => d.status === 'finalizada').length,
    },
    alertas: {
      saldo_negativo: conta('saldo_negativo'),
      malha_fina: conta('malha_fina'),
      darf_atraso: conta('darf_atraso'),
      irpfm: conta('irpfm'),
    },
  };
}

const ALERTA_FILTRO = {
  saldo_negativo: (d) => d.alertas.saldo_negativo,
  malha_fina: (d) => d.alertas.malha_fina,
  darf_atraso: (d) => d.alertas.darf_atraso,
  irpfm: (d) => d.alertas.irpfm,
  transmitidas: (d) => d.status !== 'em_andamento',
  finalizadas: (d) => d.status === 'finalizada',
  todas: () => true,
};

export function listaDeclaracoes(exercicio, filtro = 'todas') {
  const f = ALERTA_FILTRO[filtro];
  if (!f) throw new Error(`Filtro desconhecido: ${filtro}`);
  return declaracoesComAlertas(Number(exercicio)).filter(f).map(({ darfs, ...d }) => ({
    ...d,
    darfs_atrasados: darfs.filter((q) => darfAtrasado(q)),
  }));
}

export function buscarClientes(q = '', limite = 1000) {
  const termo = String(q).trim();
  const dig = onlyDigits(termo);
  const like = `%${termo.toUpperCase()}%`;
  return db.prepare(`
    SELECT c.*, (SELECT COUNT(*) FROM declaracoes d WHERE d.cliente_id = c.id) AS qtd_declaracoes,
           (SELECT MAX(exercicio) FROM declaracoes d WHERE d.cliente_id = c.id) AS ultimo_exercicio,
           (SELECT GROUP_CONCAT(empresa, ' | ') FROM cliente_empresas e WHERE e.cliente_id = c.id) AS empresas
    FROM clientes c
    WHERE ? = '' OR UPPER(c.nome) LIKE ? OR UPPER(COALESCE(c.email,'')) LIKE ? OR UPPER(COALESCE(c.grupo,'')) LIKE ?
       OR (? <> '' AND c.cpf LIKE ?)
       OR EXISTS (SELECT 1 FROM cliente_empresas e WHERE e.cliente_id = c.id
                  AND (UPPER(COALESCE(e.empresa,'')) LIKE ? OR (? <> '' AND e.cnpj LIKE ?)))
    ORDER BY c.nome LIMIT ?
  `).all(termo, like, like, like, dig, `%${dig}%`, like, dig, `%${dig}%`, limite);
}

export function cliente(id) {
  const c = db.prepare('SELECT * FROM clientes WHERE id = ?').get(id);
  if (!c) return null;
  const decs = db.prepare('SELECT * FROM declaracoes WHERE cliente_id = ? ORDER BY exercicio').all(id);
  const darfs = darfsPorDeclaracao(decs.map((d) => d.id));
  const hoje = hojeISO();
  return {
    ...c,
    empresas: db.prepare('SELECT empresa, cnpj FROM cliente_empresas WHERE cliente_id = ? ORDER BY empresa').all(id),
    declaracoes: decs.map((d) => ({ ...d, darfs: darfs.get(d.id), alertas: alertasDeclaracao(d, darfs.get(d.id), hoje) })),
    // Livro caixa dos últimos 5 exercícios
    livro_caixa: decs.slice(-5).map(livroCaixaAno),
  };
}

export function marcarDarf(id, pago) {
  db.prepare('UPDATE darfs SET pago = ?, data_pagamento = ? WHERE id = ?').run(pago ? 1 : 0, pago ? hojeISO() : null, id);
}

export function marcarMalha(declaracaoId, malha, motivo = null) {
  db.prepare('UPDATE declaracoes SET malha = ?, malha_motivo = ?, atualizado_em = datetime(\'now\') WHERE id = ?')
    .run(malha ? 1 : 0, malha ? motivo : null, declaracaoId);
}

// ---------- Sincronizadores ----------

export function registrarSincronizador(b) {
  const hostname = String(b.hostname ?? '').trim().slice(0, 100);
  if (!hostname) throw new Error('hostname obrigatório');
  const enviados = Math.max(0, Number(b.enviados) || 0);
  db.prepare(`
    INSERT INTO sincronizadores (hostname, versao, pasta, arquivos, enviados_total, pendentes, ultimo_erro, ultimo_envio, ultimo_contato)
    VALUES (?, ?, ?, ?, ?, ?, ?, CASE WHEN ? > 0 THEN datetime('now') END, datetime('now'))
    ON CONFLICT(hostname) DO UPDATE SET
      versao = excluded.versao, pasta = excluded.pasta, arquivos = excluded.arquivos,
      enviados_total = sincronizadores.enviados_total + ?, pendentes = excluded.pendentes,
      ultimo_erro = excluded.ultimo_erro,
      ultimo_envio = CASE WHEN ? > 0 THEN datetime('now') ELSE sincronizadores.ultimo_envio END,
      ultimo_contato = datetime('now')
  `).run(hostname, String(b.versao ?? '').slice(0, 20), String(b.pasta ?? '').slice(0, 300),
    Number(b.arquivos) || 0, enviados, Number(b.pendentes) || 0, b.erro ? String(b.erro).slice(0, 500) : null,
    enviados, enviados, enviados);
  return { ok: true };
}

export function listarSincronizadores() {
  return db.prepare(`
    SELECT *, (julianday('now') - julianday(ultimo_contato)) * 86400 < 180 AS online
    FROM sincronizadores ORDER BY ultimo_contato DESC
  `).all();
}
