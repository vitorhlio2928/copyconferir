const view = document.getElementById('view');
const crumb = document.getElementById('breadcrumb');

const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const brl = (v) => BRL.format(v ?? 0).replace(/ /g, ' ');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const cpfFmt = (c) => String(c).replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
const dataBR = (iso) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '');
const STATUS = { em_andamento: 'Em andamento', transmitida: 'Transmitida', finalizada: 'Finalizada' };
const FILTROS = {
  todas: 'Todas as declarações', transmitidas: 'Transmitidas', finalizadas: 'Finalizadas',
  saldo_negativo: 'Saldo de caixa negativo', malha_fina: 'Malha fina', darf_atraso: 'DARF em atraso', irpfm: 'IRPFM (renda > R$ 600 mil)',
};

// Modo demonstração (página estática): API e navegação em memória.
const DEMO = window.PAINEL_DEMO;
let rotaDemo = '#/';
const hashAtual = () => (DEMO ? rotaDemo : location.hash);
function navegar(h) {
  if (DEMO) { rotaDemo = h; rotear(); scrollTo(0, 0); } else location.hash = h;
}
if (DEMO) {
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href^="#/"]');
    if (a) { e.preventDefault(); navegar(a.getAttribute('href')); }
  });
}

async function api(url, opts) {
  if (DEMO) return DEMO.api(url, opts);
  const r = await fetch(url, opts);
  const j = await r.json();
  if (!r.ok) throw new Error(j.erro || r.statusText);
  return j;
}
const post = (url, body) => api(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

// Exercício selecionado fica salvo entre telas
let exercicio = (() => { try { return Number(localStorage.getItem('exercicio')) || null; } catch { return null; } })();
const setExercicio = (e) => { exercicio = Number(e); try { localStorage.setItem('exercicio', exercicio); } catch {} };

function exercicioSelect(lista) {
  return `<label class="flex sub">Ano exercício:
    <select id="sel-ex">${lista.map((e) => `<option ${e === exercicio ? 'selected' : ''}>${e}</option>`).join('')}</select></label>`;
}
function bindExercicio(rerender) {
  document.getElementById('sel-ex')?.addEventListener('change', (ev) => { setExercicio(ev.target.value); rerender(); });
}
const tags = (a) => [
  a.malha_fina && '<span class="tag vermelho">Malha fina</span>',
  a.darf_atraso && `<span class="tag laranja">DARF em atraso${a.darf_atraso_valor ? ' ' + brl(a.darf_atraso_valor) : ''}</span>`,
  a.saldo_negativo && '<span class="tag vermelho">Saldo negativo</span>',
  a.irpfm && '<span class="tag verde">IRPFM</span>',
].filter(Boolean).join('');

// ---------------- Dashboard ----------------
let grafico;
let serieAtiva = 'restituir';

async function telaDashboard() {
  const d = await api(`/api/dashboard${exercicio ? `?exercicio=${exercicio}` : ''}`);
  setExercicio(d.exercicio);
  crumb.textContent = 'Início / Dashboard';
  const pct = (v) => (v == null ? '' : `<span class="pct">${v > 0 ? '+' : ''}${v.toFixed(2).replace('.', ',')}%</span>`);
  const tile = (cor, n, l, i, filtro) => `<a class="tile ${cor}" href="#/declaracoes?filtro=${filtro}"><div class="n">${n}</div><div class="l">${l}</div><div class="i">${i}</div></a>`;
  view.innerHTML = `
    <section class="card">
      <div class="flex"><div><div class="sub">Últimos anos</div><h2>Desempenho</h2></div><div class="spacer"></div>
        <div>${exercicioSelect(d.exercicios)}
          <div class="flex toggle" style="margin-top:8px">
            <button data-serie="restituir">Total imposto a restituir</button><button data-serie="pagar">Total imposto a pagar</button>
          </div></div></div>
      <div style="height:240px;margin-top:10px"><canvas id="graf"></canvas></div>
    </section>
    <div class="row">
      <section class="card total restituir">${pct(d.totais.restituir_variacao)}<div class="ico">💰</div>
        <div><div class="valor">${brl(d.totais.restituir)}</div><div class="rot">Total imposto a restituir</div></div></section>
      <section class="card total pagar">${pct(d.totais.pagar_variacao)}<div class="ico">🧾</div>
        <div><div class="valor">${brl(d.totais.pagar)}</div><div class="rot">Total imposto a pagar</div></div></section>
    </div>
    <div class="row">
      <section class="card"><div class="secao-titulo">INFORMAÇÕES</div><div class="tiles">
        ${tile('azul', d.informacoes.clientes_ativos, 'Clientes ativos', '👥', 'todas')}
        ${tile('azul', d.informacoes.declaracoes, 'Declarações', '🗎', 'todas')}
        ${tile('verde', d.informacoes.transmitidas, 'Transmitidas', '⇪', 'transmitidas')}
        ${tile('indigo', d.informacoes.finalizadas, 'Finalizadas', '✔', 'finalizadas')}
      </div></section>
      <section class="card"><div class="secao-titulo">ALERTAS</div><div class="tiles">
        ${tile('vermelho', d.alertas.saldo_negativo, 'Saldo negativo', '💸', 'saldo_negativo')}
        ${tile('vermelho', d.alertas.malha_fina, 'Malha fina', '🔍', 'malha_fina')}
        ${tile('laranja', d.alertas.darf_atraso, 'Atrasos (DARF)', '⏰', 'darf_atraso')}
        ${tile('verde', d.alertas.irpfm, 'IRPFM', '🧮', 'irpfm')}
      </div></section>
    </div>`;
  bindExercicio(telaDashboard);

  const desenhar = () => {
    document.querySelectorAll('[data-serie]').forEach((b) => b.classList.toggle('on', b.dataset.serie === serieAtiva));
    const cor = serieAtiva === 'restituir' ? '#3b47b8' : '#f2496b';
    grafico?.destroy();
    grafico = new Chart(document.getElementById('graf'), {
      type: 'line',
      data: {
        labels: d.serie.map((s) => s.exercicio),
        datasets: [{ data: d.serie.map((s) => s[serieAtiva]), borderColor: cor, backgroundColor: cor + '22', fill: true, tension: 0.35, pointRadius: 4 }],
      },
      options: {
        maintainAspectRatio: false,
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => brl(c.parsed.y) } } },
        scales: { y: { beginAtZero: true, ticks: { callback: (v) => `R$${v >= 1000 ? Math.round(v / 1000) + 'k' : v}` } } },
      },
    });
  };
  document.querySelectorAll('[data-serie]').forEach((b) => b.addEventListener('click', () => { serieAtiva = b.dataset.serie; desenhar(); }));
  desenhar();
}

