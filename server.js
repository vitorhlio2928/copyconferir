import express from 'express';
import multer from 'multer';
import { resolve } from 'node:path';
import * as repo from './src/repo.js';
import { importarArquivoDec } from './src/dec-parser.js';
import { importarPlanilha } from './src/importar-planilha.js';

const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });
const PORT = Number(process.env.PORT || 3000);
// Token simples para o sincronizador (defina PAINEL_TOKEN em produção).
const TOKEN = process.env.PAINEL_TOKEN || '';

app.use(express.json({ limit: '20mb' }));
app.use(express.static(resolve('public')));
app.use('/vendor/chart.js', express.static(resolve('node_modules/chart.js/dist')));

const exigeToken = (req, res, next) => {
  if (!TOKEN || req.get('x-painel-token') === TOKEN) return next();
  res.status(401).json({ erro: 'Token inválido' });
};
const h = (fn) => (req, res) => {
  try { res.json(fn(req)); } catch (e) { res.status(400).json({ erro: e.message }); }
};

app.get('/api/dashboard', h((req) => repo.dashboard(req.query.exercicio)));
app.get('/api/declaracoes', h((req) => repo.listaDeclaracoes(req.query.exercicio, req.query.filtro)));
app.get('/api/clientes', h((req) => repo.buscarClientes(req.query.q)));
app.get('/api/clientes/:id', (req, res) => {
  const c = repo.cliente(Number(req.params.id));
  c ? res.json(c) : res.status(404).json({ erro: 'Cliente não encontrado' });
});
app.post('/api/clientes', exigeToken, h((req) => repo.importarJson([req.body], 'manual')));
app.post('/api/darfs/:id', exigeToken, h((req) => (repo.marcarDarf(Number(req.params.id), req.body.pago), { ok: true })));
app.post('/api/declaracoes/:id/malha', exigeToken, h((req) => (repo.marcarMalha(Number(req.params.id), req.body.malha, req.body.motivo), { ok: true })));

// Sincronizador: teste de conexão (valida o token), sinal de vida e lista para o site
app.get('/api/sincronizador/ping', exigeToken, (req, res) => res.json({ ok: true }));
app.post('/api/sincronizador/heartbeat', exigeToken, h((req) => repo.registrarSincronizador(req.body)));
app.get('/api/sincronizadores', h(() => repo.listarSincronizadores()));

app.post('/api/importar/json', exigeToken, upload.single('arquivo'), h((req) => {
  const payload = req.file ? JSON.parse(req.file.buffer.toString('utf8')) : req.body;
  return repo.importarJson(payload, 'json');
}));
app.post('/api/importar/planilha', exigeToken, upload.single('arquivo'), async (req, res) => {
  try {
    if (!req.file) throw new Error('Envie o arquivo .xlsx no campo "arquivo"');
    res.json(await importarPlanilha(req.file.buffer));
  } catch (e) {
    res.status(400).json({ erro: e.message });
  }
});
app.post('/api/importar/dec', exigeToken, upload.array('arquivos', 500), h((req) =>
  (req.files ?? []).map((f) => ({ arquivo: f.originalname, ...importarArquivoDec(f.buffer, f.originalname, req.body.pasta) })),
));

app.listen(PORT, () => console.log(`Painel IRPF em http://localhost:${PORT}`));
