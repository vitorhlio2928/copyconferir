// Declaração FICTÍCIA no formato de posições fixas do .DEC, para testes.
function linha(tam, campos) {
  const a = Array(tam).fill(' ');
  for (const [pos, t] of Object.entries(campos)) [...t].forEach((c, i) => (a[Number(pos) + i] = c));
  return a.join('');
}
const v = (reais) => String(Math.round(reais * 100)).padStart(13, '0');

export const CPF_TESTE = '52998224725';

export function decFicticio({ cpf = CPF_TESTE, nome = 'FULANA DE TESTE', exercicio = 2026 } = {}) {
  return [
    linha(1244, { 0: `IRPF    ${exercicio}${exercicio - 1}`, 21: cpf, 39: nome }),
    linha(930, { 0: `16${cpf}`, 13: nome, 235: 'FULANA@EXEMPLO.COM', 485: '11999990000' }),
    linha(926, {
      0: `20${cpf}`, 13: v(150000), 182: v(20000), 195: v(130000), 273: v(25000), 351: v(22000),
      364: v(0), 377: v(3000), 404: v(400000), 417: v(450000), 430: v(50000), 443: v(40000), 469: v(20000), 482: v(12000),
    }),
    linha(671, { 0: `26${cpf}`, 105: v(18000), 118: v(1000) }),
    linha(671, { 0: `26${cpf}`, 105: v(2000), 118: v(0) }),
  ].join('\r\n');
}

export function recFicticio({ cpf = CPF_TESTE } = {}) {
  return `HC${cpf}   1155831877\r\nRC${cpf}   14052026141404INTERNET\r\n`;
}

export const nomeArquivo = ({ cpf = CPF_TESTE, exercicio = 2026 } = {}) => `${cpf}-IRPF-A-${exercicio}-${exercicio - 1}-ORIGI`;
