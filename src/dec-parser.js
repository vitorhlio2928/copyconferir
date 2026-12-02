// Leitura dos arquivos do programa IRPF da Receita Federal (.DEC e .REC).
//
// O .DEC é texto de posições fixas, uma linha por registro; os 2 primeiros caracteres
// são o tipo do registro e os 11 seguintes o CPF do declarante. Valores monetários têm
// 13 dígitos com 2 casas decimais implícitas. As posições abaixo foram calibradas com
// uma declaração real do exercício 2026 (modelo completo, com imposto a restituir).
// Campos marcados com "NÃO CONFERIDO" ainda precisam de um arquivo que os exercite.
import { createHash } from 'node:crypto';
import { db } from './db.js';
import { cpfValido } from './calc.js';
import { upsertCliente, upsertDeclaracao } from './repo.js';

const txt = (l, ini, fim) => (l ?? '').slice(ini, fim).trim();
const val = (l, pos) => {
  const s = (l ?? '').slice(pos, pos + 13);
  return /^\d{13}$/.test(s) ? Number(s) / 100 : 0;
};

// Posições (base 0) no registro 20 — totais da declaração completa
const R20 = {
  rend_tributaveis: 13,     // total de rendimentos tributáveis
  deducoes: 182,            // total de deduções
  base_calculo: 195,
  imposto_devido: 273,      // imposto devido total
  imposto_retido: 351,      // total do imposto pago (IRRF, carnê-leão, complementar)
  imposto_restituir: 364,
  imposto_pagar: 377,       // NÃO CONFERIDO (exemplo era de restituição)
  bens_inicio: 404,         // bens e direitos em 31/12 do ano anterior
  bens_fim: 417,            // bens e direitos em 31/12 do ano-base
  dividas_inicio: 430,      // NÃO CONFERIDO (exemplo sem dívidas gerais)
  dividas_fim: 443,         // NÃO CONFERIDO
  rend_isentos: 469,
  rend_exclusivos: 482,
};

/** Lê um .DEC. Retorna identificação + valores da declaração (quando reconhecidos). */
export function lerDec(buffer, nomeArquivo = '') {
  const linhas = buffer.toString('latin1').split(/\r?\n/).filter(Boolean);
  const porTipo = (t) => linhas.filter((l) => l.startsWith(t));
  const hdr = linhas[0] ?? '';

  const id = { cpf: null, nome: null, email: null, telefone: null, exercicio: null, ano_base: null };
  if (hdr.startsWith('IRPF')) {
    id.exercicio = Number(hdr.slice(8, 12)) || null;
    id.ano_base = Number(hdr.slice(12, 16)) || null;
    id.cpf = hdr.slice(21, 32);
    id.nome = txt(hdr, 39, 99) || null;
  }
  // Nome padrão do arquivo: CPF-IRPF-A-EXERCICIO-ANOBASE-ORIGI.DEC (ou -RETIF)
  const n = nomeArquivo.match(/(\d{11})-IRPF-[A-Z]-(20\d{2})-(20\d{2})/i);
  if (!cpfValido(id.cpf)) id.cpf = n && cpfValido(n[1]) ? n[1] : null;
  if (!id.exercicio && n) { id.exercicio = Number(n[2]); id.ano_base = Number(n[3]); }

  const r16 = porTipo('16')[0];
  if (r16) {
    id.nome = txt(r16, 13, 73) || id.nome;
    const email = txt(r16, 235, 335).toLowerCase();
    if (email.includes('@')) id.email = email;
    const tel = r16.slice(485, 496).replace(/\D/g, '');
    if (tel.length >= 10) id.telefone = tel;
  }

  const r20 = porTipo('20')[0];
  const valores = {};
  if (r20) {
    for (const [campo, pos] of Object.entries(R20)) valores[campo] = val(r20, pos);
    valores.modelo = 'completa';
  } else {
    valores.modelo = porTipo('18').length ? 'simplificada' : 'completa';
  }
  // Pagamentos efetuados (registro 26): valor pago − parcela reembolsada
  valores.pagamentos_efetuados = Math.round(
    porTipo('26').reduce((s, l) => s + val(l, 105) - val(l, 118), 0) * 100,
  ) / 100;

  return {
    ...id,
    retificadora: /RETIF/i.test(nomeArquivo),
    valores_lidos: !!r20,
    valores,
  };
}

