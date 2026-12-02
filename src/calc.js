// Regras de negócio: livro caixa, quotas do DARF, alertas.
// Todas as fórmulas estão aqui para facilitar ajustes.

export const IRPFM_LIMITE_ANUAL = 600_000; // Lei 15.270/2025: IR mínimo para rendas acima de R$ 600 mil/ano

export const onlyDigits = (s) => String(s ?? '').replace(/\D/g, '');

export function cpfValido(cpf) {
  const c = onlyDigits(cpf);
  if (c.length !== 11 || /^(\d)\1{10}$/.test(c)) return false;
  for (const len of [9, 10]) {
    let soma = 0;
    for (let i = 0; i < len; i++) soma += Number(c[i]) * (len + 1 - i);
    const dv = ((soma * 10) % 11) % 10;
    if (dv !== Number(c[len])) return false;
  }
  return true;
}

export const formatCpf = (cpf) =>
  onlyDigits(cpf).padStart(11, '0').replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');

const r2 = (v) => Math.round(v * 100) / 100;

/**
 * Livro caixa (análise de caixa) de um ano.
 * Conferido contra o relatório "Histórico do Caixa" de referência:
 *   f) Saldo = a) Renda − b) Gastos + c) Rural + d) Outros − e) Variação patrimonial
 *   g) Média mensal = Saldo / 12
 * As definições de Renda e Gastos abaixo são a nossa interpretação das fichas da declaração.
 */
export function livroCaixaAno(d) {
  const renda = d.rend_tributaveis - d.imposto_retido + d.rend_isentos + d.rend_exclusivos;
  const gastos = d.pagamentos_efetuados + d.doacoes + d.imposto_pagar;
  const rural = d.resultado_rural;
  const outros = d.outros_recursos;
  const variacao = (d.bens_fim - d.dividas_fim) - (d.bens_inicio - d.dividas_inicio);
  const saldo = renda - gastos + rural + outros - variacao;
  return {
    exercicio: d.exercicio,
    ano_base: d.ano_base,
    renda: r2(renda),
    gastos: r2(gastos),
    rural: r2(rural),
    outros: r2(outros),
    variacao: r2(variacao),
    saldo: r2(saldo),
    media_mensal: r2(saldo / 12),
  };
}

/** Último dia útil (seg–sex) do mês. Não considera feriados. */
export function ultimoDiaUtil(ano, mes /* 1-12 */) {
  const d = new Date(Date.UTC(ano, mes, 0));
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/**
 * Quotas do imposto a pagar: até 8, mínimo R$ 50 cada; imposto < R$ 100 é quota única.
 * 1ª quota vence no último dia útil de maio do exercício, as demais no último dia útil
 * dos meses seguintes. Valores sem juros Selic (as quotas 2+ têm acréscimo na prática).
 */
export function gerarQuotas(exercicio, impostoPagar, numQuotas = 1) {
  if (!(impostoPagar > 0)) return [];
  let n = Math.max(1, Math.min(8, Math.trunc(numQuotas) || 1));
  if (impostoPagar < 100) n = 1;
  while (n > 1 && impostoPagar / n < 50) n--;
  const base = Math.floor((impostoPagar / n) * 100) / 100;
  return Array.from({ length: n }, (_, i) => ({
    quota: i + 1,
    vencimento: ultimoDiaUtil(exercicio, 5 + i),
    valor: i === 0 ? r2(impostoPagar - base * (n - 1)) : base,
  }));
}

export const hojeISO = () => new Date().toISOString().slice(0, 10);

export function darfAtrasado(darf, hoje = hojeISO()) {
  return !darf.pago && darf.vencimento < hoje;
}

export function rendaTotal(d) {
  return d.rend_tributaveis + d.rend_isentos + d.rend_exclusivos;
}

/** Alertas de uma declaração. `darfs` são as quotas dela. */
export function alertasDeclaracao(d, darfs, hoje = hojeISO()) {
  const caixa = livroCaixaAno(d);
  const atrasados = darfs.filter((q) => darfAtrasado(q, hoje));
  return {
    saldo_negativo: caixa.saldo < 0,
    malha_fina: !!d.malha,
    darf_atraso: atrasados.length > 0,
    darf_atraso_valor: r2(atrasados.reduce((s, q) => s + q.valor, 0)),
    irpfm: rendaTotal(d) > IRPFM_LIMITE_ANUAL,
  };
}
