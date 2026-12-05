// Uso: npm run importar-planilha -- caminho/clientes.xlsx
import { readFileSync } from 'node:fs';
import { importarPlanilha } from '../src/importar-planilha.js';

const arquivo = process.argv[2];
if (!arquivo) { console.error('Uso: npm run importar-planilha -- caminho/clientes.xlsx'); process.exit(1); }
const r = await importarPlanilha(readFileSync(arquivo));
console.log(`Linhas lidas: ${r.linhas}`);
console.log(`Clientes: ${r.clientes} (${r.novos} novos, ${r.atualizados} atualizados, ${r.inativos} inativos, ${r.repetidos} com mais de uma linha)`);
if (r.abasIgnoradas.length) console.log(`Abas sem colunas NOME e CPF (ignoradas): ${r.abasIgnoradas.join(', ')}`);
if (r.rejeitadas.length) {
  console.log(`\nLinhas NÃO importadas (${r.rejeitadas.length}):`);
  for (const x of r.rejeitadas) console.log(`  ${x.aba}, linha ${x.linha}: ${x.nome ?? '(sem nome)'} - ${x.motivo}`);
}
