// Rulare și verificare pentru întrebările „Cod / Task” în Python și MS SQL.
// Corect = codul elevului produce același REZULTAT ca soluția de referință a profesorului.
const crypto = require('crypto');
const python = require('./pyrunner');
const mssql = require('./mssqlrunner');
const { sameCode } = require('./codenorm');
const QMLock = require('../public/celock.js');

const RUN_LANGS = ['python', 'sql'];
const isRunnable = content => RUN_LANGS.includes(content?.language || 'python');
const hash = (...parts) => crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex');

const verdicts = new Map();   // răspuns verificat → corect / greșit
const references = new Map(); // rezultatul soluției de referință
const remember = (map, k, v) => { map.set(k, v); if (map.size > 5000) map.delete(map.keys().next().value); };

const keyOf = (content, code) => hash(content.language || 'python', content.expected_answer || '', content.setup_code || '', String(code).replace(/\r\n?/g, '\n').replace(/\s+$/, ''));
const peek = (content, code) => verdicts.get(keyOf(content, code));

// Același cod cu aceleași date nu se mai execută a doua oară. Nu se păstrează codul care depinde de
// moment sau de întâmplare, nici rulările cu eroare (o depășire de timp poate fi doar din cauza aglomerației).
const VOLATILE = {
  python: /\b(time|datetime|uuid|secrets|urandom|SystemRandom)\b|\bseed\s*\(/,
  sql: /\b(GETDATE|GETUTCDATE|SYSDATETIME|SYSUTCDATETIME|SYSDATETIMEOFFSET|CURRENT_TIMESTAMP|NEWID|NEWSEQUENTIALID|RAND|CRYPT_GEN_RANDOM)\b/i
};
const runs = new Map();

function execute(lang, code, setup) {
  const run = () => (lang === 'sql' ? mssql.run(code, setup) : python.run(code, setup));
  if (VOLATILE[lang].test(code + '\n' + setup)) return run();
  const k = hash(lang, code, setup);
  let p = runs.get(k);
  if (!p) {
    p = run();
    runs.set(k, p);
    if (runs.size > 500) runs.delete(runs.keys().next().value);
    p.then(r => { if (r.error) runs.delete(k); }, () => runs.delete(k));
  }
  return p;
}

async function reference(content) {
  const lang = content.language || 'python';
  const k = hash(lang, content.expected_answer, content.setup_code || '');
  if (!references.has(k)) {
    const p = execute(lang, content.expected_answer, content.setup_code || '').then(r => { if (r.error) references.delete(k); return r; });
    remember(references, k, p);
    p.catch(() => references.delete(k));
  }
  return references.get(k);
}

const lines = s => String(s || '').replace(/\r\n?/g, '\n').split('\n').map(l => l.replace(/\s+$/, '')).join('\n').replace(/\n+$/, '');

// Rezultatul Python se compară fără spații în plus și linii goale
const loose = s => lines(s).split('\n').map(l => l.trim().replace(/\s+/g, ' ')).filter(Boolean).join('\n');
// Soluția pare a fi program (nu doar rezultatul așteptat scris direct)
const looksLikeCode = s => /\b(print|input)\s*\(|^\s*(def|class|import|from|for|while|if|with|try)\b|^\s*[A-Za-z_]\w*\s*[-+*/]?=(?!=)/m.test(s);

/**
 * Python: soluția de referință poate fi un program (se compară ce afișează) sau direct rezultatul așteptat.
 */
function pythonVerdict(code, ref, r, expected) {
  if (expected.error && looksLikeCode(ref)) return 'manual'; // soluția profesorului are o eroare
  if (r.error) return 'wrong';
  const got = loose(r.out);
  const printed = expected.error ? '' : loose(expected.out);
  const isCode = looksLikeCode(ref);
  // codul identic cu soluția contează doar dacă soluția este un program (nu rezultatul scris direct)
  if ((printed || isCode) && !expected.error && sameCode(code, ref, 'python')) return 'correct';
  if (printed) return got === printed ? 'correct' : 'wrong';
  if (got && got === loose(ref)) return 'correct'; // referința este chiar rezultatul așteptat
  if (got && !isCode) return 'wrong';
  // referință fără cod (doar rezultat), iar programul elevului nu a afișat nimic
  return !got && !isCode && !/[(){}\[\];=]/.test(ref) ? 'wrong' : 'manual';
}

function sqlSignature(r, ordered) {
  const rows = list => { const out = list.map(x => JSON.stringify(x)); return ordered ? out : out.sort(); };
  return JSON.stringify({
    // numele coloanelor din SELECT nu contează; valorile, numărul de coloane și de rânduri contează
    sets: r.sets.map(s => ({ n: s.columns.length, rows: rows(s.rows) })),
    messages: r.messages,
    state: r.state.map(t => ({ name: `${t.schema}.${t.name}`.toLowerCase(), cols: t.columns.map(c => c.toLowerCase()), types: t.types, rows: t.rows.map(x => JSON.stringify(x)).sort() }))
      .sort((a, b) => a.name.localeCompare(b.name))
  });
}

function view(lang, r) {
  if (lang !== 'sql') return { output: r.display || '', error: r.error || null };
  if (r.error) return { error: r.error };
  const cut = s => ({ title: s.title, columns: s.columns, rows: s.rows.slice(0, 50), total: s.rows.length });
  return {
    error: null,
    output: r.messages.join('\n'),
    tables: [
      ...r.sets.slice(0, 5).map(cut),
      ...r.changed.slice(0, 5).map(t => cut({ title: `Tabelul ${t.name} după rulare`, columns: t.columns, rows: t.rows }))
    ],
    affected: r.affected
  };
}

/**
 * Rulează codul și îl compară cu soluția profesorului.
 * status: 'correct' | 'wrong' | 'manual' (nu se poate verifica automat) | 'unavailable' (problemă de server)
 */
async function evaluate(content, code) {
  const lang = content.language || 'python';
  // liniile blocate de profesor trebuie să fie neschimbate (altfel elevul a ocolit editorul)
  if (content.locked_lines?.length && !QMLock.intact(code, content.starter_code || '', content.locked_lines)) {
    return { status: 'wrong', view: { error: 'Liniile blocate din cod au fost modificate.', output: '' } };
  }
  const ref = String(content.expected_answer || '');
  try {
    const r = await execute(lang, String(code), content.setup_code || '');
    const out = { view: view(lang, r), status: 'manual' };
    if (!ref.trim()) return out;
    const expected = await reference(content);
    if (lang === 'python') out.status = pythonVerdict(String(code), ref, r, expected);
    else if (expected.error) { console.error('[cod] soluția de referință dă eroare:', expected.error); return out; }
    else if (r.error) out.status = 'wrong';
    else if (lang === 'sql') {
      const ordered = /\border\s+by\b/i.test(mssql.stripSql(ref).replace(/\bover\s*\([^)]*\)/gi, ''));
      out.status = sqlSignature(r, ordered) === sqlSignature(expected, ordered) ? 'correct' : 'wrong';
    }
    if (out.status !== 'manual') remember(verdicts, keyOf(content, code), out.status === 'correct');
    return out;
  } catch (e) {
    console.error('[cod]', e.message);
    // fără SQL Server: codul identic cu soluția (spațiile, majusculele și comentariile nu contează) se notează corect;
    // orice altă variantă rămâne „de notat" pentru profesor (nu se dă niciodată „greșit" fără rulare)
    if (lang === 'sql' && ref.trim() && sameCode(String(code), ref, 'sql')) remember(verdicts, keyOf(content, code), true);
    return { status: 'unavailable', message: e.message, view: null };
  }
}

module.exports = { RUN_LANGS, isRunnable, evaluate, peek, prepare: () => python.prepare() };