/** Lê um .REC (recibo de entrega): CPF e data/hora da transmissão. */
export function lerRec(buffer, nomeArquivo = '') {
  const linhas = buffer.toString('latin1').split(/\r?\n/);
  const rc = linhas.find((l) => l.startsWith('RC')) ?? '';
  const n = nomeArquivo.match(/(\d{11})-IRPF-[A-Z]-(20\d{2})-(20\d{2})/i);
  const cpf = cpfValido(rc.slice(2, 13)) ? rc.slice(2, 13) : n?.[1] ?? null;
  const m = rc.slice(16, 30).match(/^(\d{2})(\d{2})(\d{4})(\d{2})(\d{2})(\d{2})$/);
  return {
    cpf,
    exercicio: n ? Number(n[2]) : null,
    ano_base: n ? Number(n[3]) : null,
    data_transmissao: m ? `${m[3]}-${m[2]}-${m[1]} ${m[4]}:${m[5]}:${m[6]}` : null,
  };
}

/** Recebe um arquivo do sincronizador e atualiza cliente/declaração. */
export function importarArquivoDec(buffer, nomeArquivo, pasta = '') {
  const sha = createHash('sha256').update(buffer).digest('hex');
  const ext = nomeArquivo.split('.').pop()?.toUpperCase();
  const lido = ext === 'REC' ? lerRec(buffer, nomeArquivo) : ext === 'DEC' ? lerDec(buffer, nomeArquivo) : null;

  const novo = db.prepare(`
    INSERT INTO arquivos_dec (nome, sha256, cpf, exercicio, conteudo) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(sha256) DO NOTHING
  `).run(nomeArquivo, sha, lido?.cpf ?? null, lido?.exercicio ?? null, buffer).changes > 0;

  if (!lido?.cpf || !lido.exercicio) {
    return { ok: false, novo, aviso: 'Arquivo guardado, mas CPF/exercício não identificados (formato ainda não suportado).' };
  }

  const existenteCli = db.prepare('SELECT * FROM clientes WHERE cpf = ?').get(lido.cpf);
  const cli = upsertCliente({
    cpf: lido.cpf,
    nome: lido.nome || existenteCli?.nome || `CPF ${lido.cpf}`,
    email: lido.email ?? null,
    telefone: lido.telefone ?? null,
    ativo: existenteCli?.ativo ?? 1,
  });
  const atual = db.prepare('SELECT * FROM declaracoes WHERE cliente_id = ? AND exercicio = ?').get(cli.id, lido.exercicio);
  const transmitida = ext === 'REC' || /transmitid/i.test(pasta);
  const statusFinal = atual?.status === 'finalizada' ? 'finalizada'
    : transmitida || atual?.status === 'transmitida' ? 'transmitida' : 'em_andamento';

  if (ext === 'REC') {
    if (atual) {
      db.prepare("UPDATE declaracoes SET status = ?, data_transmissao = ?, atualizado_em = datetime('now') WHERE id = ?")
        .run(statusFinal, lido.data_transmissao, atual.id);
    } else {
      upsertDeclaracao(cli.id, { exercicio: lido.exercicio, ano_base: lido.ano_base, status: 'transmitida', data_transmissao: lido.data_transmissao }, 'dec-pendente');
    }
    return { ok: true, novo, cpf: lido.cpf, exercicio: lido.exercicio, aviso: 'Recibo de entrega registrado.' };
  }

  // .DEC: os valores do arquivo substituem os anteriores; malha fina, quotas pagas e
  // dados de transmissão já registrados são preservados.
  upsertDeclaracao(cli.id, {
    ...(atual ?? {}),
    ...lido.valores,
    exercicio: lido.exercicio,
    ano_base: lido.ano_base,
    retificadora: lido.retificadora,
    status: statusFinal,
  }, lido.valores_lidos ? 'dec' : 'dec-pendente');
  return {
    ok: true, novo, cpf: lido.cpf, nome: lido.nome, exercicio: lido.exercicio,
    aviso: lido.valores_lidos ? 'Declaração lida.' : 'Identificação lida; totais não encontrados (modelo ainda não suportado).',
  };
}
