// Execută cod T-SQL pe un Microsoft SQL Server real, într-o bază de date de test.
// Fiecare rulare: conexiune nouă (pregătită din timp) → tranzacție → date de pregătire → codul → citire rezultat → ROLLBACK.
const fs = require('fs');
const path = require('path');

const CONFIG_FILE = path.join(__dirname, '..', 'mssql.config.json');
const RUN_MS = 5000;
const MAX_ROWS = 5000;

class Unavailable extends Error {}

function config() {
  let c;
  try { c = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8').replace(/^\uFEFF/, '')); }
  catch (e) {
    throw new Unavailable(e.code === 'ENOENT' ? 'MS SQL nu este configurat: lipsește fișierul mssql.config.json (vezi README).' : 'Fișierul mssql.config.json nu este un JSON valid.');
  }
  // protecție: aplicația șterge obiectele din această bază, deci nu acceptă altă bază decât una de test
  if (!/^quizmaster/i.test(c.database || '')) throw new Unavailable('Baza de date din mssql.config.json trebuie să înceapă cu „QuizMaster” (bază de test separată).');
  return {
    server: c.server || 'localhost', port: c.port || 1433, user: c.user, password: c.password, database: c.database,
    connectionTimeout: 8000, requestTimeout: RUN_MS, pool: { max: 1, min: 0, idleTimeoutMillis: 600000 },
    options: { encrypt: c.encrypt !== false, trustServerCertificate: c.trustServerCertificate !== false, ...(c.instanceName ? { instanceName: c.instanceName } : {}) }
  };
}

// elimină comentariile, șirurile și identificatorii între [] sau "" (pentru verificarea cuvintelor cheie)
function stripSql(src) {
  let out = '', i = 0, depth = 0;
  const s = String(src);
  while (i < s.length) {
    const two = s.slice(i, i + 2), ch = s[i];
    if (depth) { if (two === '*/') { depth--; i += 2; } else if (two === '/*') { depth++; i += 2; } else i++; continue; }
    if (two === '/*') { depth = 1; i += 2; out += ' '; continue; }
    if (two === '--') { while (i < s.length && s[i] !== '\n') i++; continue; }
    if (ch === "'" || ch === '"' || ch === '[') {
      const end = ch === '[' ? ']' : ch;
      i++;
      while (i < s.length) { if (s[i] === end) { if (s[i + 1] === end) { i += 2; continue; } i++; break; } i++; }
      out += ' '; continue;
    }
    out += ch; i++;
  }
  return out;
}

const forbidden = code => (stripSql(code).match(/\b(COMMIT|ROLLBACK|TRAN|TRANSACTION|IMPLICIT_TRANSACTIONS|USE|SHUTDOWN|WAITFOR|xp_\w+)\b/i) || [])[0];
const batches = src => String(src || '').split(/^[ \t]*GO[ \t]*;?[ \t]*$/im).filter(b => b.trim());

const CLEANUP = `
DECLARE @s nvarchar(max) = N'';
SELECT @s += N'ALTER TABLE ' + QUOTENAME(SCHEMA_NAME(schema_id)) + N'.' + QUOTENAME(OBJECT_NAME(parent_object_id)) + N' DROP CONSTRAINT ' + QUOTENAME(name) + N';' FROM sys.foreign_keys;
SELECT @s += N'DROP ' + CASE type WHEN 'V' THEN N'VIEW ' WHEN 'P' THEN N'PROCEDURE ' WHEN 'U' THEN N'TABLE ' ELSE N'FUNCTION ' END
  + QUOTENAME(SCHEMA_NAME(schema_id)) + N'.' + QUOTENAME(name) + N';'
FROM sys.objects WHERE is_ms_shipped = 0 AND type IN ('V','P','U','FN','IF','TF')
ORDER BY CASE type WHEN 'V' THEN 1 WHEN 'P' THEN 2 WHEN 'U' THEN 4 ELSE 3 END;
EXEC (@s);`;

const cell = v => {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.toISOString().replace('T', ' ').replace(/(\.000)?Z$/, '').replace(/ 00:00:00$/, '');
  if (Buffer.isBuffer(v)) return '0x' + v.toString('hex');
  if (typeof v === 'number') return Number(v.toPrecision(12));
  return v;
};

async function exec(sql, tx, text, messages) {
  const req = new sql.Request(tx);
  req.arrayRowMode = true;
  if (messages) req.on('info', m => { if (messages.length < 200) messages.push(String(m.message)); });
  return req.batch(text);
}

// cu arrayRowMode, coloanele sunt atașate fiecărui set de rezultate (batch() nu le întoarce separat)
const toSets = res => (res.recordsets || []).map(rows => ({
  columns: (rows.columns || []).map(c => c.name),
  rows: rows.slice(0, MAX_ROWS).map(r => r.map(cell))
}));

// starea tabelelor și a view-urilor (pentru INSERT / UPDATE / DELETE / CREATE)
async function snapshot(sql, tx) {
  const cols = await exec(sql, tx, `SELECT TABLE_SCHEMA, TABLE_NAME, COLUMN_NAME, DATA_TYPE, CHARACTER_MAXIMUM_LENGTH, IS_NULLABLE
    FROM INFORMATION_SCHEMA.COLUMNS ORDER BY TABLE_SCHEMA, TABLE_NAME, ORDINAL_POSITION`);
  const tables = new Map();
  for (const [schema, name, col, type, len, nullable] of cols.recordsets[0] || []) {
    const key = `${schema}.${name}`;
    if (!tables.has(key)) tables.set(key, { schema, name, columns: [], types: [] });
    const t = tables.get(key);
    t.columns.push(col);
    t.types.push(`${type}${len ? `(${len})` : ''} ${nullable === 'NO' ? 'not null' : 'null'}`);
  }
  if (tables.size > 30) throw new Error('Prea multe tabele în baza de test.');
  const q = s => '[' + String(s).replace(/]/g, ']]') + ']';
  for (const t of tables.values()) {
    const res = await exec(sql, tx, `SELECT TOP ${MAX_ROWS} * FROM ${q(t.schema)}.${q(t.name)}`);
    t.rows = (res.recordsets[0] || []).map(r => r.map(cell));
  }
  return [...tables.values()];
}