// ---------------- Lista de declarações / alertas ----------------
async function telaDeclaracoes(params) {
  const filtro = params.get('filtro') || 'todas';
  const { exercicios } = await api(`/api/dashboard${exercicio ? `?exercicio=${exercicio}` : ''}`);
  if (!exercicio) setExercicio(exercicios[0]);
  const lista = await api(`/api/declaracoes?exercicio=${exercicio}&filtro=${filtro}`);
  crumb.textContent = `Início / Declarações / ${FILTROS[filtro]}`;
  document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('ativo', a.dataset.nav === (filtro === 'todas' ? 'declaracoes' : filtro)));

  const extra = {
    malha_fina: { th: 'Motivo', td: (d) => esc(d.malha_motivo || '—') },
    darf_atraso: { th: 'Quotas vencidas', td: (d) => d.darfs_atrasados.map((q) => `${q.quota}ª ${dataBR(q.vencimento)} (${brl(q.valor)})`).join('<br>') },
    saldo_negativo: { th: 'Saldo de caixa', td: (d) => `<span class="neg">${brl(d.caixa.saldo)}</span>` },
    irpfm: { th: 'Renda total', td: (d) => brl(d.rend_tributaveis + d.rend_isentos + d.rend_exclusivos) },
  }[filtro];

  view.innerHTML = `
    <section class="card">
      <div class="flex"><h2>${FILTROS[filtro]}</h2><span class="sub">${lista.length} declaração(ões)</span><div class="spacer"></div>
        <select id="sel-filtro">${Object.entries(FILTROS).map(([k, v]) => `<option value="${k}" ${k === filtro ? 'selected' : ''}>${v}</option>`).join('')}</select>
        ${exercicioSelect(exercicios)}</div>
      ${filtro === 'saldo_negativo' ? '<p class="aviso">Saldo de caixa negativo: o patrimônio cresceu mais do que a renda declarada permite (indício de omissão de rendimentos).</p>' : ''}
      ${filtro === 'irpfm' ? '<p class="aviso">Rendimentos totais acima de R$ 600 mil no ano: verifique a incidência do IR mínimo (Lei 15.270/2025).</p>' : ''}
      <div class="table-wrap">${lista.length ? `<table>
        <thead><tr><th>Contribuinte</th><th>CPF</th><th>Status</th><th class="num">A restituir</th><th class="num">A pagar</th>
          ${extra ? `<th>${extra.th}</th>` : '<th>Alertas</th>'}</tr></thead>
        <tbody>${lista.map((d) => `<tr class="click" data-id="${d.cliente_id}">
          <td>${esc(d.nome)}</td><td>${cpfFmt(d.cpf)}</td><td><span class="tag ${d.status}">${STATUS[d.status]}</span></td>
          <td class="num">${brl(d.imposto_restituir)}</td><td class="num">${brl(d.imposto_pagar)}</td>
          <td>${extra ? extra.td(d) : tags(d.alertas)}</td></tr>`).join('')}</tbody></table>` : '<div class="vazio">Nenhuma declaração neste filtro.</div>'}</div>
    </section>`;
  bindExercicio(() => telaDeclaracoes(params));
  document.getElementById('sel-filtro').addEventListener('change', (e) => navegar(`#/declaracoes?filtro=${e.target.value}`));
  view.querySelectorAll('tr.click').forEach((tr) => tr.addEventListener('click', () => navegar(`#/cliente/${tr.dataset.id}`)));
}

