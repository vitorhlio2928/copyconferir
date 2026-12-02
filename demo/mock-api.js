// API simulada para a demonstração estática: mesmas respostas do server.js,
// calculadas no navegador sobre data.json. Usa as funções de src/calc.js
// (inseridas antes deste arquivo pelo demo/build.mjs).
(function () {
  const dados = fetch('data.json').then((r) => r.json());

  const quotasDe = (db, decId) => db.darfs.filter((q) => q.declaracao_id === decId).sort((a, b) => a.quota - b.quota);
  const comAlertas = (db, ex) => {
    const hoje = hojeISO();
    return db.declaracoes
      .filter((d) => d.exercicio === ex)
      .map((d) => {
        const c = db.clientes.find((x) => x.id === d.cliente_id);
        const darfs = quotasDe(db, d.id);
        return { ...d, nome: c.nome, cpf: c.cpf, email: c.email, ativo: c.ativo, darfs, caixa: livroCaixaAno(d), alertas: alertasDeclaracao(d, darfs, hoje) };
      })
      .sort((a, b) => a.nome.localeCompare(b.nome));
  };
  const exercicios = (db) => [...new Set(db.declaracoes.map((d) => d.exercicio))].sort((a, b) => b - a);
  const r2 = (v) => Math.round(v * 100) / 100;

  function dashboard(db, exercicio) {
    const anos = exercicios(db);
    const ex = Number(exercicio) || anos[0];
    const decs = comAlertas(db, ex);
    const serie = anos.filter((e) => e >= ex - 4 && e <= ex).sort().map((e) => {
      const ds = db.declaracoes.filter((d) => d.exercicio === e);
      return { exercicio: e, restituir: r2(ds.reduce((s, d) => s + d.imposto_restituir, 0)), pagar: r2(ds.reduce((s, d) => s + d.imposto_pagar, 0)), qtd: ds.length };
    });
    const atual = serie.find((s) => s.exercicio === ex) ?? { restituir: 0, pagar: 0 };
    const ant = serie.find((s) => s.exercicio === ex - 1);
    const variacao = (a, b) => (b ? Math.round(((a - b) / b) * 10000) / 100 : null);
    const conta = (k) => decs.filter((d) => d.alertas[k]).length;
    return {
      exercicio: ex, exercicios: anos, serie,
      totais: { restituir: atual.restituir, restituir_variacao: variacao(atual.restituir, ant?.restituir), pagar: atual.pagar, pagar_variacao: variacao(atual.pagar, ant?.pagar) },
      informacoes: {
        clientes_ativos: db.clientes.filter((c) => c.ativo).length,
        declaracoes: decs.length,
        transmitidas: decs.filter((d) => d.status !== 'em_andamento').length,
        finalizadas: decs.filter((d) => d.status === 'finalizada').length,
      },
      alertas: { saldo_negativo: conta('saldo_negativo'), malha_fina: conta('malha_fina'), darf_atraso: conta('darf_atraso'), irpfm: conta('irpfm') },
    };
  }

  const FILTRO = {
    saldo_negativo: (d) => d.alertas.saldo_negativo, malha_fina: (d) => d.alertas.malha_fina,
    darf_atraso: (d) => d.alertas.darf_atraso, irpfm: (d) => d.alertas.irpfm,
    transmitidas: (d) => d.status !== 'em_andamento', finalizadas: (d) => d.status === 'finalizada', todas: () => true,
  };

  function buscarClientes(db, q) {
    const termo = String(q || '').trim().toUpperCase();
    const dig = onlyDigits(termo);
    return db.clientes
      .filter((c) => !termo || c.nome.includes(termo) || (c.email || '').toUpperCase().includes(termo) || (dig && c.cpf.includes(dig)))
      .map((c) => {
        const ds = db.declaracoes.filter((d) => d.cliente_id === c.id);
        return { ...c, qtd_declaracoes: ds.length, ultimo_exercicio: ds.length ? Math.max(...ds.map((d) => d.exercicio)) : null };
      })
      .sort((a, b) => a.nome.localeCompare(b.nome));
  }

  function cliente(db, id) {
    const c = db.clientes.find((x) => x.id === id);
    if (!c) throw new Error('Cliente não encontrado');
    const hoje = hojeISO();
    const decs = db.declaracoes.filter((d) => d.cliente_id === id).sort((a, b) => a.exercicio - b.exercicio);
    return {
      ...c,
      declaracoes: decs.map((d) => { const darfs = quotasDe(db, d.id); return { ...d, darfs, alertas: alertasDeclaracao(d, darfs, hoje) }; }),
      livro_caixa: decs.slice(-5).map(livroCaixaAno),
    };
  }

  window.PAINEL_DEMO = {
    async api(url, opts = {}) {
      const db = await dados;
      const u = new URL(url, 'http://demo');
      const p = u.searchParams;
      const metodo = (opts.method || 'GET').toUpperCase();
      let m;
      if (metodo === 'GET') {
        if (u.pathname === '/api/dashboard') return dashboard(db, p.get('exercicio'));
        if (u.pathname === '/api/declaracoes') {
          const f = FILTRO[p.get('filtro') || 'todas'];
          return comAlertas(db, Number(p.get('exercicio'))).filter(f).map(({ darfs, ...d }) => ({ ...d, darfs_atrasados: darfs.filter((q) => darfAtrasado(q)) }));
        }
        if (u.pathname === '/api/sincronizadores') return [];
        if (u.pathname === '/api/clientes') return buscarClientes(db, p.get('q'));
        if ((m = u.pathname.match(/^\/api\/clientes\/(\d+)$/))) return cliente(db, Number(m[1]));
      } else {
        const body = typeof opts.body === 'string' ? JSON.parse(opts.body) : {};
        if ((m = u.pathname.match(/^\/api\/darfs\/(\d+)$/))) {
          const q = db.darfs.find((x) => x.id === Number(m[1]));
          q.pago = body.pago ? 1 : 0; q.data_pagamento = body.pago ? hojeISO() : null;
          return { ok: true };
        }
        if ((m = u.pathname.match(/^\/api\/declaracoes\/(\d+)\/malha$/))) {
          const d = db.declaracoes.find((x) => x.id === Number(m[1]));
          d.malha = body.malha ? 1 : 0; d.malha_motivo = body.malha ? 'Marcada manualmente' : null;
          return { ok: true };
        }
        throw new Error('Importação indisponível na demonstração. Rode o painel no seu computador para importar arquivos.');
      }
      throw new Error('Rota não encontrada');
    },
  };
})();