// Conexiunea pentru rularea următoare se deschide din timp; fiecare rulare primește tot una nouă.
let spare = null; // { key, ready: Promise<pool | null> }

async function connect(sql, cfg) {
  const pool = new sql.ConnectionPool(cfg);
  pool.on('error', () => {});
  try { await pool.connect(); await pool.request().batch('SELECT 1'); }
  catch (e) { await pool.close().catch(() => {}); throw e; }
  return pool;
}

async function takeConnection(sql, cfg) {
  const s = spare; spare = null;
  if (s) {
    const pool = await s.ready;
    if (pool) {
      if (s.key === JSON.stringify(cfg)) {
        try { await pool.request().batch('SELECT 1'); return pool; } catch { /* conexiune veche: se deschide alta */ }
      }
      await pool.close().catch(() => {});
    }
  }
  return connect(sql, cfg);
}

function prepareSpare(sql, cfg) {
  spare = { key: JSON.stringify(cfg), ready: connect(sql, cfg).catch(() => null) };
}

async function runOnce(code, setup) {
  const bad = forbidden(code);
  if (bad) return { error: `Instrucțiunea „${bad.toUpperCase()}” nu este permisă în test.` };
  let sql;
  try { sql = require('mssql'); } catch { throw new Unavailable('Lipsește pachetul „mssql”. Rulează: npm install'); }
  const cfg = config();
  let pool;
  try { pool = await takeConnection(sql, cfg); }
  catch (e) { console.error('[mssql]', e.message); throw new Unavailable('Nu mă pot conecta la SQL Server: ' + e.message); }
  let tx = null;
  try {
    const messages = [];
    let before;
    try {
      await new sql.Request(pool).batch(CLEANUP);
      tx = new sql.Transaction(pool);
      tx.on('rollback', () => {});
      await tx.begin();
      for (const b of batches(setup)) await exec(sql, tx, b);
      before = await snapshot(sql, tx);
    } catch (e) {
      console.error('[mssql] pregătire:', e.message);
      throw new Unavailable('Eroare în datele de pregătire ale întrebării: ' + e.message);
    }
    const sets = [];
    let affected = 0;
    try {
      for (const b of batches(code)) {
        const res = await exec(sql, tx, b, messages);
        sets.push(...toSets(res));
        affected += (res.rowsAffected || []).reduce((a, n) => a + n, 0);
      }
      const state = await snapshot(sql, tx);
      const old = new Map(before.map(t => [`${t.schema}.${t.name}`, JSON.stringify(t)]));
      return { sets, messages, affected, state, changed: state.filter(t => old.get(`${t.schema}.${t.name}`) !== JSON.stringify(t)) };
    } catch (e) {
      if (e.code === 'ETIMEOUT') return { error: `Interogarea a depășit ${RUN_MS / 1000} secunde (ciclu infinit?).` };
      return { error: (e.lineNumber ? `Linia ${e.lineNumber}: ` : '') + e.message };
    }
  } finally {
    if (tx) await tx.rollback().catch(() => {});
    await pool.close().catch(() => {});
    prepareSpare(sql, cfg);
  }
}

// pe rând: toți elevii folosesc aceeași bază de test
let chain = Promise.resolve();
function run(code, setup) {
  const p = chain.then(() => runOnce(code, setup));
  chain = p.catch(() => {});
  return p;
}

module.exports = { run, stripSql, forbidden, Unavailable };