// ---------------- Clientes ----------------
async function telaClientes(params) {
  const q = params.get('q') || '';
  const situacao = params.get('situacao') || 'ativos';
  const tipo = params.get('tipo') === 'avulso' ? 'avulso' : 'mensal';
  const geral = await api(`/api/clientes?q=${encodeURIComponent(q)}`);
  const ehTipo = (c) => (c.tipo === 'avulso' ? 'avulso' : 'mensal') === tipo;
  const todos = geral.filter(ehTipo);
  const lista = todos.filter((c) => situacao === 'todos' || (situacao === 'ativos' ? c.ativo : !c.ativo));
  const titulo = tipo === 'avulso' ? 'Clientes avulsos' : 'Clientes mensais';
  crumb.textContent = `Início / ${titulo}`;
  document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('ativo', a.dataset.nav === (tipo === 'avulso' ? 'avulsos' : 'clientes')));
  const conta = (f) => todos.filter(f).length;
  const nAvulsos = geral.filter((c) => c.tipo === 'avulso').length;
  const link = (t) => `#/clientes?${new URLSearchParams({ ...(q && { q }), tipo: t })}`;
  const opcoes = { ativos: `Ativos (${conta((c) => c.ativo)})`, inativos: `Inativos (${conta((c) => !c.ativo)})`, todos: `Todos (${todos.length})` };
  view.innerHTML = `<section class="card">
    <div class="flex toggle abas" style="margin-bottom:14px">
      <a href="${link('mensal')}"><button class="${tipo === 'mensal' ? 'on' : ''}">Clientes mensais (${geral.length - nAvulsos})</button></a>
      <a href="${link('avulso')}"><button class="${tipo === 'avulso' ? 'on' : ''}">Clientes avulsos (${nAvulsos})</button></a>
    </div>
    <div class="flex"><h2>${titulo}</h2><span class="sub">${lista.length} encontrado(s)${q ? ` para “${esc(q)}”` : ''}</span><div class="spacer"></div>
      <select id="sel-situacao">${Object.entries(opcoes).map(([k, v]) => `<option value="${k}" ${k === situacao ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
    <p class="sub">A busca também encontra grupo, empresa e CNPJ.</p>
    <div class="table-wrap">${lista.length ? `<table><thead><tr><th>Nome</th><th>CPF</th>${tipo === 'avulso' ? '<th>Informações</th>' : '<th>Grupo</th><th>Empresa</th>'}<th class="num">Declarações</th><th>Situação</th></tr></thead>
    <tbody>${lista.map((c) => `<tr class="click" data-id="${c.id}"><td>${esc(c.nome)}</td><td>${cpfFmt(c.cpf)}</td>${tipo === 'avulso' ? `<td>${esc(c.informacoes)}</td>` : `<td>${esc(c.grupo)}</td><td>${esc(c.empresas)}</td>`}
      <td class="num">${c.qtd_declaracoes}</td><td>${c.ativo ? 'Ativo' : '<span class="tag em_andamento">Inativo</span>'}</td></tr>`).join('')}</tbody></table>`
      : '<div class="vazio">Nenhum cliente encontrado.</div>'}</div></section>`;
  document.getElementById('sel-situacao').addEventListener('change', (e) =>
    navegar(`#/clientes?${new URLSearchParams({ ...(q && { q }), tipo, situacao: e.target.value })}`));
  view.querySelectorAll('tr.click').forEach((tr) => tr.addEventListener('click', () => navegar(`#/cliente/${tr.dataset.id}`)));
}

