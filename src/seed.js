// Gera dados FICTÍCIOS para demonstração (nomes e CPFs inventados).
import { db } from './db.js';
import { importarJson } from './repo.js';

let s = 42;
const rnd = () => ((s = (s * 1664525 + 1013904223) % 2 ** 32) / 2 ** 32);
const entre = (a, b) => Math.round((a + rnd() * (b - a)) * 100) / 100;
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];

function cpfFicticio() {
  const d = Array.from({ length: 9 }, () => Math.floor(rnd() * 10));
  for (const len of [9, 10]) {
    let soma = 0;
    for (let i = 0; i < len; i++) soma += d[i] * (len + 1 - i);
    d.push(((soma * 10) % 11) % 10);
  }
  return d.join('');
}

const NOMES = ['ANA', 'BRUNO', 'CARLA', 'DIEGO', 'ELISA', 'FABIO', 'GISELE', 'HUGO', 'IRENE', 'JOAO', 'KARINA', 'LUCAS', 'MARTA', 'NELSON', 'OLGA', 'PAULO', 'RAQUEL', 'SERGIO', 'TATIANA', 'VITOR'];
const SOBRENOMES = ['ALMEIDA', 'BARBOSA', 'CARDOSO', 'DUARTE', 'FERREIRA', 'GOMES', 'LIMA', 'MOREIRA', 'NUNES', 'OLIVEIRA', 'PEREIRA', 'RIBEIRO', 'SOUZA', 'TEIXEIRA', 'VIEIRA'];
const MOTIVOS = ['Omissão de rendimentos', 'Dedução médica sem comprovação', 'Divergência de IRRF (DIRF)', 'Dependente em duplicidade', 'Pensão alimentícia'];

const EX_ATUAL = 2026;
const clientes = [];
for (let i = 0; i < 60; i++) {
  const nome = `${pick(NOMES)} ${pick(SOBRENOMES)} ${pick(SOBRENOMES)}`;
  const perfil = rnd();
  const rendaBase = perfil > 0.93 ? entre(500_000, 1_200_000) : perfil > 0.6 ? entre(120_000, 400_000) : entre(30_000, 120_000);
  let patrimonio = entre(rendaBase * 0.5, rendaBase * 4);
  let dividas = rnd() > 0.6 ? entre(10_000, rendaBase) : 0;
  const declaracoes = [];
  const primeiroEx = EX_ATUAL - (rnd() > 0.2 ? 4 : Math.floor(rnd() * 4));
  for (let ex = primeiroEx; ex <= EX_ATUAL; ex++) {
    const fator = 1 + (ex - 2022) * entre(0.02, 0.12);
    const trib = Math.round(rendaBase * fator * entre(0.6, 0.9) * 100) / 100;
    const isentos = entre(0, rendaBase * 0.3);
    const exclusivos = entre(0, rendaBase * 0.15);
    const devido = Math.max(0, Math.round((trib * 0.275 - 10_000) * 100) / 100);
    const retido = Math.round(devido * entre(0.75, 1.15) * 100) / 100;
    const saldoIr = Math.round((devido - retido) * 100) / 100;
    const gastos = entre(trib * 0.05, trib * 0.4);
    // Às vezes o patrimônio cresce mais do que a renda permite → saldo de caixa negativo
    const crescimento = rnd() > 0.85 ? entre(trib * 1.2, trib * 2.5) : entre(-trib * 0.3, trib * 0.6);
    const bensIni = patrimonio, divIni = dividas;
    patrimonio = Math.max(0, Math.round((patrimonio + crescimento) * 100) / 100);
    dividas = Math.max(0, Math.round((dividas - entre(0, 20_000)) * 100) / 100);
    const atual = ex === EX_ATUAL;
    const status = atual ? pick(['em_andamento', 'transmitida', 'transmitida', 'transmitida']) : 'finalizada';
    const quotas = saldoIr > 0 ? pick([1, 1, 3, 6, 8]) : 1;
    const malha = status !== 'em_andamento' && rnd() > 0.92;
    declaracoes.push({
      exercicio: ex, ano_base: ex - 1, modelo: devido > 0 ? 'completa' : 'simplificada', status,
      recibo: status === 'em_andamento' ? null : String(Math.floor(rnd() * 1e12)).padStart(12, '0'),
      rend_tributaveis: trib, rend_isentos: isentos, rend_exclusivos: exclusivos,
      imposto_devido: devido, imposto_retido: retido,
      imposto_restituir: saldoIr < 0 ? -saldoIr : 0, imposto_pagar: saldoIr > 0 ? saldoIr : 0,
      num_quotas: quotas,
      // Anos anteriores: quase tudo pago; algumas quotas ficam em aberto (DARF em atraso)
      quotas_pagas: Array.from({ length: quotas }, (_, k) => k + 1).filter(() => (atual ? rnd() > 0.2 : rnd() > 0.04)),
      pagamentos_efetuados: gastos, doacoes: rnd() > 0.85 ? entre(500, 8000) : 0,
      resultado_rural: rnd() > 0.95 ? entre(-20_000, 150_000) : 0,
      bens_inicio: bensIni, bens_fim: patrimonio, dividas_inicio: divIni, dividas_fim: dividas,
      malha, malha_motivo: malha ? pick(MOTIVOS) : null,
    });
  }
  clientes.push({
    cpf: cpfFicticio(), nome,
    email: `${nome.split(' ')[0].toLowerCase()}.${i}@exemplo.com.br`,
    ativo: rnd() > 0.05, declaracoes,
  });
}

// Proteção: nunca apagar um banco com clientes reais
const reais = db.prepare("SELECT COUNT(*) AS n FROM clientes WHERE id NOT IN (SELECT cliente_id FROM declaracoes WHERE origem = 'demo')").get().n;
if (reais > 0 && !process.argv.includes('--forcar')) {
  console.error(`Este banco tem ${reais} cliente(s) que não são de demonstração. Nada foi apagado.`);
  console.error('Para usar dados de demonstração, aponte PAINEL_DB para outro arquivo (ex.: PAINEL_DB=data/demo.db npm run seed).');
  process.exit(1);
}
db.exec('DELETE FROM darfs; DELETE FROM declaracoes; DELETE FROM cliente_empresas; DELETE FROM clientes;');
const r = importarJson(clientes, 'demo');
console.log(`Demo: ${r.clientes} clientes, ${r.declaracoes} declarações${r.erros.length ? `, erros: ${r.erros.join('; ')}` : ''}`);
