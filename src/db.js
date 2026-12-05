import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const DB_PATH = resolve(process.env.PAINEL_DB || 'data/painel.db');
mkdirSync(dirname(DB_PATH), { recursive: true });

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');

db.exec(`
CREATE TABLE IF NOT EXISTS clientes (
  id        INTEGER PRIMARY KEY,
  cpf       TEXT NOT NULL UNIQUE,          -- só dígitos
  nome      TEXT NOT NULL,
  email     TEXT,
  telefone  TEXT,
  ativo     INTEGER NOT NULL DEFAULT 1,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS declaracoes (
  id                  INTEGER PRIMARY KEY,
  cliente_id          INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  exercicio           INTEGER NOT NULL,        -- ano da entrega (ex.: 2026)
  ano_base            INTEGER NOT NULL,        -- ano-calendário (ex.: 2025)
  retificadora        INTEGER NOT NULL DEFAULT 0,
  modelo              TEXT NOT NULL DEFAULT 'completa',   -- completa | simplificada
  status              TEXT NOT NULL DEFAULT 'em_andamento', -- em_andamento | transmitida | finalizada
  recibo              TEXT,
  data_transmissao    TEXT,
  -- Rendimentos (titular + dependentes)
  rend_tributaveis    REAL NOT NULL DEFAULT 0,
  rend_isentos        REAL NOT NULL DEFAULT 0,
  rend_exclusivos     REAL NOT NULL DEFAULT 0,
  -- Imposto
  imposto_devido      REAL NOT NULL DEFAULT 0,
  imposto_retido      REAL NOT NULL DEFAULT 0, -- IRRF + carnê-leão + complementar
  imposto_restituir   REAL NOT NULL DEFAULT 0,
  imposto_pagar       REAL NOT NULL DEFAULT 0,
  num_quotas          INTEGER NOT NULL DEFAULT 1,
  debito_automatico   INTEGER NOT NULL DEFAULT 0,
  -- Gastos / patrimônio (para o livro caixa)
  pagamentos_efetuados REAL NOT NULL DEFAULT 0, -- ficha "Pagamentos Efetuados"
  doacoes             REAL NOT NULL DEFAULT 0,
  resultado_rural     REAL NOT NULL DEFAULT 0,
  outros_recursos     REAL NOT NULL DEFAULT 0,
  bens_inicio         REAL NOT NULL DEFAULT 0, -- situação em 31/12 do ano anterior
  bens_fim            REAL NOT NULL DEFAULT 0, -- situação em 31/12 do ano-base
  dividas_inicio      REAL NOT NULL DEFAULT 0,
  dividas_fim         REAL NOT NULL DEFAULT 0,
  -- Situação na Receita
  malha               INTEGER NOT NULL DEFAULT 0,
  malha_motivo        TEXT,
  origem              TEXT,                    -- demo | json | dec | manual
  atualizado_em       TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (cliente_id, exercicio)
);

CREATE TABLE IF NOT EXISTS darfs (
  id              INTEGER PRIMARY KEY,
  declaracao_id   INTEGER NOT NULL REFERENCES declaracoes(id) ON DELETE CASCADE,
  quota           INTEGER NOT NULL,
  vencimento      TEXT NOT NULL,               -- AAAA-MM-DD
  valor           REAL NOT NULL,
  pago            INTEGER NOT NULL DEFAULT 0,
  data_pagamento  TEXT,
  UNIQUE (declaracao_id, quota)
);

CREATE TABLE IF NOT EXISTS sincronizadores (
  hostname        TEXT PRIMARY KEY,           -- nome do computador
  versao          TEXT,
  pasta           TEXT,                       -- pasta do programa IRPF monitorada
  arquivos        INTEGER NOT NULL DEFAULT 0, -- arquivos encontrados na última varredura
  enviados_total  INTEGER NOT NULL DEFAULT 0,
  pendentes       INTEGER NOT NULL DEFAULT 0, -- arquivos que falharam e serão reenviados
  ultimo_erro     TEXT,
  ultimo_envio    TEXT,
  ultimo_contato  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS arquivos_dec (
  id            INTEGER PRIMARY KEY,
  nome          TEXT NOT NULL,
  sha256        TEXT NOT NULL UNIQUE,
  cpf           TEXT,
  exercicio     INTEGER,
  conteudo      BLOB NOT NULL,
  recebido_em   TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

// Campos da ficha do escritório (vindos da planilha de clientes). Adicionados com
// ALTER TABLE para bancos criados antes desta versão.
const CAMPOS_CLIENTE = {
  tipo: "TEXT NOT NULL DEFAULT 'mensal'",   // mensal | avulso
  grupo: 'TEXT',
  informacoes: 'TEXT',
  procuracao_mabit: 'TEXT',
  procuracao_marcel: 'TEXT',
  certificado: 'TEXT',
  registro_ata_pago: 'TEXT',
  doc_recebidos: 'TEXT',
  honorarios_pagos: 'TEXT',
  obs: 'TEXT',
  origem: 'TEXT',
};
const existentes = new Set(db.prepare('PRAGMA table_info(clientes)').all().map((c) => c.name));
for (const [col, tipo] of Object.entries(CAMPOS_CLIENTE)) {
  if (!existentes.has(col)) db.exec(`ALTER TABLE clientes ADD COLUMN ${col} ${tipo}`);
}

db.exec(`
CREATE TABLE IF NOT EXISTS cliente_empresas (
  id          INTEGER PRIMARY KEY,
  cliente_id  INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  empresa     TEXT,
  cnpj        TEXT,               -- só dígitos
  UNIQUE (cliente_id, empresa, cnpj)
);
`);

export function tx(fn) {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