function fichaCliente(c) {
  const cnpjFmt = (s) => String(s || '').replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
  const item = (rot, v) => (v ? `<tr><td style="width:240px"><b>${rot}</b></td><td>${esc(v)}</td></tr>` : '');
  return `<section class="card no-print">
    <div class="flex"><h2>Ficha do cliente</h2>${c.ativo ? '<span class="tag finalizada">Ativo</span>' : '<span class="tag em_andamento">Inativo</span>'}
      <span class="tag transmitida">${c.tipo === 'avulso' ? 'Avulso' : 'Mensal'}</span></div>
    <div class="table-wrap"><table>
      ${item('Grupo', c.grupo)}
      ${(c.empresas || []).map((e) => item('Empresa', [e.empresa, e.cnpj && `CNPJ ${cnpjFmt(e.cnpj)}`].filter(Boolean).join(' · '))).join('')}
      ${item('Informações', c.informacoes)}${item('E-mail', c.email)}${item('Telefone', c.telefone)}
      ${item('Procuração MABIT', c.procuracao_mabit)}${item('Procuração Marcel', c.procuracao_marcel)}${item('Certificado / procuração', c.certificado)}
      ${item('Documentos recebidos', c.doc_recebidos)}${item('Registro de ata pago', c.registro_ata_pago)}${item('Honorários pagos', c.honorarios_pagos)}
      ${item('Observações', c.obs)}
    </table></div></section>`;
}

