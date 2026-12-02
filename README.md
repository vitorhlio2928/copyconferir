# Painel IRPF

Painel para escritório contábil acompanhar as declarações de IRPF dos clientes:

- **Dashboard**: total a restituir / a pagar por exercício (gráfico dos últimos 5 anos e variação contra o ano anterior), clientes ativos, declarações, transmitidas e finalizadas.
- **Alertas**: saldo de caixa negativo, malha fina, DARF em atraso e IRPFM (renda acima de R$ 600 mil/ano). Cada contador abre a lista correspondente.
- **Histórico do Caixa (livro caixa)**: evolução dos últimos 5 exercícios de cada cliente, pronta para imprimir/salvar em PDF.
- **Importação**: arquivos `.DEC/.REC` do programa IRPF (via tela ou sincronizador) e JSON com os valores das declarações.

## Como rodar

Requer Node.js 22.13 ou mais novo.

```bash
npm install
npm run seed     # opcional: carrega 60 clientes FICTÍCIOS para demonstração
npm start        # http://localhost:3000
```

Variáveis: `PORT` (padrão 3000), `PAINEL_DB` (padrão `data/painel.db`), `PAINEL_TOKEN` (exige o token nas rotas de escrita e no sincronizador).

## Sincronizador (Windows)

`sync/sincronizar.mjs` olha as mesmas pastas do programa IRPF nos últimos 5 exercícios e envia ao painel só o que for novo ou alterado (use `--vigiar` para repetir a cada 5 minutos):

- `C:\Arquivos de Programas RFB\IRPF<ano>\transmitidas\*.DEC` e `*.REC`: declarações entregues e recibos;
- `C:\Arquivos de Programas RFB\IRPF<ano>\aplicacao\dados\<CPF>\*.xml`: declarações em andamento (guardadas, ainda não lidas).

## Leitura do .DEC

`src/dec-parser.js` lê identificação (CPF, nome, e-mail, telefone), totais do registro 20 (rendimentos tributáveis, isentos, exclusivos, deduções, imposto devido, imposto pago, a restituir, bens no início e no fim do ano) e os pagamentos efetuados (registro 26). Do `.REC` lê a data de transmissão. As posições foram calibradas com uma declaração real de 2026; os campos marcados como "NÃO CONFERIDO" no código ainda precisam de um exemplo que os use.

## Fórmulas do livro caixa

Definidas em `src/calc.js` (`livroCaixaAno`). O saldo e a média conferem com o relatório de referência (`npm test`).

| Linha | Cálculo |
|---|---|
| a) Renda | rend. tributáveis − imposto retido + isentos + exclusivos |
| b) Gastos | pagamentos efetuados + doações + imposto a pagar |
| c) Rural | resultado da atividade rural |
| d) Outros | outros recursos |
| e) Variação patrimonial | (bens − dívidas em 31/12 do ano-base) − (bens − dívidas em 31/12 do ano anterior) |
| f) Saldo do caixa | a − b + c + d − e |
| g) Média mensal | f ÷ 12 |

## Limitações atuais

- Ainda não conferidos no .DEC: imposto a pagar e número de quotas, dívidas gerais, declaração simplificada, atividade rural e doações.
- Os `.xml` de declarações em andamento são guardados mas não lidos.
- Malha fina é marcada manualmente (ou via JSON); não há consulta automática ao e-CAC.
- Quotas de DARF são calculadas sem juros Selic e sem considerar feriados; o pagamento é marcado na tela do cliente.