// ---------------- Cliente + Livro caixa ----------------
async function telaCliente(id) {
  const c = await api(`/api/clientes/${id}`);
  crumb.textContent = `Início / ${c.tipo === 'avulso' ? 'Clientes avulsos' : 'Clientes mensais'} / ${c.nome}`;
  const lc = c.livro_caixa;
  const linha = (rot, k, forte) => `<tr class="${forte ? 'forte' : ''}"><td>${rot}</td>${lc.map((a) => `<td class="num ${a[k] < 0 ? 'neg' : ''}">${brl(a[k])}</td>`).join('')}</tr>`;
  const decs = [...c.declaracoes].reverse();

  document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('ativo', a.dataset.nav === (c.tipo === 'avulso' ? 'avulsos' : 'clientes')));
  view.innerHTML = `${fichaCliente(c)}
    <section class="card relatorio">
      <div class="flex no-print" style="margin-bottom:10px"><a href="#/clientes?tipo=${c.tipo === 'avulso' ? 'avulso' : 'mensal'}">← ${c.tipo === 'avulso' ? 'Clientes avulsos' : 'Clientes mensais'}</a><div class="spacer"></div>${DEMO ? '' : '<button class="primario" onclick="print()">Imprimir / PDF</button>'}</div>
      <h1>Histórico do Caixa</h1>
      <div class="faixa">Contribuinte</div>
      <table><tr><td style="width:240px"><b>Contribuinte</b></td><td>${esc(c.nome)}</td></tr><tr><td><b>CPF número</b></td><td>${cpfFmt(c.cpf)}</td></tr></table>
      <div class="faixa">Evolução (últimos ${lc.length} exercícios)</div>
      ${lc.length ? `<div class="table-wrap"><table>
        <thead><tr><th>Descrição</th>${lc.map((a) => `<th class="num">${a.exercicio}</th>`).join('')}</tr></thead>
        <tbody>
          ${linha('a) Renda', 'renda')}${linha('b) Gastos', 'gastos')}${linha('c) Caixa atividade rural', 'rural')}
          ${linha('d) Outros', 'outros')}${linha('e) Variação patrimonial', 'variacao')}
          ${linha('f) SALDO DO CAIXA', 'saldo', true)}${linha('g) Média mensal', 'media_mensal', true)}
        </tbody></table></div>` : '<div class="vazio">Sem declarações.</div>'}
      <p class="formula no-print">Renda = tributáveis − imposto retido + isentos + exclusivos · Gastos = pagamentos efetuados + doações + imposto a pagar ·
        Variação = (bens − dívidas em 31/12) − (bens − dívidas no ano anterior) · Saldo = a − b + c + d − e · Média = saldo ÷ 12</p>
    </section>
    <section class="card no-print">
      <h2>Declarações</h2>
      ${decs.length ? '' : '<div class="vazio">Nenhuma declaração recebida ainda. Elas chegam pelo sincronizador ou pela tela Importar.</div>'}
      <div class="table-wrap"><table>
        <thead><tr><th>Exercício</th><th>Status</th><th>Modelo</th><th class="num">Rend. tributáveis</th><th class="num">A restituir</th><th class="num">A pagar</th><th>DARFs</th><th>Malha fina</th><th>Alertas</th></tr></thead>
        <tbody>${decs.map((d) => `<tr>
          <td>${d.exercicio}${d.origem === 'dec-pendente' ? ' <span class="tag laranja" title="Importada do .DEC: valores ainda não lidos">valores pendentes</span>' : ''}</td>
          <td><span class="tag ${d.status}">${STATUS[d.status]}</span></td><td>${d.modelo}</td>
          <td class="num">${brl(d.rend_tributaveis)}</td><td class="num">${brl(d.imposto_restituir)}</td><td class="num">${brl(d.imposto_pagar)}</td>
          <td>${d.darfs.map((q) => `<label style="display:block;white-space:nowrap" class="${!q.pago && q.vencimento < new Date().toISOString().slice(0, 10) ? 'neg' : ''}">
            <input type="checkbox" data-darf="${q.id}" ${q.pago ? 'checked' : ''}> ${q.quota}ª ${dataBR(q.vencimento)} ${brl(q.valor)}</label>`).join('') || '—'}</td>
          <td><label><input type="checkbox" data-malha="${d.id}" ${d.malha ? 'checked' : ''}> ${esc(d.malha_motivo || '')}</label></td>
          <td>${tags(d.alertas)}</td></tr>`).join('')}</tbody></table></div>
    </section>`;

  view.querySelectorAll('[data-darf]').forEach((cb) => cb.addEventListener('change', async () => {
    await post(`/api/darfs/${cb.dataset.darf}`, { pago: cb.checked }); telaCliente(id);
  }));
  view.querySelectorAll('[data-malha]').forEach((cb) => cb.addEventListener('change', async () => {
    const motivo = cb.checked && !DEMO ? prompt('Motivo da malha fina (opcional):') : null;
    await post(`/api/declaracoes/${cb.dataset.malha}/malha`, { malha: cb.checked, motivo }); telaCliente(id);
  }));
}

// ---------------- Importar ----------------
async function telaImportar() {
  crumb.textContent = 'Início / Importar';
  const sincs = await api('/api/sincronizadores');
  const dataHora = (s) => (s ? new Date(s.replace(' ', 'T') + 'Z').toLocaleString('pt-BR') : '—');
  view.innerHTML = `
    <section class="card"><h2>Sincronizadores</h2>
      <p class="sub">Computadores que enviam automaticamente as declarações do programa IRPF para o painel.</p>
      <div class="table-wrap">${sincs.length ? `<table>
        <thead><tr><th>Computador</th><th>Situação</th><th>Último contato</th><th>Último envio</th><th class="num">Arquivos</th><th class="num">Enviados</th><th>Pasta</th><th>Versão</th></tr></thead>
        <tbody>${sincs.map((x) => `<tr>
          <td>${esc(x.hostname)}</td>
          <td>${x.online ? '<span class="tag finalizada">Ativo</span>' : '<span class="tag em_andamento">Sem contato</span>'}
            ${x.pendentes ? `<span class="tag laranja" title="${esc(x.ultimo_erro)}">${x.pendentes} com erro</span>` : ''}</td>
          <td>${dataHora(x.ultimo_contato)}</td><td>${dataHora(x.ultimo_envio)}</td>
          <td class="num">${x.arquivos}</td><td class="num">${x.enviados_total}</td>
          <td>${esc(x.pasta)}</td><td>${esc(x.versao)}</td></tr>`).join('')}</tbody></table>`
        : '<div class="vazio">Nenhum sincronizador conectado ainda. Instale o sincronizador nos computadores onde o programa IRPF é usado.</div>'}</div>
    </section>
    <section class="card"><h2>Importar arquivos do programa IRPF (.DEC / .REC)</h2>
      <p class="aviso">Por enquanto o painel lê do .DEC apenas a identificação (CPF, nome e exercício) e guarda o arquivo.
        Os valores serão extraídos assim que calibrarmos o leitor com um arquivo de exemplo.</p>
      <form id="f-dec" class="flex"><input type="file" name="arquivos" multiple accept=".dec,.DEC,.rec,.REC,.dbk,.DBK">
        <select name="pasta"><option value="gravadas">Pasta “gravadas”</option><option value="transmitidas">Pasta “transmitidas”</option></select>
        <button class="primario">Enviar</button></form><pre id="r-dec" hidden></pre></section>
    <section class="card"><h2>Importar planilha de clientes (.xlsx)</h2>
      <p class="sub">Cada aba com colunas NOME e CPF é lida (abas com “AVULSO” no nome marcam clientes avulsos).
        Reimportar atualiza a ficha dos clientes da planilha sem mexer nas declarações. Senhas não são importadas.</p>
      <form id="f-planilha" class="flex"><input type="file" name="arquivo" accept=".xlsx"><button class="primario">Enviar</button></form>
      <pre id="r-planilha" hidden></pre></section>
    <section class="card"><h2>Importar JSON de declarações</h2>
      <p class="sub">Formato: lista de clientes, cada um com suas declarações. Campos em valores anuais.</p>
      <form id="f-json" class="flex"><input type="file" name="arquivo" accept=".json"><button class="primario">Enviar</button></form>
      <pre id="r-json" hidden></pre>
      <details><summary class="sub">Ver exemplo</summary><pre>${esc(JSON.stringify([{
        cpf: '000.000.000-00', nome: 'NOME DO CLIENTE', email: 'cliente@exemplo.com',
        declaracoes: [{ exercicio: 2026, status: 'transmitida', modelo: 'completa', rend_tributaveis: 150000, rend_isentos: 20000, rend_exclusivos: 12000,
          imposto_devido: 25000, imposto_retido: 22000, imposto_restituir: 0, imposto_pagar: 3000, num_quotas: 3, quotas_pagas: [1],
          pagamentos_efetuados: 18000, doacoes: 0, resultado_rural: 0, outros_recursos: 0,
          bens_inicio: 400000, bens_fim: 450000, dividas_inicio: 50000, dividas_fim: 40000, malha: false }],
      }], null, 2))}</pre></details></section>`;
  const enviar = (formId, url, outId) => document.getElementById(formId).addEventListener('submit', async (e) => {
    e.preventDefault();
    const out = document.getElementById(outId);
    out.hidden = false; out.textContent = 'Enviando…';
    try { out.textContent = JSON.stringify(await api(url, { method: 'POST', body: new FormData(e.target) }), null, 2); }
    catch (err) { out.textContent = 'Erro: ' + err.message; }
  });
  enviar('f-dec', '/api/importar/dec', 'r-dec');
  enviar('f-json', '/api/importar/json', 'r-json');
  enviar('f-planilha', '/api/importar/planilha', 'r-planilha');
}

// ---------------- Roteador ----------------
async function rotear() {
  const [path, qs] = hashAtual().slice(1).split('?');
  const params = new URLSearchParams(qs);
  const nav = path.startsWith('/cliente') || path === '/clientes' ? 'clientes' : path === '/importar' ? 'importar' : path === '/declaracoes' ? null : 'dashboard';
  if (nav) document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('ativo', a.dataset.nav === nav));
  try {
    if (path === '/clientes') await telaClientes(params);
    else if (path.startsWith('/cliente/')) await telaCliente(path.split('/')[2]);
    else if (path === '/declaracoes') await telaDeclaracoes(params);
    else if (path === '/importar') await telaImportar();
    else await telaDashboard();
  } catch (e) {
    view.innerHTML = `<div class="card vazio">Erro: ${esc(e.message)}</div>`;
  }
}
document.getElementById('busca').addEventListener('submit', (e) => {
  e.preventDefault();
  navegar(`#/clientes?q=${encodeURIComponent(new FormData(e.target).get('q'))}`);
});
if (!DEMO) addEventListener('hashchange', rotear);
rotear();
