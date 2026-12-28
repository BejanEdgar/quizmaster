const express = require('express');
const http = require('http');
const crypto = require('crypto');
const { Server } = require('socket.io');
const Datastore = require('nedb-promises');
const { randomUUID: uuidv4 } = require('crypto');
const path = require('path');
const fs = require('fs');
const zlib = require('zlib');

const app = express();
app.disable('x-powered-by');
const server = http.createServer(app);
const io = new Server(server);

// ===== CONFIG =====
// Accesul profesorului:
//  - fără TEACHER_PASSWORD: doar de pe calculatorul pe care rulează serverul (localhost)
//  - cu TEACHER_PASSWORD: de oriunde, după autentificare cu parolă
const TEACHER_PASSWORD = process.env.TEACHER_PASSWORD || '';
const GRACE_MS = 15000;           // toleranță la predare după expirarea timpului
// termenul unui elev: începutul + limita testului + timpul suplimentar dat de profesor (+5 min)
const deadlineOf = (ss, limit) => ss.start_ts + limit * 60000 + (ss.extra_ms || 0);
const MAX_EVENTS_PER_STUDENT = 500;
const MAX_ANSWERS_BYTES = 200 * 1024;

process.on('unhandledRejection', e => console.error('[unhandledRejection]', e));

// ===== DATABASE (nedb-promises - pure JS, no compilation needed) =====
const dataDir = path.join(__dirname, 'data');
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir);

// ===== Imagini în întrebări =====
const uploadsDir = path.join(dataDir, 'uploads');
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir);
const MAX_IMAGES_PER_Q = 6;
const IMG_URL_RE = /^\/uploads\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|gif|webp)$/;
// tipul real al imaginii se deduce din conținut (nu din numele/antetul trimis de client); SVG nu e acceptat (poate conține scripturi)
function imageExt(b) {
  if (!Buffer.isBuffer(b) || b.length < 12) return null;
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47) return 'png';
  if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return 'jpg';
  if (b.slice(0, 4).toString('latin1') === 'GIF8') return 'gif';
  if (b.slice(0, 4).toString('latin1') === 'RIFF' && b.slice(8, 12).toString('latin1') === 'WEBP') return 'webp';
  return null;
}
function saveImage(buf) {
  const ext = imageExt(buf);
  if (!ext) return null;
  const name = `${crypto.randomUUID()}.${ext}`;
  fs.writeFileSync(path.join(uploadsDir, name), buf);
  return '/uploads/' + name;
}

const db = {
  tests:    new Datastore({ filename: path.join(dataDir, 'tests.db'),    autoload: true }),
  questions:new Datastore({ filename: path.join(dataDir, 'questions.db'),autoload: true }),
  sessions: new Datastore({ filename: path.join(dataDir, 'sessions.db'), autoload: true }),
  ss:       new Datastore({ filename: path.join(dataDir, 'ss.db'),       autoload: true }),
  folders:  new Datastore({ filename: path.join(dataDir, 'folders.db'),  autoload: true }), // mape pentru teste
  groups:   new Datastore({ filename: path.join(dataDir, 'groups.db'),   autoload: true }), // grupe de elevi (liste de nume)
  trash:    new Datastore({ filename: path.join(dataDir, 'trash.db'),    autoload: true })  // coș de gunoi: teste și întrebări șterse (30 de zile)
};

db.tests.ensureIndex({ fieldName: 'id', unique: true });
db.folders.ensureIndex({ fieldName: 'id', unique: true });
db.groups.ensureIndex({ fieldName: 'id', unique: true });
db.trash.ensureIndex({ fieldName: 'id', unique: true });
db.questions.ensureIndex({ fieldName: 'id', unique: true });
db.questions.ensureIndex({ fieldName: 'test_id' });
db.sessions.ensureIndex({ fieldName: 'id', unique: true });
db.sessions.ensureIndex({ fieldName: 'code' });
db.ss.ensureIndex({ fieldName: 'id', unique: true });
db.ss.ensureIndex({ fieldName: 'session_id' });

// NeDB doar adaugă linii la fișier; compactarea după sesiune îl readuce la dimensiunea reală
function compactDb() {
  lastCompact = Date.now();
  for (const d of [db.ss, db.sessions]) d.__original?.compactDatafileAsync?.().catch(e => console.error('[compact]', e.message));
}
// În timpul unei sesiuni active, fiecare salvare a unui elev adaugă în ss.db o copie întreagă a documentului lui
// (la 40 de elevi: ~17 MB în 90 s). Compactarea periodică ține fișierul mic, ca o repornire în mijlocul testului
// să încarce rapid datele (un fișier de sute de MB se încarcă greu sau deloc).
const COMPACT_EVERY_MS = 3 * 60 * 1000;
let lastCompact = Date.now();

// ===== HELPERS =====
const nowIso = () => new Date().toISOString();

// Datele vechi (v3) sunt salvate ca "dd.mm.yyyy, hh:mm:ss"; cele noi sunt ISO.
const tsOf = s => {
  if (!s) return 0;
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) { const t = Date.parse(s); return isNaN(t) ? 0 : t; }
  const m = /^(\d{2})\.(\d{2})\.(\d{4}),?\s+(\d{2}):(\d{2}):(\d{2})/.exec(s);
  return m ? new Date(+m[3], +m[2] - 1, +m[1], +m[4], +m[5], +m[6]).getTime() : 0;
};

const shuffle = (arr, rng = Math.random) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

// Amestecare deterministă (aceeași ordine a variantelor după reîncărcarea paginii)
function rngFor(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) { h = Math.imul(h ^ str.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  h = Math.imul(h ^ (h >>> 16), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909);
  let a = (h ^= h >>> 16) >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Normalizare pentru comparare text: fără diacritice (ă â î ș ş ț ţ), fără majuscule, spații comprimate
const norm = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
// Completare: pe lângă majuscule, diacritice și spații în plus, nu contează nici cratima / spațiul dintre litere
// (wifi = Wi-Fi = Wi Fi, email = e-mail) și nici punctuația de la final („Wi-Fi.”). Minusul din fața unui număr
// rămâne important (−5 ≠ 5), la fel cifrele despărțite (1-2 ≠ 12).
const BLANK_JOIN = /(\p{L})[\s\-\u00AD\u2010-\u2015]+(?=\p{L})/gu, BLANK_END = /[\s.,;:!?\u2026]+$/u;
const normBlank = s => norm(s).replace(/[\u2212\u2010-\u2015]/g, '-').replace(BLANK_END, '').replace(BLANK_JOIN, '$1'); // −5 (minus tipografic) = -5

const generateCode = async () => {
  let code;
  do {
    code = String(crypto.randomInt(100000, 1000000));
    const existing = await db.sessions.findOne({ code, status: { $ne: 'ended' } });
    if (!existing) break;
  } while (true);
  return code;
};

const DEFAULT_SETTINGS = {
  shuffle_questions: true,
  shuffle_answers: true,
  display_mode: 'single',
  show_results: 'full',
  disable_right_click: false,
  disable_copy_paste: false,
  require_fullscreen: false,
  max_violations: 0,
  time_limit: 0,
  instant_feedback: true,
  certiport_mode: false, // examen ca la Certiport: fără feedback instant, 50 min implicit, scor din 1000 (admis de la 700)
  pick_count: 0,         // câte întrebări primește fiecare elev, alese aleator din toate (0 = toate)
  auto_end: false        // sesiunea se încheie singură când toți elevii au terminat
};

function normalizeSettings(s = {}) {
  const int = (v, min, max) => Math.min(max, Math.max(min, parseInt(v) || 0));
  const cert = !!s.certiport_mode;
  return {
    shuffle_questions: s.shuffle_questions !== false,
    shuffle_answers: s.shuffle_answers !== false,
    display_mode: s.display_mode === 'all' ? 'all' : 'single',
    show_results: ['full', 'score_only', 'none'].includes(s.show_results) ? s.show_results : 'full',
    disable_right_click: !!s.disable_right_click,
    disable_copy_paste: !!s.disable_copy_paste,
    require_fullscreen: !!s.require_fullscreen,
    max_violations: int(s.max_violations, 0, 50),
    time_limit: int(s.time_limit, 0, 600) || (cert ? 50 : 0),
    instant_feedback: !cert && s.instant_feedback !== false,
    certiport_mode: cert,
    pick_count: int(s.pick_count, 0, 300),
    auto_end: !!s.auto_end
  };
}
// scorul în stil Certiport: aceeași proporție pe o scară până la 1000; admis de la 700
const CERT_PASS = 700;
const certOf = (score, max) => { const scaled = max > 0 ? Math.round((score / max) * 1000) : 0; return { scaled, pass: scaled >= CERT_PASS }; };
// ordinea întrebărilor pentru un elev: opțional doar N întrebări, apoi amestecate dacă testul cere.
// Amestecare echilibrată: ține minte ce au primit ceilalți elevi din sesiune, astfel încât aceeași întrebare
// să cadă cât mai rar pe aceeași poziție (colegii de bancă nu văd aceeași întrebare în același timp),
// iar la „N întrebări” să fie folosite pe rând toate întrebările testului. Egalitățile se rup aleator.
const usageOf = orders => { const u = { pos: new Map(), use: new Map() }; for (const o of orders) noteOrder(u, o); return u; };
function noteOrder(u, order) {
  order.forEach((id, i) => { const k = i + ':' + id; u.pos.set(k, (u.pos.get(k) || 0) + 1); u.use.set(id, (u.use.get(id) || 0) + 1); });
}
function pickOrder(allQs, settings, u = usageOf([])) {
  let ids = allQs.map(q => q.id);
  const n = settings.pick_count;
  if (n > 0 && n < ids.length) { // întâi cele primite de cei mai puțini elevi
    const keep = new Set(shuffle(ids).sort((a, b) => (u.use.get(a) || 0) - (u.use.get(b) || 0)).slice(0, n));
    ids = ids.filter(id => keep.has(id));
  }
  let order = ids;
  if (settings.shuffle_questions) { // câteva încercări, se păstrează cea cu cele mai puține suprapuneri
    let bestCost = Infinity;
    for (let t = 0; t < 8 && bestCost; t++) {
      const left = shuffle(ids), cand = [];
      let cost = 0;
      for (let i = 0; i < ids.length; i++) { // pe fiecare poziție: întrebarea pusă cel mai rar acolo
        let best = 0, bc = Infinity;
        for (let j = 0; j < left.length && bc; j++) { const c = u.pos.get(i + ':' + left[j]) || 0; if (c < bc) { bc = c; best = j; } }
        cost += bc * bc;
        cand.push(left.splice(best, 1)[0]);
      }
      if (cost < bestCost) { bestCost = cost; order = cand; }
    }
  }
  noteOrder(u, order);
  return order;
}

const studentSettings = s => ({
  display_mode: s.display_mode,
  time_limit: s.time_limit,
  disable_right_click: s.disable_right_click,
  disable_copy_paste: s.disable_copy_paste,
  require_fullscreen: s.require_fullscreen,
  max_violations: s.max_violations,
  instant_feedback: s.instant_feedback,
  certiport_mode: s.certiport_mode
});

// ===== ACCES PROFESOR =====
const teacherTokens = new Map(); // token -> expirare (ms)
const isLoopback = ip => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
const parseCookies = (h = '') => Object.fromEntries(h.split(';').map(c => c.trim()).filter(Boolean).map(c => { const i = c.indexOf('='); return [c.slice(0, i), decodeURIComponent(c.slice(i + 1))]; }));

// IP-ul real al clientului: în spatele unui tunel/proxy local (ex. Cloudflare Tunnel) conexiunea directă vine de pe localhost,
// iar adresa reală e în antetul pus de proxy.
const viaProxy = h => !!(h && (h['cf-connecting-ip'] || h['x-forwarded-for']));
function clientIp(addr, headers) {
  if (isLoopback(addr) && headers) {
    const f = headers['cf-connecting-ip'] || String(headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (f) return f;
  }
  return addr;
}

function isTeacher(addr, cookieHeader, headers) {
  if (TEACHER_PASSWORD) {
    const tok = parseCookies(cookieHeader).qm_teacher;
    const exp = tok && teacherTokens.get(tok);
    if (exp && exp > Date.now()) return true;
    if (exp) teacherTokens.delete(tok);
    return false;
  }
  // fără parolă: doar localhost real, nu și cererile care vin printr-un proxy/tunel
  return isLoopback(addr) && !viaProxy(headers);
}

// limitare încercări greșite pe minut, pentru fiecare IP
// Parola profesorului: 10. Codul sesiunii: 40, pentru că prin tunelul online toată clasa poate ieși pe internet
// cu ACELAȘI IP (rețeaua școlii) – cu limita 10, câțiva elevi care greșesc codul blocau intrarea tuturor.
function limiter(max) {
  const map = new Map(); // ip -> { n, reset }
  return {
    blocked: ip => { const f = map.get(ip); return !!f && f.reset > Date.now() && f.n >= max; },
    fail: ip => { const f = map.get(ip); if (!f || f.reset <= Date.now()) map.set(ip, { n: 1, reset: Date.now() + 60000 }); else f.n++; },
    prune: now => { for (const [k, f] of map) if (f.reset <= now) map.delete(k); }
  };
}
const loginLimit = limiter(10);
const joinLimit = limiter(40);

// Blochează cererile cross-site (CSRF / WebSocket hijacking)
function sameOrigin(origin, host) {
  if (!origin) return true; // cereri non-browser sau same-origin simple
  try { return new URL(origin).host === host; } catch { return false; }
}

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});
app.use(express.json({ limit: '1mb' }));

app.post('/api/login', (req, res) => {
  if (!TEACHER_PASSWORD) return res.status(400).json({ error: 'Autentificarea cu parolă nu este activată (setează TEACHER_PASSWORD).' });
  if (!sameOrigin(req.headers.origin, req.headers.host)) return res.status(403).json({ error: 'Origine nepermisă.' });
  const ip = clientIp(req.socket.remoteAddress, req.headers);
  if (loginLimit.blocked(ip)) return res.status(429).json({ error: 'Prea multe încercări. Așteaptă un minut.' });
  const h = s => crypto.createHash('sha256').update(String(s ?? '')).digest();
  if (!crypto.timingSafeEqual(h(req.body?.password), h(TEACHER_PASSWORD))) {
    loginLimit.fail(ip);
    return res.status(401).json({ error: 'Parolă greșită.' });
  }
  const token = crypto.randomBytes(24).toString('hex');
  teacherTokens.set(token, Date.now() + 12 * 3600 * 1000);
  res.setHeader('Set-Cookie', `qm_teacher=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${12 * 3600}`);
  res.json({ ok: true });
});

const LOGIN_PAGE = `<!DOCTYPE html><html lang="ro"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>QuizMaster – Autentificare</title><link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>🎓</text></svg>">
<style>body{font-family:system-ui,sans-serif;background:#F1F5F9;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0}
form{background:#fff;padding:32px;border-radius:14px;box-shadow:0 4px 20px rgba(0,0,0,.1);width:320px}h1{font-size:20px;margin:0 0 16px;color:#4F46E5}
input{width:100%;box-sizing:border-box;padding:10px 12px;border:1.5px solid #E2E8F0;border-radius:8px;font-size:15px;margin-bottom:12px}
button{width:100%;padding:10px;border:0;border-radius:8px;background:#4F46E5;color:#fff;font-size:15px;font-weight:600;cursor:pointer}#e{color:#B91C1C;font-size:13px;margin-top:10px;min-height:16px}</style></head>
<body><form id="f"><h1><svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="#4F46E5" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-6px;margin-right:6px"><path d="M21.42 10.92a1 1 0 0 0-.02-1.84L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.83l8.57 3.91a2 2 0 0 0 1.66 0z"/><path d="M22 10v6"/><path d="M6 12.5V16a6 3 0 0 0 12 0v-3.5"/></svg>QuizMaster – Profesor</h1><input type="password" id="p" placeholder="Parola" autofocus><button>Intră</button><div id="e"></div></form>
<script>document.getElementById('f').onsubmit=async e=>{e.preventDefault();const r=await fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:document.getElementById('p').value})});
if(r.ok)location.reload();else document.getElementById('e').textContent=(await r.json()).error||'Eroare';};</script></body></html>`;

const FORBIDDEN_PAGE = `<!DOCTYPE html><html lang="ro"><head><meta charset="UTF-8"><title>Acces interzis</title></head>
<body style="font-family:system-ui,sans-serif;max-width:520px;margin:60px auto;padding:0 16px">
<h2><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-5px;margin-right:6px"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>Acces interzis</h2><p>Pagina profesorului poate fi deschisă doar de pe calculatorul pe care rulează serverul.
Elevii trebuie să folosească <a href="/student.html">/student.html</a>.</p>
<p style="color:#64748B;font-size:14px">Administratorul poate permite accesul de pe alte dispozitive pornind serverul cu variabila <code>TEACHER_PASSWORD</code>.</p></body></html>`;

// Paginile se trimit comprimate (gzip); varianta comprimată se ține în memorie cât timp fișierul nu se schimbă
const gzCache = new Map();
function sendCompressed(req, res, next, name) {
  const file = path.join(__dirname, 'public', name);
  res.setHeader('Vary', 'Accept-Encoding');
  if (!req.acceptsEncodings('gzip')) return res.sendFile(file);
  fs.stat(file, (err, st) => {
    if (err) return next();
    let c = gzCache.get(name);
    try {
      if (!c || c.mtime !== st.mtimeMs) { c = { mtime: st.mtimeMs, data: zlib.gzipSync(fs.readFileSync(file)) }; gzCache.set(name, c); }
    } catch (e) { return next(e); }
    res.type(path.extname(name));
    res.setHeader('Content-Encoding', 'gzip');
    if (!res.getHeader('Cache-Control')) res.setHeader('Cache-Control', 'public, max-age=0');
    res.send(c.data);
  });
}

app.get('/teacher.html', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  if (isTeacher(req.socket.remoteAddress, req.headers.cookie, req.headers)) return sendCompressed(req, res, next, 'teacher.html');
  res.status(401).send(TEACHER_PASSWORD ? LOGIN_PAGE : FORBIDDEN_PAGE);
});
app.get('/', (req, res) => res.redirect('/student.html'));
['student.html', 'qmzoom.js', 'coderun.js', 'i18n.js', 'celock.js', 'qrich.js', 'qextra.js'].forEach(name => app.get('/' + name, (req, res, next) => sendCompressed(req, res, next, name)));
app.use(express.static(path.join(__dirname, 'public'), { index: false }));
app.use('/uploads', express.static(uploadsDir, {
  index: false, dotfiles: 'deny', maxAge: '7d', immutable: true,
  setHeaders: res => { res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Content-Security-Policy', "default-src 'none'"); }
}));

// Toate rutele API sunt doar pentru profesor (elevii folosesc exclusiv socket-ul)
app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!isTeacher(req.socket.remoteAddress, req.headers.cookie, req.headers)) return res.status(401).json({ error: 'Acces interzis.' });
  if (!['GET', 'HEAD'].includes(req.method) && !sameOrigin(req.headers.origin, req.headers.host)) return res.status(403).json({ error: 'Origine nepermisă.' });
  next();
});

// ===== GRADING =====
const { sameCode } = require('./lib/codenorm');
const coderun = require('./lib/coderun');
// întrebare de cod cu soluție de referință → se notează automat; fără soluție → rămâne notare manuală
// limbajul „text” nu se rulează și nu se compară automat: soluția e doar referință, iar profesorul notează
const hasCodeRef = content => content?.language !== 'text' && typeof content?.expected_answer === 'string' && content.expected_answer.trim() !== '';
const isEmptyAnswer = a => a === undefined || a === null || a === '' || (Array.isArray(a) && !a.length) ||
  (typeof a === 'object' && !Array.isArray(a) && !Object.keys(a).length);

function getCorrectAnswer(type, content) {
  switch (type) {
    case 'multiple_choice_single': return content.options?.find(o => o.correct)?.id || null;
    case 'multiple_choice_multiple': return content.options?.filter(o => o.correct).map(o => o.id) || [];
    case 'true_false': return content.correct_answer;
    case 'fill_blank': return content.correct_answer;
    case 'open_question':
    case 'code_task': return content.expected_answer || '';
    case 'matching': {
      const m = {};
      (content.pairs || []).forEach(p => { m[p.left_id] = p.right_id; });
      return m;
    }
    default: return QMX.has(type) ? QMX.correctAnswer(type, content) : null;
  }
}

function grade(question, answer) {
  const { type, content } = question;
  const noAns = { correct: (type === 'open_question' || (type === 'code_task' && !hasCodeRef(content))) ? null : false, partial: 0, correct_answer: getCorrectAnswer(type, content) };
  if (isEmptyAnswer(answer)) return noAns;

  switch (type) {
    case 'multiple_choice_single': {
      const correct = content.options.find(o => o.correct);
      const ok = correct?.id === answer;
      return { correct: ok, partial: ok ? 1 : 0, correct_answer: correct?.id };
    }
    case 'multiple_choice_multiple': {
      const cIds = content.options.filter(o => o.correct).map(o => o.id).sort();
      const aIds = [...new Set(Array.isArray(answer) ? answer : [])].sort();
      const ok = JSON.stringify(cIds) === JSON.stringify(aIds);
      // punctaj proporțional: (corecte bifate − greșite bifate) / total corecte, minim 0
      const hits = aIds.filter(id => cIds.includes(id)).length;
      const wrong = aIds.length - hits;
      const partial = ok ? 1 : (cIds.length ? Math.max(0, (hits - wrong) / cIds.length) : 0);
      return { correct: ok, partial, correct_answer: cIds };
    }
    case 'true_false': {
      const ok = answer === content.correct_answer;
      return { correct: ok, partial: ok ? 1 : 0, correct_answer: content.correct_answer };
    }
    case 'fill_blank': {
      const accepted = [content.correct_answer, ...(content.accepted_answers || [])].map(normBlank);
      const ok = accepted.includes(normBlank(answer));
      return { correct: ok, partial: ok ? 1 : 0, correct_answer: content.correct_answer };
    }
    case 'code_task': {
      // Python / MS SQL: verdictul vine din rularea codului (vezi lib/coderun.js); null = neverificat încă / manual
      // alte limbaje (teste mai vechi): se compară textul cu soluția profesorului
      if (!hasCodeRef(content)) return { correct: null, partial: 0, correct_answer: content.expected_answer || '' };
      const ok = coderun.isRunnable(content) ? coderun.peek(content, answer) : sameCode(answer, content.expected_answer, content.language);
      if (ok === undefined) return { correct: null, partial: 0, correct_answer: content.expected_answer };
      return { correct: ok, partial: ok ? 1 : 0, correct_answer: content.expected_answer };
    }
    case 'open_question': // se notează manual de profesor
      return { correct: null, partial: 0, correct_answer: content.expected_answer || '' };
    case 'matching': {
      if (typeof answer !== 'object' || Array.isArray(answer)) return noAns;
      let hits = 0;
      const correctMap = {};
      for (const pair of (content.pairs || [])) {
        if (answer[pair.left_id] === pair.right_id) hits++;
        correctMap[pair.left_id] = pair.right_id;
      }
      const total = content.pairs?.length || 1;
      const partial = hits / total;
      return { correct: partial === 1, partial, correct_answer: correctMap };
    }
    default: return QMX.has(type) ? QMX.grade(type, content, answer) : noAns; // cod cu liste, ordonare, Da/Nu, zone pe imagine
  }
}

// ===== CE PRIMEȘTE ELEVUL (fără niciun răspuns corect) =====
function sanitizeForStudent(q, ssId, shuffleAnswers) {
  const c = q.content;
  const rng = rngFor(`${ssId}:${q.id}`);
  const content = { question: c.question };
  if (c.question_html) content.question_html = c.question_html;
  if (Array.isArray(c.images) && c.images.length) content.images = c.images;
  if (q.type === 'code_task') {
    content.language = c.language || 'python'; content.starter_code = c.starter_code || ''; content.auto = hasCodeRef(c);
    if (Array.isArray(c.locked_lines) && c.locked_lines.length) content.locked_lines = c.locked_lines;
    content.run = coderun.isRunnable(c);
    if (content.run && content.language === 'sql') content.setup_code = c.setup_code || ''; // elevul vede tabelele
    if (content.run && content.language === 'python') coderun.prepare();
  }

  if (q.type === 'multiple_choice_single' || q.type === 'multiple_choice_multiple') {
    let opts = (c.options || []).map(({ id, text }) => ({ id, text }));
    if (shuffleAnswers) opts = shuffle(opts, rng);
    content.options = opts;
  } else if (q.type === 'matching') {
    const pairs = c.pairs || [];
    const lefts = pairs.map(p => ({ id: p.left_id, text: p.left }));
    let rights = shuffle(pairs.map(p => ({ id: p.right_id, text: p.right })), rng);
    // coloana din dreapta nu apare niciodată în aceeași ordine ca stânga
    if (rights.length > 1 && rights.every((r, i) => r.id === pairs[i].right_id)) rights.push(rights.shift());
    content.lefts = lefts;
    content.rights = rights;
  } else if (QMX.has(q.type)) Object.assign(content, QMX.forStudent(q.type, c, rng));
  return { id: q.id, type: q.type, points: q.points, content };
}

// Feedback instant: ce vede elevul după verificarea unui răspuns (corect/greșit/parțial + marcaje pe variante)
function buildFeedback(q, answer, r, settings) {
  const points = round6(r.partial * q.points);
  const status = r.partial >= 1 ? 'correct' : r.partial > 0 ? 'partial' : 'wrong';
  const marks = {};
  if (q.type === 'multiple_choice_single' || q.type === 'multiple_choice_multiple') {
    const cIds = new Set(q.content.options.filter(o => o.correct).map(o => o.id));
    (Array.isArray(answer) ? answer : [answer]).forEach(id => { marks[id] = cIds.has(id) ? 'ok' : 'bad'; });
  } else if (q.type === 'true_false') {
    marks[String(answer)] = answer === q.content.correct_answer ? 'ok' : 'bad';
  } else if (q.type === 'matching') {
    for (const p of (q.content.pairs || [])) marks[p.left_id] = answer?.[p.left_id] === p.right_id ? 'ok' : 'bad';
  } else if (QMX.has(q.type)) Object.assign(marks, QMX.marks(q.type, q.content, answer));
  const fb = { status, points, max: q.points, marks };
  if (settings.show_results === 'full') fb.correct_answer = r.correct_answer;
  return fb;
}

async function studentPayload(ss, session, test) {
  const settings = normalizeSettings(test?.settings);
  const base = { ok: true, id: ss.id, code: session.code, student_name: ss.student_name, session_status: session.status, require_fullscreen: settings.require_fullscreen };
  if (session.status !== 'active') return base;
  const all = await db.questions.find({ test_id: session.test_id });
  const map = {}; all.forEach(q => { map[q.id] = q; });
  const questions = (ss.question_order || []).map(id => map[id]).filter(Boolean)
    .map(q => sanitizeForStudent(q, ss.id, settings.shuffle_answers));
  const limit = settings.time_limit;
  return {
    ...base,
    questions,
    settings: studentSettings(settings),
    time_left: limit > 0 && ss.start_ts ? Math.max(0, Math.ceil((deadlineOf(ss, limit) - Date.now()) / 1000)) : null,
    answers: { ...(ss.draft_answers || {}), ...Object.fromEntries(Object.entries(ss.checked || {}).map(([id, c]) => [id, c.answer])) },
    checked: Object.fromEntries(Object.entries(ss.checked || {}).map(([id, c]) => [id, c.fb])),
    nav: ss.draft_nav || null
  };
}

// ===== REZUMAT PENTRU PROFESOR =====
const NON_VIOLATION = new Set(['returned', 'rejoin', 'rejoin_other']);
const SERVER_EVENTS = new Set(['rejoin', 'rejoin_other']); // le scrie doar serverul, nu pagina elevului
const pendingManual = ss => Object.values(ss.answers || {}).filter(a => a.correct === null && !isEmptyAnswer(a.student_answer) && !a.graded_manually).length;
const round6 = n => Math.round(n * 1e6) / 1e6;
const pctOf = ss => ss.max_score > 0 ? Math.round((ss.score / ss.max_score) * 100) : 0;
const pctExact = (score, max) => max > 0 ? Math.round((score / max) * 1e6) / 1e4 : 0; // ex. 50.5868

// ===== PROGRES LIVE (doar pentru profesor): corect / greșit / parțial / sărit / nerăspuns =====
const qCache = new Map(); // test_id -> { at, list }
async function getQuestions(testId) {
  const c = qCache.get(testId);
  if (c && Date.now() - c.at < 5000) return c.list;
  const list = await db.questions.find({ test_id: testId });
  qCache.set(testId, { at: Date.now(), list });
  return list;
}
const tally = items => {
  const n = st => items.filter(i => i.st === st).length;
  return {
    q: items,
    correct: n('correct'), wrong: n('wrong'), partial: n('partial'), pending: n('pending'),
    skipped: n('skipped'), unanswered: n('unanswered'),
    answered: items.filter(i => ['correct', 'wrong', 'partial', 'pending'].includes(i.st)).length,
    total: items.length,
    live_score: round6(items.reduce((a, i) => a + (i.pts || 0), 0)),
    live_max: items.reduce((a, i) => a + (i.max || 0), 0)
  };
};
// în timpul testului: se calculează din răspunsurile salvate (profesorul vede corectitudinea chiar dacă elevul nu a verificat)
function progressLive(ss, qMap) {
  const skipped = new Set(ss.draft_nav?.skipped || []);
  const items = (ss.question_order || []).filter(id => qMap[id]).map(id => {
    const q = qMap[id];
    const c = ss.checked?.[id];
    if (c && typeof c.teacher_points === 'number') { // notat de profesor în timpul testului
      const p = c.teacher_points;
      return { id, st: p >= q.points ? 'correct' : p > 0 ? 'partial' : 'wrong', pts: p, max: q.points, chk: 1, tg: 1 };
    }
    const ans = c ? c.answer : ss.draft_answers?.[id];
    if (isEmptyAnswer(ans)) return { id, st: skipped.has(id) ? 'skipped' : 'unanswered', pts: 0, max: q.points };
    if (q.type === 'open_question' || (q.type === 'code_task' && !hasCodeRef(q.content))) return { id, st: 'pending', pts: 0, max: q.points };
    const r = grade(q, ans);
    if (r.correct === null) return { id, st: 'pending', pts: 0, max: q.points };
    const st = r.partial >= 1 ? 'correct' : r.partial > 0 ? 'partial' : 'wrong';
    return { id, st, pts: round6(r.partial * q.points), max: q.points, chk: ss.checked?.[id] ? 1 : 0 };
  });
  return tally(items);
}
// după predare: din răspunsurile notate
function progressFinal(ss) {
  const skipped = new Set(ss.skipped_ids || []);
  const items = (ss.question_order || []).filter(id => ss.answers?.[id]).map(id => {
    const a = ss.answers[id];
    const base = { id, pts: a.points_earned || 0, max: a.max_points };
    if (isEmptyAnswer(a.student_answer)) return { ...base, st: skipped.has(id) ? 'skipped' : 'unanswered', pts: 0 };
    if (a.correct === null) {
      if (!a.graded_manually) return { ...base, st: 'pending', pts: 0 };
      return { ...base, st: base.pts >= base.max ? 'correct' : base.pts > 0 ? 'partial' : 'wrong' };
    }
    if (a.graded_manually) return { ...base, st: base.pts >= base.max ? 'correct' : base.pts > 0 ? 'partial' : 'wrong' };
    return { ...base, st: a.correct ? 'correct' : base.pts > 0 ? 'partial' : 'wrong' };
  });
  return tally(items);
}
// progresul live se ține doar în memorie (nu se mai scrie în baza de date la fiecare salvare)
const liveProgress = new Map(); // ssId -> progres
async function refreshProgress(ssId) {
  try {
    const ss = await db.ss.findOne({ id: ssId });
    if (!ss || ss.status === 'completed') return;
    const session = await db.sessions.findOne({ id: ss.session_id });
    if (!session) return;
    const qMap = {}; (await getQuestions(session.test_id)).forEach(q => { qMap[q.id] = q; });
    const progress = progressLive(ss, qMap);
    liveProgress.set(ssId, progress);
    toTeacher(ss.session_id, 'student_progress', { id: ssId, progress });
  } catch (e) { console.error(e); }
}
const questionList = async testId => (await getQuestions(testId)).slice().sort((x, y) => x.order_num - y.order_num)
  .map((q, i) => ({ id: q.id, n: i + 1, type: q.type, text: String(q.content?.question || '').slice(0, 160), points: q.points }));
const studentSummary = ss => ({
  id: ss.id, student_name: ss.student_name, status: ss.status,
  score: ss.score, max_score: ss.max_score, pct: pctOf(ss), pct_exact: pctExact(ss.score, ss.max_score),
  events: ss.events || [], violations: (ss.events || []).filter(e => !NON_VIOLATION.has(e.code)).length,
  pending_manual: pendingManual(ss), submit_reason: ss.submit_reason || null, extra_min: (ss.extra_ms || 0) / 60000,
  start_ts: ss.start_ts || null, // pentru cronometrul profesorului (cine a început mai târziu)
  progress: ss.status === 'completed' ? progressFinal(ss) : (liveProgress.get(ss.id) || ss.progress || null)
});
// lista elevilor pentru profesor; progresul lipsă (ex. după repornirea serverului) se recalculează
async function studentSummaries(sessionId, testId) {
  const list = await db.ss.find({ session_id: sessionId });
  const qMap = {}; (await getQuestions(testId)).forEach(q => { qMap[q.id] = q; });
  for (const ss of list) {
    if (ss.status !== 'completed' && ss.start_ts && !liveProgress.has(ss.id)) liveProgress.set(ss.id, progressLive(ss, qMap));
  }
  return list.map(studentSummary);
}
const toTeacher = (sessionId, ev, data) => io.to(`t:${sessionId}`).emit(ev, data);

// ===== API ROUTES =====
const QMX = require('./public/qextra.js'); // tipurile în stil Certiport: cod cu liste, ordonare, Da/Nu, zone pe imagine
const QTYPES = ['multiple_choice_single', 'multiple_choice_multiple', 'true_false', 'fill_blank', 'open_question', 'code_task', 'matching', ...QMX.TYPES];
const CODE_LANGS = ['python', 'sql', 'text']; // sql = MS SQL; text = răspuns text, notat de profesor
const QMRich = require('./public/qrich.js');
const rawCode = (v, max = 10000) => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').replace(/\s+$/, '').slice(0, max) : '');
const str = (v, max = 2000) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
// id-urile variantelor ajung în atribute onclick="...('id')" din pagina profesorului: doar litere, cifre, _ și -
// (un .docx exportat și modificat de altcineva nu poate strecura cod JavaScript prin ele)
const cleanId = v => str(v, 64).replace(/[^A-Za-z0-9_-]/g, '');

function cleanQuestion({ type, content, points }) {
  if (!QTYPES.includes(type)) return { error: 'Tip de întrebare invalid.' };
  if (!content || typeof content !== 'object') return { error: 'Conținut invalid.' };
  const question = str(content.question);
  if (!question) return { error: 'Textul întrebării este obligatoriu.' };
  const pts = Number(points ?? 1);
  if (!Number.isFinite(pts) || pts < 1 || pts > 100) return { error: 'Punctajul trebuie să fie între 1 și 100.' };
  const clean = { question };
  const rich = QMRich.clean(content.question_html); // bold / italic / underline / cod (doar b, i, u, code, br)
  if (rich && /<(?:b|i|u|code)>/.test(rich)) clean.question_html = rich;
  if (content.images !== undefined) {
    if (!Array.isArray(content.images) || content.images.length > MAX_IMAGES_PER_Q) return { error: `Maximum ${MAX_IMAGES_PER_Q} imagini pe întrebare.` };
    const imgs = [];
    for (const u of content.images) {
      if (typeof u !== 'string' || !IMG_URL_RE.test(u) || !fs.existsSync(path.join(uploadsDir, path.basename(u)))) return { error: 'Imagine invalidă sau lipsă. Încarc-o din nou.' };
      if (!imgs.includes(u)) imgs.push(u);
    }
    if (imgs.length) clean.images = imgs;
  }

  if (type === 'multiple_choice_single' || type === 'multiple_choice_multiple') {
    if (!Array.isArray(content.options) || content.options.length < 2 || content.options.length > 20) return { error: 'Sunt necesare între 2 și 20 de opțiuni.' };
    const ids = new Set();
    clean.options = [];
    for (const o of content.options) {
      const id = cleanId(o?.id), text = str(o?.text, 500);
      if (!id || !text || ids.has(id)) return { error: 'Opțiuni invalide (text gol sau id duplicat).' };
      ids.add(id);
      clean.options.push({ id, text, correct: !!o.correct });
    }
    const nCorrect = clean.options.filter(o => o.correct).length;
    if (nCorrect < 1) return { error: 'Marchează cel puțin un răspuns corect.' };
    if (type === 'multiple_choice_single' && nCorrect !== 1) return { error: 'La alegere simplă trebuie exact un răspuns corect.' };
  } else if (type === 'true_false') {
    if (typeof content.correct_answer !== 'boolean') return { error: 'Selectează răspunsul corect.' };
    clean.correct_answer = content.correct_answer;
  } else if (type === 'fill_blank') {
    const ans = str(content.correct_answer, 500);
    if (!ans) return { error: 'Completează răspunsul corect.' };
    clean.correct_answer = ans;
    clean.accepted_answers = (Array.isArray(content.accepted_answers) ? content.accepted_answers : []).map(a => str(a, 500)).filter(Boolean).slice(0, 30);
  } else if (type === 'open_question') {
    clean.expected_answer = str(content.expected_answer, 5000);
  } else if (type === 'code_task') {
    clean.language = CODE_LANGS.includes(content.language) ? content.language : 'python';
    clean.starter_code = rawCode(content.starter_code);
    clean.expected_answer = rawCode(content.expected_answer);
    clean.setup_code = clean.language === 'text' ? '' : rawCode(content.setup_code, 20000);
    // liniile din codul inițial pe care elevul nu le poate modifica (indici de la 0)
    const nLines = clean.starter_code.split('\n').length;
    const locked = [...new Set((Array.isArray(content.locked_lines) ? content.locked_lines : []).filter(i => Number.isInteger(i) && i >= 0 && i < nLines))].sort((a, b) => a - b).slice(0, 500);
    if (locked.length) clean.locked_lines = locked;
  } else if (type === 'matching') {
    if (!Array.isArray(content.pairs) || content.pairs.length < 2 || content.pairs.length > 20) return { error: 'Sunt necesare între 2 și 20 de perechi.' };
    const ids = new Set();
    clean.pairs = [];
    for (const p of content.pairs) {
      const left_id = cleanId(p?.left_id), right_id = cleanId(p?.right_id), left = str(p?.left, 500), right = str(p?.right, 500);
      if (!left_id || !right_id || !left || !right || ids.has(left_id) || ids.has(right_id)) return { error: 'Perechi invalide.' };
      ids.add(left_id); ids.add(right_id);
      clean.pairs.push({ left_id, left, right_id, right });
    }
  } else if (QMX.has(type)) {
    const r = QMX.clean(type, content, { imageOk: u => IMG_URL_RE.test(u) && fs.existsSync(path.join(uploadsDir, path.basename(u))) });
    if (r.error) return r;
    Object.assign(clean, r);
  }
  return { type, content: clean, points: pts };
}

// Nu se poate modifica un test cât timp are o sesiune activă
async function testIsLocked(testId) {
  return !!(await db.sessions.findOne({ test_id: testId, status: 'active' }));
}
const LOCKED_MSG = 'Testul are o sesiune activă. Încheie sesiunea înainte de a-l modifica.';

// Tests
// ===== MAPE PENTRU TESTE =====
// Un test se află în cel mult o mapă (folder_id). Ștergerea unei mape nu șterge testele din ea.
const findFolder = async id => (typeof id === 'string' && id ? db.folders.findOne({ id }) : null);
async function folderNameError(name, exceptId) {
  if (!name) return 'Numele mapei este obligatoriu.';
  const low = name.toLocaleLowerCase('ro');
  return (await db.folders.find({})).some(f => f.id !== exceptId && f.name.toLocaleLowerCase('ro') === low) ? 'Există deja o mapă cu acest nume.' : null;
}

app.get('/api/folders', async (req, res) => {
  try { res.json((await db.folders.find({})).sort((a, b) => ((a.order ?? Infinity) - (b.order ?? Infinity)) || a.name.localeCompare(b.name, 'ro', { numeric: true }))); }
  catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});

app.post('/api/folders', async (req, res) => {
  try {
    const name = str(req.body?.name, 80), error = await folderNameError(name);
    if (error) return res.status(400).json({ error });
    const doc = { id: uuidv4(), name, created_at: nowIso() };
    await db.folders.insert(doc);
    res.json(doc);
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});

// ordinea mapelor / testelor: profesorul le mută cu mouse-ul; se salvează lista de id-uri în ordinea dorită
const orderIds = v => (Array.isArray(v) && v.length <= 5000 && v.every(x => typeof x === 'string') ? [...new Set(v)] : null);
for (const [route, store] of [['folders', 'folders'], ['tests', 'tests']]) {
  app.put(`/api/${route}/order`, async (req, res) => {
    try {
      const ids = orderIds(req.body?.ids);
      if (!ids) return res.status(400).json({ error: 'Listă invalidă.' });
      await Promise.all(ids.map((id, i) => db[store].update({ id }, { $set: { order: i } })));
      res.json({ success: true });
    } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
  });
}

app.put('/api/folders/:id', async (req, res) => {
  try {
    const folder = await findFolder(req.params.id);
    if (!folder) return res.status(404).json({ error: 'Mapă negăsită' });
    const name = str(req.body?.name, 80), error = await folderNameError(name, folder.id);
    if (error) return res.status(400).json({ error });
    await db.folders.update({ id: folder.id }, { $set: { name } });
    res.json({ ...folder, name });
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});

app.delete('/api/folders/:id', async (req, res) => {
  try {
    await db.tests.update({ folder_id: req.params.id }, { $unset: { folder_id: true } }, { multi: true });
    await db.folders.remove({ id: req.params.id });
    res.json({ success: true });
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});

app.put('/api/tests/:id/folder', async (req, res) => {
  try {
    const test = await db.tests.findOne({ id: req.params.id });
    if (!test) return res.status(404).json({ error: 'Test negăsit' });
    const wanted = req.body?.folder_id || null;
    const folder = await findFolder(wanted);
    if (wanted && !folder) return res.status(404).json({ error: 'Mapă negăsită' });
    await db.tests.update({ id: test.id }, folder ? { $set: { folder_id: folder.id } } : { $unset: { folder_id: true } });
    res.json({ success: true });
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});

app.get('/api/tests', async (req, res) => {
  try {
    // ordinea aleasă de profesor (order); testele noi, fără order, apar primele (cele mai noi sus)
    const tests = (await db.tests.find({})).sort((a, b) => ((a.order ?? -Infinity) - (b.order ?? -Infinity)) || tsOf(b.created_at) - tsOf(a.created_at));
    for (const t of tests) t.question_count = await db.questions.count({ test_id: t.id });
    res.json(tests);
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});

app.post('/api/tests', async (req, res) => {
  try {
    const title = str(req.body?.title, 200);
    if (!title) return res.status(400).json({ error: 'Titlul este obligatoriu' });
    const doc = { id: uuidv4(), title, description: str(req.body?.description, 2000), settings: { ...DEFAULT_SETTINGS }, created_at: nowIso() };
    const folder = await findFolder(req.body?.folder_id); // test creat din interiorul unei mape
    if (folder) doc.folder_id = folder.id;
    await db.tests.insert(doc);
    res.json({ ...doc, question_count: 0 });
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});

// Duplică un test (titlu „(copie)”, aceeași mapă și setări, întrebări noi cu aceleași conținuturi și imagini)
app.post('/api/tests/:id/duplicate', async (req, res) => {
  try {
    const test = await db.tests.findOne({ id: req.params.id });
    if (!test) return res.status(404).json({ error: 'Test negăsit' });
    const qs = (await db.questions.find({ test_id: test.id })).sort((a, b) => a.order_num - b.order_num);
    const copy = { id: uuidv4(), title: str(`${test.title} (copie)`, 200), description: test.description || '', settings: normalizeSettings(test.settings), created_at: nowIso() };
    if (test.folder_id) copy.folder_id = test.folder_id;
    await db.tests.insert(copy);
    await db.questions.insert(qs.map((q, i) => ({ id: uuidv4(), test_id: copy.id, type: q.type, content: q.content, points: q.points, order_num: i + 1 })));
    res.json({ ...copy, question_count: qs.length });
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});

// ===== GRUPE DE ELEVI: elevul își alege numele din listă; evoluția fiecăruia de la un test la altul =====
const cleanNames = v => {
  const seen = new Set(), out = [];
  for (const n of (Array.isArray(v) ? v : String(v || '').split('\n'))) {
    const name = str(String(n ?? ''), 60), k = norm(name);
    if (name && !seen.has(k)) { seen.add(k); out.push(name); }
  }
  return out.slice(0, 200);
};
const byName = (a, b) => a.name.localeCompare(b.name, 'ro', { numeric: true });
app.get('/api/groups', async (req, res) => {
  try { res.json((await db.groups.find({})).sort(byName)); } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});
app.post('/api/groups', async (req, res) => {
  try {
    const name = str(req.body?.name, 80);
    if (!name) return res.status(400).json({ error: 'Numele grupei este obligatoriu.' });
    const doc = { id: uuidv4(), name, students: cleanNames(req.body?.students), created_at: nowIso() };
    await db.groups.insert(doc);
    res.json(doc);
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});
app.put('/api/groups/:id', async (req, res) => {
  try {
    const g = await db.groups.findOne({ id: req.params.id });
    if (!g) return res.status(404).json({ error: 'Grupă negăsită' });
    const name = str(req.body?.name, 80) || g.name;
    const students = req.body?.students !== undefined ? cleanNames(req.body.students) : g.students;
    await db.groups.update({ id: g.id }, { $set: { name, students } });
    res.json({ ...g, name, students });
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});
app.delete('/api/groups/:id', async (req, res) => {
  try { await db.groups.remove({ id: req.params.id }); res.json({ success: true }); } // sesiunile vechi își păstrează rezultatele
  catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});
// evoluția: procentul fiecărui elev la fiecare sesiune ținută cu această grupă
app.get('/api/groups/:id/report', async (req, res) => {
  try {
    const g = await db.groups.findOne({ id: req.params.id });
    if (!g) return res.status(404).json({ error: 'Grupă negăsită' });
    const sessions = (await db.sessions.find({ group_id: g.id })).sort((a, b) => tsOf(a.created_at) - tsOf(b.created_at));
    const tests = new Map((await db.tests.find({ id: { $in: [...new Set(sessions.map(s => s.test_id))] } })).map(t => [t.id, t]));
    const all = await db.ss.find({ session_id: { $in: sessions.map(s => s.id) }, status: 'completed' });
    const cert = s => normalizeSettings(tests.get(s.test_id)?.settings).certiport_mode;
    const cols = sessions.map(s => ({ id: s.id, code: s.code, date: s.created_at, test: tests.get(s.test_id)?.title || '(test șters)', certiport: cert(s) }));
    const rows = new Map(g.students.map(n => [norm(n), { name: n, in_group: true, results: {} }]));
    for (const ss of all) {
      const k = norm(ss.student_name);
      if (!rows.has(k)) rows.set(k, { name: ss.student_name, in_group: false, results: {} });
      rows.get(k).results[ss.session_id] = { pct: pctOf(ss), pct_exact: pctExact(ss.score, ss.max_score) };
    }
    res.json({ group: g, sessions: cols, students: [...rows.values()] });
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});
// grupa unei sesiuni se alege înainte de pornire
app.put('/api/sessions/:id/group', async (req, res) => {
  try {
    const se = await db.sessions.findOne({ id: req.params.id });
    if (!se) return res.status(404).json({ error: 'Sesiune negăsită' });
    if (se.status !== 'waiting') return res.status(409).json({ error: 'Grupa se poate alege doar înainte de pornirea testului.' });
    const gid = req.body?.group_id || null;
    if (gid && !(await db.groups.findOne({ id: gid }))) return res.status(404).json({ error: 'Grupă negăsită' });
    await db.sessions.update({ id: se.id }, gid ? { $set: { group_id: gid } } : { $unset: { group_id: true } });
    res.json({ ok: true, group_id: gid });
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});
const rosterOf = async session => (session?.group_id ? (await db.groups.findOne({ id: session.group_id }))?.students || null : null);

// ===== Asistent AI (doar profesor – toate rutele /api sunt protejate) =====
const ai = require('./lib/ai');
ai.init(dataDir);
const aiErr = (res, e) => res.status(502).json({ error: e.message || 'Eroare AI' });
app.get('/api/ai/config', (req, res) => res.json(ai.publicConfig()));
app.put('/api/ai/config', (req, res) => {
  try {
    const b = req.body || {};
    res.json(ai.saveConfig({
      provider: b.provider, base_url: b.base_url, model: b.model, timeout_s: b.timeout_s,
      ...(typeof b.api_key === 'string' && b.api_key !== '' ? { api_key: b.api_key } : b.clear_key === true ? { api_key: '' } : { keep_key: true })
    }));
  } catch (e) { res.status(400).json({ error: e.message }); }
});
app.get('/api/ai/models', async (req, res) => { try { res.json({ models: await ai.listModels() }); } catch (e) { aiErr(res, e); } });
app.post('/api/ai/warmup', (req, res) => { ai.warmup().catch(() => {}); res.json({ ok: true }); });
app.post('/api/ai/test', async (req, res) => { try { res.json(await ai.testConnection()); } catch (e) { aiErr(res, e); } });
app.post('/api/ai/suggest', async (req, res) => {
  try { res.json(await ai.suggest(req.body || {})); }
  catch (e) { res.status(/Întrebarea|variante|tip de întrebare/.test(e.message) ? 400 : 502).json({ error: e.message }); }
});

// ===== Încărcare imagine pentru o întrebare (doar profesor) =====
app.post('/api/images', express.raw({ type: () => true, limit: '8mb' }), (req, res) => {
  try {
    const url = saveImage(req.body);
    if (!url) return res.status(400).json({ error: 'Fișier invalid. Acceptăm imagini PNG, JPG, GIF sau WEBP.' });
    res.json({ url });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Imaginea nu a putut fi salvată.' }); }
});
// șterge imaginile care nu mai aparțin niciunei întrebări (și au peste o oră, ca să nu atingem încărcările în curs)
async function gcUploads() {
  try {
    const files = fs.readdirSync(uploadsDir);
    if (!files.length) return;
    const used = new Set();
    (await db.questions.find({})).forEach(q => {
      (q.content?.images || []).forEach(u => used.add(path.basename(String(u))));
      if (q.content?.hot_image) used.add(path.basename(String(q.content.hot_image))); // imaginea cu zone
    });
    (await db.trash.find({}, { images: 1 })).forEach(t => (t.images || []).forEach(f => used.add(f))); // din coș: încă recuperabile
    const now = Date.now();
    for (const f of files) {
      if (used.has(f)) continue;
      const full = path.join(uploadsDir, f);
      try { if (now - fs.statSync(full).mtimeMs > 3600e3) fs.unlinkSync(full); } catch { /* ignorat */ }
    }
  } catch (e) { console.error('gcUploads:', e.message); }
}
setTimeout(gcUploads, 15000).unref();
setInterval(gcUploads, 3600e3).unref();

// ===== Import test din fișier (PDF / DOCX / TXT) =====
const importer = require('./lib/importer');
const docx = require('./lib/docx');

// ===== EXPORT ÎN WORD =====
app.get('/api/tests/:id/export', async (req, res) => {
  try {
    const test = await db.tests.findOne({ id: req.params.id });
    if (!test) return res.status(404).json({ error: 'Test negăsit' });
    const questions = (await db.questions.find({ test_id: test.id })).sort((a, b) => a.order_num - b.order_num);
    const readImage = url => {
      if (!IMG_URL_RE.test(url)) return null;
      try { return fs.readFileSync(path.join(uploadsDir, path.basename(url))); } catch { return null; }
    };
    const file = await docx.buildDocx({ title: test.title, description: test.description, settings: normalizeSettings(test.settings), questions }, readImage);
    const name = (test.title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').trim().slice(0, 120) || 'test') + '.docx';
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', `attachment; filename="test.docx"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16))}`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(file);
  } catch (e) { console.error('export:', e); res.status(500).json({ error: 'Exportul nu a reușit.' }); }
});
// pasul 1: analizează fișierul și returnează previzualizarea (nu salvează nimic)
app.post('/api/import/parse', express.raw({ type: () => true, limit: '150mb' }), async (req, res) => {
  try {
    if (!sameOrigin(req.headers.origin, req.headers.host)) return res.status(403).json({ error: 'Origine nepermisă.' });
    if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'Fișier gol sau lipsă.' });
    const name = str(String(req.query.name || 'test'), 200);
    // un test exportat din QuizMaster se restaurează exact, din datele păstrate în document
    const own = await docx.readExport(req.body);
    if (own && !own.changed) {
      for (const q of own.questions) {
        if (q.content.images) q.content.images = q.content.images.map(saveImage).filter(Boolean);
        if (q.content.hot_image) q.content.hot_image = saveImage(q.content.hot_image) || undefined;
      }
      return res.json({ backup: true, title: own.title, description: own.description, settings: own.settings, questions: own.questions });
    }
    if (!own && req.body.length > 15 * 1024 * 1024) return res.status(400).json({ error: 'Fișierul e prea mare (max. 15 MB).' });
    const parsed = await Promise.race([
      importer.parseFile(req.body, name, own ? docx.META_RE : null),
      new Promise((_, rej) => setTimeout(() => rej(new Error('Analiza fișierului a durat prea mult.')), 60000))
    ]);
    // imaginile găsite în document: se salvează și se atașează întrebărilor corespunzătoare
    const found = parsed.images || [], saved = [];
    const urlOf = i => { if (saved[i] === undefined) saved[i] = saveImage(found[i]) || null; return saved[i]; };
    for (const q of parsed.questions || []) {
      const urls = (q.image_ids || []).map(urlOf).filter(Boolean).slice(0, MAX_IMAGES_PER_Q);
      delete q.image_ids;
      if (urls.length) q.images = urls;
    }
    delete parsed.images;
    if (own) (parsed.warnings ||= []).unshift('Documentul a fost modificat după export: am citit textul vizibil. Verifică întrebările cu cod sau potrivire, punctajul și setările.');
    res.json(parsed);
  } catch (e) {
    console.error('import:', e.message);
    res.status(400).json({ error: /Format neacceptat|Nu am găsit|prea mult|Node\.js/.test(e.message) ? e.message : 'Fișierul nu a putut fi citit (e corupt sau protejat cu parolă?).' });
  }
});

// pasul 2: creează testul din previzualizarea confirmată de profesor
app.post('/api/tests/import', async (req, res) => {
  try {
    const title = str(req.body?.title, 200);
    if (!title) return res.status(400).json({ error: 'Titlul este obligatoriu' });
    const items = Array.isArray(req.body?.questions) ? req.body.questions : [];
    if (!items.length || items.length > 300) return res.status(400).json({ error: 'Testul trebuie să aibă între 1 și 300 de întrebări.' });
    const cleaned = [];
    for (let i = 0; i < items.length; i++) {
      const c = cleanQuestion(items[i] || {});
      if (c.error) return res.status(400).json({ error: `Întrebarea ${i + 1}: ${c.error}` });
      cleaned.push(c);
    }
    const settings = req.body?.settings ? normalizeSettings(req.body.settings) : { ...DEFAULT_SETTINGS };
    const test = { id: uuidv4(), title, description: str(req.body?.description, 2000), settings, created_at: nowIso() };
    const folder = await findFolder(req.body?.folder_id);
    if (folder) test.folder_id = folder.id;
    await db.tests.insert(test);
    let n = 0;
    for (const c of cleaned) await db.questions.insert({ id: uuidv4(), test_id: test.id, type: c.type, content: c.content, points: c.points, order_num: ++n });
    res.json({ ...test, question_count: n });
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});

// ===== IMPORT DIN WAYGROUND (fostul Quizizz) =====
// Fișierul descărcat cu marcajul „QuizMaster ← Wayground” (sau linkuri către teste publice) → teste QuizMaster.
// Rulează în fundal (pot fi sute de imagini); pagina profesorului urmărește progresul.
const wayground = require('./lib/wayground');
const wgJobs = new Map(); // id -> { phase, done, total, result, error, at }
const PRIVATE_HOST = /^(localhost$|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.|\[)/i;
async function fetchTimeout(url, ms, opts = {}) {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), ms);
  try { return await fetch(url, { ...opts, signal: ac.signal }); } finally { clearTimeout(t); }
}
const WG_HEADERS = { 'User-Agent': 'Mozilla/5.0 (QuizMaster import)', Accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif,*/*' };
async function downloadImage(url) {
  let u; try { u = new URL(url); } catch { return null; }
  if (u.protocol !== 'https:' || PRIVATE_HOST.test(u.hostname)) return null;
  const r = await fetchTimeout(u.href, 20000, { headers: WG_HEADERS });
  if (!r.ok || +(r.headers.get('content-length') || 0) > 8 * 1024 * 1024) return null;
  const buf = Buffer.from(await r.arrayBuffer());
  return buf.length <= 8 * 1024 * 1024 && imageExt(buf) ? buf : null;
}
async function pool(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; await fn(items[k], k); } }));
}
async function runWayground(job, input) {
  let quizzes = input.quizzes || [];
  const warnings = [];
  if (input.links) { // teste publice: se descarcă direct de pe wayground.com
    const ids = wayground.idsFromText(input.links);
    if (!ids.length) throw new Error('Nu am găsit niciun link de test Wayground în text.');
    Object.assign(job, { phase: 'tests', total: ids.length, done: 0 });
    let failed = 0;
    await pool(ids, 4, async id => {
      try {
        const r = await fetchTimeout(`https://wayground.com/_api/main/quiz/${id}`, 20000, { headers: { ...WG_HEADERS, Accept: 'application/json' } });
        const q = (await r.json().catch(() => null))?.data?.quiz;
        if (q) quizzes.push(q); else failed++;
      } catch { failed++; }
      job.done++;
    });
    if (failed) warnings.push(`${failed} ${failed === 1 ? 'test nu a putut fi descărcat' : 'teste nu au putut fi descărcate'} (privat sau link greșit). Testele private se iau cu marcajul din bara de marcaje.`);
  }
  const tests = quizzes.map(q => wayground.convertQuiz(q));
  // imaginile: fiecare adresă se descarcă o singură dată, câte 6 deodată
  const urls = new Set();
  for (const t of tests) for (const q of t.questions) { (q.content.images || []).forEach(u => urls.add(u)); if (q.content.hot_image) urls.add(q.content.hot_image); }
  Object.assign(job, { phase: 'images', total: urls.size, done: 0 });
  const local = new Map(), sizes = new Map();
  await pool([...urls], 6, async u => {
    try { const buf = await downloadImage(u); if (buf) { local.set(u, saveImage(buf)); sizes.set(u, wayground.imageSize(buf)); } } catch { /* imaginea lipsește */ }
    job.done++;
  });
  let lost = 0;
  job.phase = 'check';
  for (const t of tests) {
    const ok = [];
    let bad = 0, hot = 0;
    for (const q of t.questions) {
      const c = q.content;
      if (c.images) { const n = c.images.length; c.images = c.images.map(u => local.get(u)).filter(Boolean); lost += n - c.images.length; if (!c.images.length) delete c.images; }
      if (q.type === 'hot_area') {
        const src = c.hot_image;
        c.hot_image = local.get(src);
        if (c.hot_image && wayground.finishHotArea(c, sizes.get(src))) hot++;
        else { // fără imagine sau fără dimensiuni: rămâne întrebare deschisă (cu imaginea, dacă există)
          q.type = 'open_question';
          if (c.hot_image) c.images = [c.hot_image, ...(c.images || [])].slice(0, MAX_IMAGES_PER_Q); else lost++;
          delete c.hot_image; delete c.areas; delete c._points; delete c.language;
          c.expected_answer = '';
        }
      }
      const r = cleanQuestion(q);
      if (r.error) bad++; else ok.push(r);
    }
    if (hot) t.warnings.push(`${hot} × zone pe imagine: poziția zonelor e aproximativă, verific-o în editor`);
    if (bad) t.warnings.push(`${bad} × întrebări care nu au putut fi preluate`);
    t.questions = ok.slice(0, 300);
  }
  if (lost) warnings.push(`${lost} ${lost === 1 ? 'imagine nu a putut fi descărcată' : 'imagini nu au putut fi descărcate'}.`);
  const empty = tests.filter(t => !t.questions.length).length;
  if (empty) warnings.push(`${empty} ${empty === 1 ? 'test nu are' : 'teste nu au'} întrebări care pot fi preluate (au fost sărite).`);
  job.result = { wayground: true, tests: tests.filter(t => t.questions.length), warnings };
}
app.post('/api/import/wayground', express.raw({ type: () => true, limit: '200mb' }), (req, res) => {
  if (!sameOrigin(req.headers.origin, req.headers.host)) return res.status(403).json({ error: 'Origine nepermisă.' });
  let body;
  try { body = JSON.parse(Buffer.isBuffer(req.body) ? req.body.toString('utf8') : ''); } catch { return res.status(400).json({ error: 'Fișierul nu este un export Wayground (JSON) valid.' }); }
  let input;
  if (typeof body?.links === 'string') input = { links: body.links.slice(0, 100000) };
  else {
    const quizzes = (Array.isArray(body?.quizzes) ? body.quizzes : Array.isArray(body) ? body : body?.data?.quiz ? [body.data.quiz] : []).filter(q => q && typeof q === 'object');
    if (!quizzes.length) return res.status(400).json({ error: 'Fișierul nu conține teste Wayground.' });
    input = { quizzes: quizzes.slice(0, 1000) };
  }
  const now = Date.now();
  for (const [k, j] of wgJobs) if (now - j.at > 3600e3) wgJobs.delete(k);
  const id = crypto.randomUUID(), job = { phase: 'start', done: 0, total: 0, at: now };
  wgJobs.set(id, job);
  runWayground(job, input).catch(e => { console.error('wayground:', e.message); job.error = e.message || 'Importul nu a reușit.'; });
  res.json({ job: id });
});
app.get('/api/import/wayground/:id', (req, res) => {
  const job = wgJobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: 'Importul nu mai există. Încearcă din nou.' });
  if (job.result || job.error) wgJobs.delete(req.params.id);
  res.json({ phase: job.phase, done: job.done, total: job.total, result: job.result, error: job.error });
});

app.get('/api/tests/:id', async (req, res) => {
  try {
    const test = await db.tests.findOne({ id: req.params.id });
    if (!test) return res.status(404).json({ error: 'Test negăsit' });
    test.settings = normalizeSettings(test.settings);
    test.questions = (await db.questions.find({ test_id: req.params.id })).sort((a, b) => a.order_num - b.order_num);
    res.json(test);
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});

app.put('/api/tests/:id', async (req, res) => {
  try {
    const test = await db.tests.findOne({ id: req.params.id });
    if (!test) return res.status(404).json({ error: 'Test negăsit' });
    if (await testIsLocked(test.id)) return res.status(409).json({ error: LOCKED_MSG });
    const title = str(req.body?.title, 200);
    if (!title) return res.status(400).json({ error: 'Titlul este obligatoriu' });
    await db.tests.update({ id: test.id }, { $set: { title, description: str(req.body?.description, 2000), settings: normalizeSettings(req.body?.settings) } });
    res.json({ success: true });
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});

app.delete('/api/tests/:id', async (req, res) => {
  try {
    if (await testIsLocked(req.params.id)) return res.status(409).json({ error: LOCKED_MSG });
    const test = await db.tests.findOne({ id: req.params.id });
    const sessions = await db.sessions.find({ test_id: req.params.id });
    const questions = await db.questions.find({ test_id: req.params.id });
    if (test) { // întâi în coș (cu tot ce ține de el), abia apoi se șterge
      const ss = sessions.length ? await db.ss.find({ session_id: { $in: sessions.map(x => x.id) } }) : [];
      await db.trash.insert({ id: uuidv4(), kind: 'test', deleted_at: nowIso(), title: test.title, n_questions: questions.length, n_sessions: sessions.length,
        images: trashImages(questions), data: { test: noId(test), questions: questions.map(noId), sessions: sessions.map(noId), ss: ss.map(noId) } });
    }
    for (const s of sessions) await db.ss.remove({ session_id: s.id }, { multi: true });
    await db.sessions.remove({ test_id: req.params.id }, { multi: true });
    await db.questions.remove({ test_id: req.params.id }, { multi: true });
    await db.tests.remove({ id: req.params.id });
    qCache.delete(req.params.id);
    if (sessions.length) compactDb();
    res.json({ success: true, trash: await db.trash.count({}) });
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});

// Questions
app.post('/api/tests/:testId/questions', async (req, res) => {
  try {
    const test = await db.tests.findOne({ id: req.params.testId });
    if (!test) return res.status(404).json({ error: 'Test negăsit' });
    if (await testIsLocked(test.id)) return res.status(409).json({ error: LOCKED_MSG });
    const c = cleanQuestion(req.body || {});
    if (c.error) return res.status(400).json({ error: c.error });
    const existing = await db.questions.find({ test_id: test.id });
    const order_num = existing.reduce((m, q) => Math.max(m, q.order_num || 0), 0) + 1;
    const doc = { id: uuidv4(), test_id: test.id, type: c.type, content: c.content, points: c.points, order_num };
    await db.questions.insert(doc);
    qCache.delete(test.id);
    res.json(doc);
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});

// Profesor: rulează cod (verificarea soluției de referință și simularea testului)
app.post('/api/code/run', async (req, res) => {
  const { language, code, setup, expected } = req.body || {};
  if (!coderun.RUN_LANGS.includes(language) || typeof code !== 'string' || !code.trim() || code.length > 10000) return res.status(400).json({ error: 'Scrie codul înainte de rulare.' });
  const r = await coderun.evaluate({ language, expected_answer: rawCode(expected), setup_code: rawCode(setup, 20000) }, code);
  if (r.status === 'unavailable') return res.status(503).json({ error: r.message });
  res.json({ view: r.view, status: rawCode(expected) ? r.status : undefined });
});

app.put('/api/questions/:id', async (req, res) => {
  try {
    const q = await db.questions.findOne({ id: req.params.id });
    if (!q) return res.status(404).json({ error: 'Întrebare negăsită' });
    if (await testIsLocked(q.test_id)) return res.status(409).json({ error: LOCKED_MSG });
    const c = cleanQuestion(req.body || {});
    if (c.error) return res.status(400).json({ error: c.error });
    await db.questions.update({ id: q.id }, { $set: { type: c.type, content: c.content, points: c.points } });
    qCache.delete(q.test_id);
    res.json({ success: true, question: { ...q, type: c.type, content: c.content, points: c.points } });
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});

app.delete('/api/questions/:id', async (req, res) => {
  try {
    const q = await db.questions.findOne({ id: req.params.id });
    if (!q) return res.json({ success: true });
    if (await testIsLocked(q.test_id)) return res.status(409).json({ error: LOCKED_MSG });
    const test = await db.tests.findOne({ id: q.test_id }, { title: 1 });
    await db.trash.insert({ id: uuidv4(), kind: 'question', deleted_at: nowIso(), title: qPlain(q).slice(0, 200) || '(fără text)',
      test_id: q.test_id, test_title: test?.title || '', type: q.type, points: q.points, images: trashImages([q]), data: { question: noId(q) } });
    await db.questions.remove({ id: q.id });
    qCache.delete(q.test_id);
    res.json({ success: true, trash: await db.trash.count({}) });
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});

// ===== COȘ DE GUNOI =====
// Testele (cu întrebări, sesiuni și rezultate) și întrebările șterse stau 30 de zile, apoi se șterg singure.
const TRASH_MS = 30 * 864e5;
const noId = ({ _id, ...doc }) => doc;
const trashImages = qs => [...new Set(qs.flatMap(q => [...(q.content?.images || []), q.content?.hot_image].filter(Boolean).map(u => path.basename(String(u)))))];
const compactTrash = () => db.trash.__original?.compactDatafileAsync?.().catch(e => console.error('[trash]', e.message));

app.get('/api/trash', async (req, res) => {
  try {
    const items = await db.trash.find({}, { data: 0, images: 0 });
    items.sort((a, b) => b.deleted_at.localeCompare(a.deleted_at));
    // o întrebare se poate pune la loc doar dacă testul ei există (nu e și el în coș)
    const ids = [...new Set(items.filter(t => t.kind === 'question').map(t => t.test_id))];
    const alive = new Set((ids.length ? await db.tests.find({ id: { $in: ids } }, { id: 1 }) : []).map(t => t.id));
    res.json(items.map(({ _id, ...t }) => ({ ...t, expires_at: new Date(Date.parse(t.deleted_at) + TRASH_MS).toISOString(), test_alive: t.kind === 'question' ? alive.has(t.test_id) : undefined })));
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});
app.get('/api/trash/count', async (req, res) => {
  try { res.json({ count: await db.trash.count({}) }); } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/trash/:id/restore', async (req, res) => {
  try {
    const t = await db.trash.findOne({ id: req.params.id });
    if (!t) return res.status(404).json({ error: 'Elementul nu mai este în coș.' });
    if (t.kind === 'test') {
      const { test, questions, sessions, ss } = t.data;
      if (await db.tests.findOne({ id: test.id })) return res.status(409).json({ error: 'Testul există deja.' });
      if (test.folder_id && !(await db.folders.findOne({ id: test.folder_id }))) delete test.folder_id; // mapa a fost ștearsă între timp
      await db.tests.insert(test);
      if (questions.length) await db.questions.insert(questions);
      // o sesiune rămasă deschisă la ștergere revine încheiată (codul ei poate fi folosit acum de altă sesiune)
      if (sessions.length) await db.sessions.insert(sessions.map(x => x.status === 'ended' ? x : { ...x, status: 'ended', ended_at: x.ended_at || t.deleted_at }));
      if (ss.length) await db.ss.insert(ss);
      qCache.delete(test.id);
    } else {
      const q = t.data.question;
      const test = await db.tests.findOne({ id: q.test_id }, { id: 1 });
      if (!test) {
        const inTrash = await db.trash.findOne({ kind: 'test', 'data.test.id': q.test_id }, { title: 1 });
        return res.status(409).json({ error: inTrash ? `Testul „${inTrash.title}” este și el în coș. Restaurează mai întâi testul, apoi întrebarea.` : 'Testul acestei întrebări a fost șters definitiv.' });
      }
      if (await testIsLocked(q.test_id)) return res.status(409).json({ error: LOCKED_MSG });
      if (await db.questions.findOne({ id: q.id })) return res.status(409).json({ error: 'Întrebarea există deja în test.' });
      // revine pe locul ei: cele de după ea coboară cu o poziție
      if (await db.questions.findOne({ test_id: q.test_id, order_num: q.order_num })) await db.questions.update({ test_id: q.test_id, order_num: { $gte: q.order_num } }, { $inc: { order_num: 1 } }, { multi: true });
      await db.questions.insert(q);
      qCache.delete(q.test_id);
    }
    await db.trash.remove({ id: t.id });
    compactTrash();
    res.json({ success: true, kind: t.kind, test_id: t.kind === 'test' ? t.data.test.id : t.data.question.test_id, trash: await db.trash.count({}) });
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});

app.delete('/api/trash/:id', async (req, res) => { // ștergere definitivă
  try { await db.trash.remove({ id: req.params.id }); compactTrash(); res.json({ success: true, trash: await db.trash.count({}) }); }
  catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});
app.delete('/api/trash', async (req, res) => { // golește coșul
  try { const n = await db.trash.remove({}, { multi: true }); compactTrash(); res.json({ success: true, removed: n, trash: 0 }); }
  catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});

async function purgeTrash() { // ce a stat mai mult de 30 de zile se șterge definitiv
  try {
    const n = await db.trash.remove({ deleted_at: { $lt: new Date(Date.now() - TRASH_MS).toISOString() } }, { multi: true });
    if (n) { compactTrash(); console.log(`[coș] ${n} element(e) mai vechi de 30 de zile șterse definitiv`); }
  } catch (e) { console.error('purgeTrash:', e.message); }
}
setTimeout(purgeTrash, 10000).unref();
setInterval(purgeTrash, 6 * 3600e3).unref();

// ===== EXPORTĂ TOT / IMPORTĂ TOT =====
// Un singur fișier .zip: quizmaster.json (teste, întrebări, mape, grupe, opțional sesiuni + rezultate) și imaginile folosite.
// Se generează în flux (imaginile se citesc de pe disc pe rând), ca memoria să nu crească nici la sute de imagini.
const JSZip = require('jszip');
const BACKUP_FORMAT = 'quizmaster-backup';
const UPLOAD_NAME_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|gif|webp)$/;
const backupsDir = path.join(dataDir, 'backups');

async function buildBackupZip(withResults) {
  const [tests, questions, folders, groups] = await Promise.all([db.tests.find({}), db.questions.find({}), db.folders.find({}), db.groups.find({})]);
  const sessions = withResults ? await db.sessions.find({}) : [], ss = withResults ? await db.ss.find({}) : [];
  const zip = new JSZip();
  zip.file('quizmaster.json', JSON.stringify({
    format: BACKUP_FORMAT, version: 1, created_at: nowIso(), with_results: withResults,
    tests: tests.map(noId), questions: questions.map(noId), folders: folders.map(noId), groups: groups.map(noId), sessions: sessions.map(noId), ss: ss.map(noId)
  }));
  let images = 0;
  for (const f of trashImages(questions)) {
    const p = path.join(uploadsDir, f);
    if (UPLOAD_NAME_RE.test(f) && fs.existsSync(p)) { zip.file('uploads/' + f, fs.createReadStream(p), { compression: 'STORE' }); images++; } // imaginile sunt deja comprimate
  }
  return { zip, counts: { tests: tests.length, questions: questions.length, folders: folders.length, groups: groups.length, sessions: sessions.length, results: ss.length, images } };
}
const zipStream = zip => zip.generateNodeStream({ type: 'nodebuffer', streamFiles: true, compression: 'DEFLATE', compressionOptions: { level: 6 } });

app.get('/api/backup/export', async (req, res) => {
  try {
    const { zip } = await buildBackupZip(req.query.results !== '0');
    const day = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="QuizMaster-toate-${day}.zip"`);
    zipStream(zip).on('error', e => { console.error('[export]', e.message); res.destroy(e); }).pipe(res);
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});

// copie de siguranță automată înainte de „Înlocuiește tot” (se păstrează ultimele 5)
async function safetyBackup() {
  fs.mkdirSync(backupsDir, { recursive: true });
  const file = path.join(backupsDir, `inainte-de-import-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.zip`);
  const { zip } = await buildBackupZip(true);
  await new Promise((ok, fail) => zipStream(zip).pipe(fs.createWriteStream(file)).on('finish', ok).on('error', fail));
  const old = fs.readdirSync(backupsDir).filter(f => /^inainte-de-import-.*\.zip$/.test(f)).sort().reverse().slice(5);
  for (const f of old) try { fs.unlinkSync(path.join(backupsDir, f)); } catch { /* ignorat */ }
  return path.basename(file);
}

// ===== COPIE DE REZERVĂ AUTOMATĂ =====
// O dată pe zi: data/backups/auto-AAAA-LL-ZZ.zip, în același format ca „Exportă tot” (se restaurează cu „Importă tot”).
// Se păstrează ultimele 5. Cât timp elevii scriu un test (sesiune pornită) se amână, ca să nu încetinească nimic,
// dar cel mult 3 ore: o sesiune uitată deschisă zile întregi nu trebuie să oprească copiile. Verificare la 30 de minute.
const AUTO_KEEP = 5, AUTO_RE = /^auto-\d{4}-\d{2}-\d{2}\.zip$/;
const autoBackups = () => { try { return fs.readdirSync(backupsDir).filter(f => AUTO_RE.test(f)).sort(); } catch { return []; } };
let autoBusy = false, autoDeferredSince = 0;
async function autoBackup() {
  const day = new Date().toLocaleDateString('sv'); // data locală, AAAA-LL-ZZ
  const name = `auto-${day}.zip`;
  if (autoBusy || autoBackups().includes(name)) return;
  if (await db.sessions.findOne({ status: 'active' })) { // test în desfășurare: mai târziu (cel mult 3 ore)
    autoDeferredSince = autoDeferredSince || Date.now();
    if (Date.now() - autoDeferredSince < 3 * 3600e3) return;
  }
  autoDeferredSince = 0;
  if (!(await db.tests.count({})) && !(await db.groups.count({}))) return; // nimic de salvat încă
  autoBusy = true;
  const file = path.join(backupsDir, name), tmp = file + '.tmp';
  try {
    fs.mkdirSync(backupsDir, { recursive: true });
    const { zip, counts } = await buildBackupZip(true);
    await new Promise((ok, fail) => zipStream(zip).pipe(fs.createWriteStream(tmp)).on('finish', ok).on('error', fail));
    fs.renameSync(tmp, file); // fișierul apare doar complet (fără copii pe jumătate dacă se oprește calculatorul)
    for (const f of autoBackups().reverse().slice(AUTO_KEEP)) try { fs.unlinkSync(path.join(backupsDir, f)); } catch { /* ignorat */ }
    console.log(`[copie de rezervă] ${name}: ${counts.tests} teste, ${counts.results} rezultate, ${(fs.statSync(file).size / 1048576).toFixed(1)} MB`);
  } catch (e) {
    console.error('[copie de rezervă]', e.message);
    try { fs.unlinkSync(tmp); } catch { /* ignorat */ }
  } finally { autoBusy = false; }
}
setTimeout(autoBackup, 60e3).unref();          // la un minut după pornire
setInterval(autoBackup, 30 * 60e3).unref();    // apoi verificare la 30 de minute

app.get('/api/backup/status', (req, res) => {
  const list = autoBackups();
  const last = list[list.length - 1];
  let at = null, size = 0;
  if (last) try { const st = fs.statSync(path.join(backupsDir, last)); at = st.mtime.toISOString(); size = st.size; } catch { /* ignorat */ }
  res.json({ count: list.length, keep: AUTO_KEEP, last: last || null, at, size });
});

const isDocs = a => Array.isArray(a) && a.every(x => x && typeof x === 'object' && typeof x.id === 'string');
app.post('/api/backup/import', express.raw({ type: () => true, limit: '1gb' }), async (req, res) => {
  try {
    const replace = req.query.mode === 'replace';
    let zip, data;
    try {
      zip = await JSZip.loadAsync(req.body);
      data = JSON.parse(await zip.file('quizmaster.json').async('string'));
    } catch { return res.status(400).json({ error: 'Fișierul nu este o copie QuizMaster (alege fișierul .zip creat cu „Exportă tot”).' }); }
    if (data?.format !== BACKUP_FORMAT || !['tests', 'questions', 'folders', 'groups', 'sessions', 'ss'].every(k => isDocs(data[k] || [])))
      return res.status(400).json({ error: 'Fișierul nu este o copie QuizMaster validă.' });
    if (await db.sessions.findOne({ status: { $in: ['waiting', 'active'] } }))
      return res.status(409).json({ error: 'Ai sesiuni deschise. Încheie-le înainte de import.' });

    // 1) întâi imaginile (întrebările sunt verificate apoi și după existența imaginilor lor); (doar nume de forma celor create de aplicație, verificate după conținut)
    let images = 0;
    fs.mkdirSync(uploadsDir, { recursive: true });
    for (const file of zip.file(/^uploads\/[^/]+$/)) {
      const name = file.name.slice(8), p = path.join(uploadsDir, name);
      if (!UPLOAD_NAME_RE.test(name) || fs.existsSync(p)) continue;
      const buf = await file.async('nodebuffer');
      if (imageExt(buf) === name.split('.').pop()) { fs.writeFileSync(p, buf); images++; }
    }

    // 2) curățarea datelor din fișier (aceleași reguli ca la crearea lor din aplicație)
    const folders = data.folders.map(x => ({ id: x.id, name: str(x.name, 80), created_at: x.created_at || nowIso(), ...(Number.isFinite(x.order) ? { order: x.order } : {}) })).filter(x => x.name);
    const groups = data.groups.map(x => ({ id: x.id, name: str(x.name, 80), students: cleanNames(x.students), created_at: x.created_at || nowIso() })).filter(x => x.name);
    const tests = data.tests.map(x => ({ id: x.id, title: str(x.title, 200), description: str(x.description, 2000), settings: normalizeSettings(x.settings), created_at: x.created_at || nowIso(),
      ...(typeof x.folder_id === 'string' ? { folder_id: x.folder_id } : {}), ...(Number.isFinite(x.order) ? { order: x.order } : {}) })).filter(x => x.title);
    const testIds = new Set(tests.map(t => t.id));
    const questions = [];
    for (const q of data.questions) {
      if (!testIds.has(q.test_id)) continue;
      const c = cleanQuestion({ type: q.type, content: q.content, points: q.points });
      if (!c.error) questions.push({ id: q.id, test_id: q.test_id, type: c.type, content: c.content, points: c.points, order_num: Number(q.order_num) || 0 });
    }
    const sessions = data.sessions.filter(x => testIds.has(x.test_id)).map(x => x.status === 'ended' ? x : { ...x, status: 'ended', ended_at: x.ended_at || nowIso() });
    const sessIds = new Set(sessions.map(x => x.id));
    const ss = data.ss.filter(x => sessIds.has(x.session_id));

    const sum = { mode: replace ? 'replace' : 'add', images, tests: 0, questions: 0, folders: 0, groups: 0, sessions: 0, results: 0, skipped_tests: 0 };
    if (replace) {
      // 3a) copie exactă a fișierului; datele de acum se salvează întâi în data/backups
      sum.backup = await safetyBackup();
      for (const d of [db.tests, db.questions, db.folders, db.groups]) await d.remove({}, { multi: true });
      if (data.with_results) { await db.ss.remove({}, { multi: true }); await db.sessions.remove({}, { multi: true }); }
      else { // fișier fără rezultate: rămân rezultatele de aici ale testelor care există și în fișier
        const gone = (await db.sessions.find({}, { id: 1, test_id: 1 })).filter(x => !testIds.has(x.test_id)).map(x => x.id);
        if (gone.length) { await db.ss.remove({ session_id: { $in: gone } }, { multi: true }); await db.sessions.remove({ id: { $in: gone } }, { multi: true }); }
      }
      const folderIds = new Set(folders.map(f => f.id));
      tests.forEach(t => { if (t.folder_id && !folderIds.has(t.folder_id)) delete t.folder_id; });
      if (folders.length) await db.folders.insert(folders);
      if (groups.length) await db.groups.insert(groups);
      if (tests.length) await db.tests.insert(tests);
      if (questions.length) await db.questions.insert(questions);
      if (sessions.length) await db.sessions.insert(sessions);
      if (ss.length) await db.ss.insert(ss);
      Object.assign(sum, { tests: tests.length, questions: questions.length, folders: folders.length, groups: groups.length, sessions: sessions.length, results: ss.length });
    } else {
      // 3b) adaugă doar ce lipsește; ce există deja aici (același test, aceeași mapă sau grupă) rămâne neschimbat
      const [lt, lf, lg, ls, lss] = await Promise.all([db.tests.find({}, { id: 1 }), db.folders.find({}, { id: 1, name: 1 }), db.groups.find({}, { id: 1, name: 1 }), db.sessions.find({}, { id: 1 }), db.ss.find({}, { id: 1 })]);
      const has = a => new Set(a.map(x => x.id));
      const haveT = has(lt), haveS = has(ls), haveSS = has(lss);
      const folderMap = new Map(lf.map(f => [f.id, f.id])), byFolderName = new Map(lf.map(f => [f.name.toLowerCase(), f.id]));
      const newFolders = [];
      for (const f of folders) {
        if (folderMap.has(f.id)) continue;
        const same = byFolderName.get(f.name.toLowerCase()); // mapă cu același nume: testele intră în ea
        if (same) folderMap.set(f.id, same); else { folderMap.set(f.id, f.id); byFolderName.set(f.name.toLowerCase(), f.id); newFolders.push(f); }
      }
      const groupMap = new Map(lg.map(g => [g.id, g.id])), byGroupName = new Map(lg.map(g => [g.name.toLowerCase(), g.id]));
      const newGroups = [];
      for (const g of groups) {
        if (groupMap.has(g.id)) continue;
        const same = byGroupName.get(g.name.toLowerCase());
        if (same) groupMap.set(g.id, same); else { groupMap.set(g.id, g.id); byGroupName.set(g.name.toLowerCase(), g.id); newGroups.push(g); }
      }
      const newTests = tests.filter(t => !haveT.has(t.id)).map(t => {
        const fid = t.folder_id && folderMap.get(t.folder_id);
        const { folder_id, ...rest } = t;
        return fid ? { ...rest, folder_id: fid } : rest;
      });
      const added = new Set(newTests.map(t => t.id));
      const newQs = questions.filter(q => added.has(q.test_id));
      const newSess = sessions.filter(x => !haveS.has(x.id) && (added.has(x.test_id) || haveT.has(x.test_id)))
        .map(x => x.group_id ? (groupMap.has(x.group_id) ? { ...x, group_id: groupMap.get(x.group_id) } : (({ group_id, ...r }) => r)(x)) : x);
      const okSess = new Set(newSess.map(x => x.id));
      const newSS = ss.filter(x => okSess.has(x.session_id) && !haveSS.has(x.id));
      if (newFolders.length) await db.folders.insert(newFolders);
      if (newGroups.length) await db.groups.insert(newGroups);
      if (newTests.length) await db.tests.insert(newTests);
      if (newQs.length) await db.questions.insert(newQs);
      if (newSess.length) await db.sessions.insert(newSess);
      if (newSS.length) await db.ss.insert(newSS);
      Object.assign(sum, { tests: newTests.length, questions: newQs.length, folders: newFolders.length, groups: newGroups.length, sessions: newSess.length, results: newSS.length, skipped_tests: tests.length - newTests.length });
    }
    qCache.clear();
    for (const d of [db.tests, db.questions, db.folders, db.groups, db.sessions, db.ss]) d.__original?.compactDatafileAsync?.().catch(e => console.error('[import]', e.message));
    res.json({ success: true, ...sum });
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});

// ===== BANCĂ DE ÎNTREBĂRI =====
// Caută în toate testele (text, variante, afirmații, cod, răspunsuri) și copiază întrebările alese în testul curent.
const fold = x => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); // „ș” = „s”, „Ă” = „a”
const untag = x => String(x || '').replace(/<[^>]*>/g, ' ');
const qPlain = q => untag(q.content?.question).replace(/\s+/g, ' ').trim();
function qHaystack(q) {
  const c = q.content || {};
  const parts = [c.question, c.correct_answer, c.expected_answer, c.starter_code, c.template,
    ...(c.accepted_answers || []), ...(c.options || []).map(o => o.text), ...(c.statements || []).map(x => x.text),
    ...(c.items || []).map(x => x.text), ...(c.distractors || []).map(x => x?.text ?? x), ...(c.pairs || []).flatMap(p => [p.left, p.right])];
  return fold(untag(parts.filter(x => typeof x === 'string').join(' ')));
}
const roColl = new Intl.Collator('ro', { sensitivity: 'base', numeric: true });

app.get('/api/bank', async (req, res) => {
  try {
    const words = fold(str(req.query.q, 200)).split(/\s+/).filter(Boolean);
    const query = {};
    if (typeof req.query.type === 'string' && req.query.type) query.type = req.query.type;
    if (typeof req.query.test === 'string' && req.query.test) query.test_id = req.query.test;
    const offset = Math.max(0, parseInt(req.query.offset) || 0), limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 40));
    const [tests, qs] = await Promise.all([db.tests.find({}, { id: 1, title: 1 }), db.questions.find(query)]);
    const title = new Map(tests.map(t => [t.id, t.title]));
    const hits = qs.filter(q => title.has(q.test_id) && (!words.length || ((h) => words.every(w => h.includes(w)))(qHaystack(q))));
    hits.sort((a, b) => roColl.compare(title.get(a.test_id), title.get(b.test_id)) || (a.order_num || 0) - (b.order_num || 0));
    res.json({
      total: hits.length,
      items: hits.slice(offset, offset + limit).map(q => ({
        id: q.id, test_id: q.test_id, test_title: title.get(q.test_id), type: q.type, points: q.points,
        text: qPlain(q).slice(0, 300) || '(fără text)', image: q.content?.images?.[0] || q.content?.hot_image || null, n_images: (q.content?.images || []).length
      }))
    });
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});

app.post('/api/tests/:testId/questions/copy', async (req, res) => {
  try {
    const test = await db.tests.findOne({ id: req.params.testId }, { id: 1 });
    if (!test) return res.status(404).json({ error: 'Test negăsit' });
    if (await testIsLocked(test.id)) return res.status(409).json({ error: LOCKED_MSG });
    const ids = [...new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).filter(x => typeof x === 'string'))].slice(0, 300);
    if (!ids.length) return res.status(400).json({ error: 'Alege cel puțin o întrebare.' });
    const byId = new Map((await db.questions.find({ id: { $in: ids } })).map(q => [q.id, q]));
    let order = (await db.questions.find({ test_id: test.id }, { order_num: 1 })).reduce((m, q) => Math.max(m, q.order_num || 0), 0);
    const docs = [];
    for (const id of ids) { // în ordinea alegerii, la finalul testului; copie independentă (modificarea ei nu schimbă originalul)
      const q = byId.get(id); if (!q) continue;
      const c = cleanQuestion({ type: q.type, content: JSON.parse(JSON.stringify(q.content)), points: q.points });
      if (c.error) continue;
      docs.push({ id: uuidv4(), test_id: test.id, type: c.type, content: c.content, points: c.points, order_num: ++order });
    }
    if (docs.length) await db.questions.insert(docs);
    qCache.delete(test.id);
    res.json({ copied: docs.length, skipped: ids.length - docs.length });
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});

// Mută o întrebare sus/jos
app.post('/api/questions/:id/move', async (req, res) => {
  try {
    const q = await db.questions.findOne({ id: req.params.id });
    if (!q) return res.status(404).json({ error: 'Întrebare negăsită' });
    if (await testIsLocked(q.test_id)) return res.status(409).json({ error: LOCKED_MSG });
    const dir = req.body?.direction === 'up' ? -1 : 1;
    const list = (await db.questions.find({ test_id: q.test_id })).sort((a, b) => a.order_num - b.order_num);
    const i = list.findIndex(x => x.id === q.id), j = i + dir;
    if (j >= 0 && j < list.length) { [list[i], list[j]] = [list[j], list[i]]; }
    // se rescriu doar întrebările al căror număr de ordine s-a schimbat (de obicei două)
    for (let k = 0; k < list.length; k++) if (list[k].order_num !== k + 1) await db.questions.update({ id: list[k].id }, { $set: { order_num: k + 1 } });
    qCache.delete(q.test_id);
    res.json({ success: true });
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});

// Sessions
app.post('/api/sessions', async (req, res) => {
  try {
    const { test_id } = req.body || {};
    const test = await db.tests.findOne({ id: test_id });
    if (!test) return res.status(404).json({ error: 'Test negăsit' });
    const qCount = await db.questions.count({ test_id });
    if (qCount === 0) return res.status(400).json({ error: 'Testul trebuie să aibă cel puțin o întrebare' });
    const id = uuidv4();
    const code = await generateCode();
    await db.sessions.insert({ id, test_id, code, status: 'waiting', created_at: nowIso(), started_at: null, started_ts: null, ended_at: null });
    res.json({ id, code });
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});

const publicStudent = ss => { const { socket_id, draft_answers, draft_nav, checked, progress, ...rest } = ss; return { ...rest, progress: studentSummary(ss).progress, pct: pctOf(ss), pct_exact: pctExact(ss.score, ss.max_score), violations: studentSummary(ss).violations, pending_manual: pendingManual(ss) }; };

// Oprește aplicația din pagina profesorului (bara laterală, „⏻ Oprește aplicația”).
// Întâi încheie sesiunile deschise (elevii care au început predau automat și își văd punctajul),
// apoi scrie baza de date pe disc și se închide. Pornită cu start-clasa / start-online, se închide și tunelul.
let shuttingDown = false;
app.post('/api/shutdown', async (req, res) => {
  if (shuttingDown) return res.json({ ok: true });
  shuttingDown = true;
  try {
    const open = await db.sessions.find({ status: { $in: ['waiting', 'active'] } });
    await Promise.all(open.map(s => endSession(s.id).catch(e => console.error('[shutdown]', e))));
    res.json({ ok: true, ended: open.length });
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
  setTimeout(async () => {
    console.log('\n⏻ QuizMaster a fost oprit din pagina profesorului.');
    io.close(); // închide și serverul web
    try { await Promise.all(Object.values(db).map(d => d.__original?.compactDatafileAsync?.())); } catch { /* datele sunt deja pe disc */ }
    process.exit(0);
  }, 400).unref();
});

// încheie o sesiune și din afara monitorului (fereastra „Sesiune” de pe test)
app.post('/api/sessions/:id/end', async (req, res) => {
  try {
    const se = await db.sessions.findOne({ id: req.params.id });
    if (!se) return res.status(404).json({ error: 'Sesiune negăsită' });
    await endSession(se.id);
    res.json({ ok: true });
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});

// sesiunile pornite (testul rulează), pentru bara laterală (cele mai noi primele); cele în așteptare nu apar
app.get('/api/sessions/running', async (req, res) => {
  try {
    const list = (await db.sessions.find({ status: 'active' })).sort((a, b) => tsOf(b.created_at) - tsOf(a.created_at));
    const tests = new Map((await db.tests.find({ id: { $in: [...new Set(list.map(s => s.test_id))] } })).map(t => [t.id, t.title]));
    const all = await db.ss.find({ session_id: { $in: list.map(s => s.id) } });
    res.json(list.map(s => {
      const st = all.filter(x => x.session_id === s.id);
      return { id: s.id, code: s.code, status: s.status, test_id: s.test_id, test_title: tests.get(s.test_id) || '(test șters)', created_at: s.created_at, students: st.length, done: st.filter(x => x.status === 'completed').length };
    }));
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});

app.get('/api/sessions/:id', async (req, res) => {
  try {
    const session = await db.sessions.findOne({ id: req.params.id });
    if (!session) return res.status(404).json({ error: 'Sesiune negăsită' });
    const test = await db.tests.findOne({ id: session.test_id });
    const students = (await db.ss.find({ session_id: req.params.id })).map(publicStudent);
    res.json({ ...session, test, students });
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});

app.get('/api/sessions/:id/results', async (req, res) => {
  try {
    const session = await db.sessions.findOne({ id: req.params.id });
    if (!session) return res.status(404).json({ error: 'Sesiune negăsită' });
    const test = await db.tests.findOne({ id: session.test_id });
    const questions = (await db.questions.find({ test_id: session.test_id })).sort((a, b) => a.order_num - b.order_num);
    const students = (await db.ss.find({ session_id: req.params.id })).map(publicStudent);
    res.json({ session, test, questions, students });
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});

// Notare manuală (întrebări deschise)
app.put('/api/sessions/:sid/students/:ssId/grade', async (req, res) => {
  try {
    const ss = await db.ss.findOne({ id: req.params.ssId, session_id: req.params.sid });
    if (!ss) return res.status(404).json({ error: 'Elev negăsit' });
    if (ss.status !== 'completed') return res.status(400).json({ error: 'Elevul nu a finalizat testul.' });
    const qid = String(req.body?.question_id || '');
    const a = ss.answers?.[qid];
    if (!a || (a.correct !== null && !a.auto)) return res.status(400).json({ error: 'Doar întrebările deschise sau de cod pot fi notate manual.' });
    const pts = Number(req.body?.points);
    if (!Number.isFinite(pts) || pts < 0 || pts > a.max_points) return res.status(400).json({ error: `Punctajul trebuie să fie între 0 și ${a.max_points}.` });
    const earned = Math.round(pts * 100) / 100;
    const answers = { ...ss.answers, [qid]: { ...a, points_earned: earned, graded_manually: true } };
    const score = round6(Object.values(answers).reduce((s, x) => s + (x.points_earned || 0), 0));
    await db.ss.update({ id: ss.id }, { $set: { answers, score } });
    try { // elevul care are încă pagina deschisă își vede imediat punctajul actualizat
      const rp = ss.socket_id && await resultFor({ ...ss, answers, score });
      if (rp && !rp.hidden) io.to(ss.socket_id).emit('result_updated', rp);
    } catch (e) { console.error(e); }
    res.json({ ok: true, score, max_score: ss.max_score, pct: ss.max_score > 0 ? Math.round((score / ss.max_score) * 100) : 0, pct_exact: pctExact(score, ss.max_score), progress: progressFinal({ ...ss, answers }), pending_manual: pendingManual({ answers }) });
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});

// ===== NOTARE ÎN TIMPUL TESTULUI (răspunsuri „de notat” ale elevilor care încă lucrează) =====
// răspunsul curent al elevului la o întrebare (pentru fereastra de notare a profesorului)
app.get('/api/sessions/:sid/students/:ssId/answer/:qid', async (req, res) => {
  try {
    const ss = await db.ss.findOne({ id: req.params.ssId, session_id: req.params.sid });
    if (!ss) return res.status(404).json({ error: 'Elev negăsit' });
    const qid = req.params.qid;
    if (!(ss.question_order || []).includes(qid)) return res.status(404).json({ error: 'Întrebare negăsită' });
    const q = await db.questions.findOne({ id: qid });
    if (!q) return res.status(404).json({ error: 'Întrebare negăsită' });
    const done = ss.status === 'completed', c = ss.checked?.[qid];
    const a = done ? ss.answers?.[qid] : null;
    res.json({
      status: ss.status, student_name: ss.student_name,
      question: { id: q.id, type: q.type, points: q.points, content: q.content },
      answer: done ? (a?.student_answer ?? null) : (c ? c.answer : ss.draft_answers?.[qid] ?? null),
      points: done ? (a?.graded_manually ? a.points_earned : null) : (typeof c?.teacher_points === 'number' ? c.teacher_points : null)
    });
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});

// profesorul notează un răspuns „de notat” cât elevul încă e în test: nota rămâne la predare,
// întrebarea se blochează pentru elev, iar elevul vede doar „corect / parțial / greșit – verificat de profesor”
app.put('/api/sessions/:sid/students/:ssId/live-grade', async (req, res) => {
  try {
    const ss = await db.ss.findOne({ id: req.params.ssId, session_id: req.params.sid });
    if (!ss) return res.status(404).json({ error: 'Elev negăsit' });
    if (ss.status === 'completed' || finalizing.has(ss.id)) return res.status(409).json({ error: 'Elevul tocmai a predat testul. Notează din Rezultate.', completed: true });
    if (ss.status !== 'active') return res.status(400).json({ error: 'Elevul nu a început testul.' });
    const qid = String(req.body?.question_id || '');
    if (!(ss.question_order || []).includes(qid)) return res.status(404).json({ error: 'Întrebare negăsită' });
    const q = await db.questions.findOne({ id: qid });
    if (!q) return res.status(404).json({ error: 'Întrebare negăsită' });
    const c = ss.checked?.[qid];
    if (c && typeof c.teacher_points !== 'number') return res.status(400).json({ error: 'Întrebarea a fost deja verificată automat.' });
    const current = c ? c.answer : ss.draft_answers?.[qid];
    if (isEmptyAnswer(current)) return res.status(400).json({ error: 'Elevul nu a răspuns încă la această întrebare.' });
    if (!c && !(q.type === 'open_question' || (q.type === 'code_task' && grade(q, current).correct === null))) {
      return res.status(400).json({ error: 'Această întrebare se notează automat.' });
    }
    // profesorul notează exact răspunsul pe care l-a văzut
    if ('answer' in (req.body || {}) && JSON.stringify(req.body.answer ?? null) !== JSON.stringify(current ?? null)) {
      return res.status(409).json({ error: 'Elevul a modificat răspunsul între timp. Uită-te la varianta nouă și notează din nou.', answer: current });
    }
    const pts = Number(req.body?.points);
    if (!Number.isFinite(pts) || pts < 0 || pts > q.points) return res.status(400).json({ error: `Punctajul trebuie să fie între 0 și ${q.points}.` });
    const earned = Math.round(pts * 100) / 100;
    const fb = { status: earned >= q.points ? 'correct' : earned > 0 ? 'partial' : 'wrong', points: earned, max: q.points, marks: {}, teacher: true };
    await db.ss.update({ id: ss.id }, { $set: { ['checked.' + qid]: { answer: current, fb, teacher_points: earned } } });
    if (ss.socket_id) io.to(ss.socket_id).emit('teacher_checked', { qId: qid, fb, answer: current });
    await refreshProgress(ss.id);
    res.json({ ok: true, points: earned, progress: liveProgress.get(ss.id) || null });
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});

// Sessions list per test (history)
app.get('/api/tests/:testId/sessions', async (req, res) => {
  try {
    const sessions = (await db.sessions.find({ test_id: req.params.testId })).sort((a, b) => tsOf(b.created_at) - tsOf(a.created_at));
    for (const s of sessions) {
      const students = await db.ss.find({ session_id: s.id });
      const done = students.filter(st => st.status === 'completed');
      s.student_count = students.length;
      s.completed_count = done.length;
      s.avg_pct = done.length ? Math.round(done.reduce((sum, st) => sum + pctOf(st), 0) / done.length) : null;
    }
    res.json(sessions);
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});

// ===== EXPORT EXCEL (.xlsx) + ȘTERGERE SESIUNI =====
const { buildXlsx } = require('./lib/xlsx');
const fileSafe = t => String(t || 'test').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'test';
const fmtLocal = v => { const t = tsOf(v); return t ? new Date(t).toLocaleString('ro-RO', { timeZone: 'Europe/Chisinau' }) : ''; };
const REASONS = { manual: 'trimis de elev', timeout: 'timp expirat', session_ended: 'sesiune încheiată', violations: 'prea multe încălcări', forced: 'forțat', removed: 'eliminat de profesor' };

async function buildXlsxFor(sessions, test) {
  const questions = (await db.questions.find({ test_id: test.id })).sort((a, b) => a.order_num - b.order_num);
  const head = ['Data sesiunii', 'Cod sesiune', 'Elev', 'Status', 'Scor', 'Maxim', 'Procent (%)', 'Procent exact (%)', 'Început', 'Finalizat', 'Durată (min)', 'Motiv predare', 'Încălcări', 'Evenimente de securitate'];
  const cert = normalizeSettings(test.settings).certiport_mode;
  if (cert) head.splice(8, 0, 'Scor Certiport (/1000)', 'Rezultat');
  questions.forEach((q, i) => head.push(`Î${i + 1} (max ${q.points})`));
  const rows = [head];
  for (const se of sessions.sort((a, b) => tsOf(a.created_at) - tsOf(b.created_at))) {
    const students = (await db.ss.find({ session_id: se.id })).sort((a, b) => String(a.student_name).localeCompare(String(b.student_name), 'ro'));
    for (const st of students) {
      const viol = (st.events || []).filter(e => !NON_VIOLATION.has(e.code));
      const counts = {};
      viol.forEach(e => { counts[e.code] = (counts[e.code] || 0) + 1; });
      const evText = Object.entries(counts).map(([c, n]) => `${AC_LABELS[c] || c} ×${n}`).join(' | ');
      const dur = st.completed_at && st.started_at ? Math.round((tsOf(st.completed_at) - tsOf(st.started_at)) / 6000) / 10 : '';
      const done = st.status === 'completed';
      const pct = done ? pctOf(st) : '';
      const row = [fmtLocal(se.created_at), String(se.code), st.student_name,
        done ? 'finalizat' : st.status === 'active' ? 'nefinalizat' : 'în așteptare',
        done ? st.score : '', done ? st.max_score : '',
        done ? { v: pct, s: pct >= 70 ? 3 : pct >= 50 ? 4 : 5 } : '',
        done ? pctExact(st.score, st.max_score) : '',
        fmtLocal(st.started_at), fmtLocal(st.completed_at), dur, REASONS[st.submit_reason] || st.submit_reason || '',
        viol.length ? { v: viol.length, s: 4 } : viol.length, { v: evText, s: 2 }];
      if (cert) { const c = done ? certOf(st.score, st.max_score) : null; row.splice(8, 0, c ? c.scaled : '', c ? { v: c.pass ? 'ADMIS' : 'RESPINS', s: c.pass ? 3 : 5 } : ''); }
      questions.forEach(q => { const a = (st.answers || {})[q.id]; row.push(a ? (a.correct === null && !a.graded_manually ? 'de notat' : a.points_earned) : ''); });
      rows.push(row);
    }
  }
  const widths = [20, 12, 22, 13, 8, 8, 11, 14, ...(cert ? [14, 11] : []), 20, 20, 12, 20, 10, 46, ...questions.map(() => 11)];
  return buildXlsx({ sheetName: 'Rezultate', widths, rows });
}
function sendXlsx(res, name, buf) {
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${name}.xlsx"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(buf);
}

app.get('/api/sessions/:id/export.xlsx', async (req, res) => {
  try {
    const se = await db.sessions.findOne({ id: req.params.id });
    if (!se) return res.status(404).json({ error: 'Sesiune negăsită' });
    const test = await db.tests.findOne({ id: se.test_id });
    if (!test) return res.status(404).json({ error: 'Test negăsit' });
    sendXlsx(res, `${fileSafe(test.title)}_${fileSafe(se.code)}`, await buildXlsxFor([se], test));
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});

app.get('/api/tests/:id/export.xlsx', async (req, res) => {
  try {
    const test = await db.tests.findOne({ id: req.params.id });
    if (!test) return res.status(404).json({ error: 'Test negăsit' });
    const sessions = await db.sessions.find({ test_id: test.id });
    sendXlsx(res, `${fileSafe(test.title)}_toate_sesiunile`, await buildXlsxFor(sessions, test));
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});

// Șterge o sesiune încheiată (sau neîncepută) împreună cu rezultatele elevilor ei
app.delete('/api/sessions/:id', async (req, res) => {
  try {
    const se = await db.sessions.findOne({ id: req.params.id });
    if (!se) return res.status(404).json({ error: 'Sesiune negăsită' });
    if (se.status === 'active') return res.status(409).json({ error: 'Sesiunea este în desfășurare. Încheie-o mai întâi.' });
    const removed = await db.ss.remove({ session_id: se.id }, { multi: true });
    await db.sessions.remove({ id: se.id }, {});
    res.json({ ok: true, removed_students: removed });
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});

// ===== FINALIZARE / ÎNCHEIERE =====
const finalizing = new Set();

// codul Python / MS SQL care n-a fost rulat cu butonul „Rulează” se rulează în paralel, pentru notare
async function prerunCode(questions, ssList) {
  const jobs = [];
  for (const { ss, answers } of ssList) {
    for (const q of questions) {
      const given = answers?.[q.id];
      if (q.type === 'code_task' && (ss.question_order || []).includes(q.id) && !ss.checked?.[q.id] && coderun.isRunnable(q.content)
        && hasCodeRef(q.content) && typeof given === 'string' && !isEmptyAnswer(given) && given.length <= 10000
        && coderun.peek(q.content, given) === undefined) jobs.push(coderun.evaluate(q.content, given));
    }
  }
  await Promise.all(jobs);
}

async function finalizeStudent(ssId, answersIn, reason) {
  if (finalizing.has(ssId)) return null;
  finalizing.add(ssId);
  try {
    const ss = await db.ss.findOne({ id: ssId });
    if (!ss || ss.status === 'completed') return null;
    const session = await db.sessions.findOne({ id: ss.session_id });
    const test = await db.tests.findOne({ id: session.test_id });
    const questions = await db.questions.find({ test_id: session.test_id });
    const qMap = {}; questions.forEach(q => { qMap[q.id] = q; });
    const ids = (ss.question_order || []).filter(id => qMap[id]);

    await prerunCode(questions, [{ ss, answers: answersIn }]);

    let score = 0, maxScore = 0;
    const graded = {};
    for (const id of ids) {
      const q = qMap[id];
      maxScore += q.points;
      // răspunsurile deja verificate (feedback instant) sunt blocate: contează cele verificate
      const locked = ss.checked?.[id];
      const given = locked ? locked.answer : answersIn?.[id];
      const tp = locked && typeof locked.teacher_points === 'number' ? locked.teacher_points : null; // notat deja de profesor
      const r = grade(q, given);
      const earned = tp !== null ? tp : round6(r.partial * q.points);
      score += earned;
      graded[id] = { student_answer: given, correct: r.correct, points_earned: earned, max_points: q.points, correct_answer: r.correct_answer, ...(q.type === 'code_task' && r.correct !== null ? { auto: true } : {}), ...(tp !== null ? { graded_manually: true } : {}) };
    }
    score = round6(score);
    const pct = maxScore > 0 ? Math.round((score / maxScore) * 100) : 0;
    const done = { status: 'completed', score, max_score: maxScore, answers: graded, completed_at: nowIso(), submit_reason: reason, skipped_ids: (ss.draft_nav?.skipped || []).filter(id => isEmptyAnswer(graded[id]?.student_answer)) };
    await db.ss.update({ id: ssId }, { $set: done, $unset: { draft_answers: true, draft_nav: true, checked: true, progress: true } });
    liveProgress.delete(ssId);

    toTeacher(session.id, 'student_completed', { id: ssId, score, max_score: maxScore, pct, pct_exact: pctExact(score, maxScore), reason, pending_manual: pendingManual({ answers: graded }), progress: progressFinal({ ...ss, answers: graded, skipped_ids: done.skipped_ids }) });
    await maybeAutoEnd(session.id);
    return { score, max_score: maxScore, pct, pct_exact: pctExact(score, maxScore), graded, ids, qMap, settings: normalizeSettings(test?.settings) };
  } finally {
    finalizing.delete(ssId);
  }
}

function resultPayload(r) {
  if (r.settings.show_results === 'none') return { ok: true, hidden: true };
  const res = { ok: true, score: r.score, max_score: r.max_score, pct: r.pct, pct_exact: r.pct_exact, ...(r.settings.certiport_mode ? { certiport: certOf(r.score, r.max_score) } : {}), has_open: r.ids.some(id => ['open_question', 'code_task'].includes(r.qMap[id].type) && r.graded[id].correct === null && !r.graded[id].graded_manually && !isEmptyAnswer(r.graded[id].student_answer)),
    teacher_graded: r.ids.some(id => r.graded[id].graded_manually) };
  if (r.settings.show_results === 'full') {
    res.questions = r.ids.map(id => { const { test_id, ...q } = r.qMap[id]; return { ...q, graded: r.graded[id] }; });
  }
  return res;
}

// Rezultatul văzut de elev, refăcut din datele salvate (după notarea manuală a profesorului)
async function resultFor(ss) {
  const session = await db.sessions.findOne({ id: ss.session_id });
  const test = session && await db.tests.findOne({ id: session.test_id });
  if (!test) return null;
  const qMap = {}; (await db.questions.find({ test_id: test.id })).forEach(q => { qMap[q.id] = q; });
  const ids = (ss.question_order || []).filter(id => qMap[id] && ss.answers?.[id]);
  return resultPayload({ score: ss.score, max_score: ss.max_score, pct: pctOf(ss), pct_exact: pctExact(ss.score, ss.max_score), graded: ss.answers, ids, qMap, settings: normalizeSettings(test.settings) });
}

// Când TOȚI elevii au terminat, profesorul e anunțat; sesiunea rămâne deschisă până o închide el,
// sau se încheie singură dacă testul are bifat „Încheie automat când toți au terminat”
async function maybeAutoEnd(sessionId) {
  const session = await db.sessions.findOne({ id: sessionId });
  if (!session || session.status !== 'active') return;
  const all = await db.ss.find({ session_id: sessionId }, { status: 1 });
  if (!all.length || !all.every(s => s.status === 'completed')) return;
  const test = await db.tests.findOne({ id: session.test_id }, { settings: 1 });
  const auto = !!test?.settings?.auto_end;
  toTeacher(sessionId, 'session_all_done', { total: all.length, auto });
  if (auto) await endSession(sessionId); else compactDb(); // endSession compactează și el
}

// Cere elevului conectat răspunsurile din ecran (inclusiv ce n-a apucat salvarea automată);
// dacă nu răspunde în 1,5 s, se folosesc cele salvate. După expirarea timpului contează doar cele salvate.
async function latestAnswers(ss, timeLimit) {
  const saved = ss.draft_answers || {};
  if (timeLimit > 0 && ss.start_ts && Date.now() > deadlineOf(ss, timeLimit) + GRACE_MS) return saved;
  const sock = ss.socket_id && io.sockets.sockets.get(ss.socket_id);
  if (!sock) return saved;
  try {
    const a = await sock.timeout(1500).emitWithAck('flush_answers');
    if (a && typeof a === 'object' && !Array.isArray(a) && JSON.stringify(a).length <= MAX_ANSWERS_BYTES) return a;
  } catch { /* fără răspuns la timp */ }
  return saved;
}

// Predă testul unor elevi (eliminați de profesor / sesiune încheiată), toți în paralel, și le trimite imediat punctajul
async function forceFinalize(students, session, reason) {
  const test = await db.tests.findOne({ id: session.test_id });
  const limit = normalizeSettings(test?.settings).time_limit;
  const list = await Promise.all(students.map(async ss => ({ ss, answers: await latestAnswers(ss, limit) })));
  await prerunCode(await db.questions.find({ test_id: session.test_id }), list); // codul tuturor rulează în paralel
  return Promise.all(list.map(async ({ ss, answers }) => {
    const r = await finalizeStudent(ss.id, answers, reason);
    if (r) {
      const cur = await db.ss.findOne({ id: ss.id }); // elevul se poate fi reconectat între timp: conexiunea actuală
      if (cur?.socket_id) io.to(cur.socket_id).emit('forced_submit', { reason, result: resultPayload(r) });
    }
    return r;
  }));
}

const endingSessions = new Set(); // două predări în aceeași clipă nu închid sesiunea de două ori
async function endSession(sessionId) {
  if (endingSessions.has(sessionId)) return;
  endingSessions.add(sessionId);
  try { await endSessionNow(sessionId); } finally { endingSessions.delete(sessionId); }
}
async function endSessionNow(sessionId) {
  const session = await db.sessions.findOne({ id: sessionId });
  if (!session || session.status === 'ended') return;
  await db.sessions.update({ id: sessionId }, { $set: { status: 'ended', ended_at: nowIso() } });
  toTeacher(sessionId, 'session_status_changed', { status: 'ended' });
  dropSessionReqs(sessionId, 'Profesorul a încheiat sesiunea.');
  const pending = (await db.ss.find({ session_id: sessionId })).filter(s => s.status !== 'completed');
  // cine n-a început testul primește doar anunțul; ceilalți predau automat, ca la „Finalizează”, și își văd punctajul
  for (const s of pending) if (!s.start_ts && s.socket_id) io.to(s.socket_id).emit('session_ended', { message: 'Profesorul a încheiat sesiunea.', submitted: false });
  await forceFinalize(pending.filter(s => s.start_ts), session, 'session_ended');
  compactDb();
}

// Verificare periodică: predă automat elevii al căror timp a expirat (inclusiv cei deconectați)
setInterval(async () => {
  try {
    const sessions = await db.sessions.find({ status: 'active' });
    const now = Date.now();
    if (sessions.length && now - lastCompact > COMPACT_EVERY_MS) compactDb();
    // curățenie în memorie: încercări greșite expirate și autentificări expirate ale profesorului
    loginLimit.prune(now); joinLimit.prune(now);
    for (const [tok, exp] of teacherTokens) if (exp <= now) teacherTokens.delete(tok);
    for (const session of sessions) {
      const test = await db.tests.findOne({ id: session.test_id });
      const limit = normalizeSettings(test?.settings).time_limit;
      if (!limit) continue;
      const students = await db.ss.find({ session_id: session.id, status: { $in: ['active', 'disconnected'] } });
      const expired = students.filter(s => s.start_ts && Date.now() > deadlineOf(s, limit) + GRACE_MS);
      if (expired.length) await prerunCode(await db.questions.find({ test_id: session.test_id }), expired.map(s => ({ ss: s, answers: s.draft_answers || {} })));
      for (const s of expired) {
        const r = await finalizeStudent(s.id, s.draft_answers || {}, 'timeout');
        if (r && s.socket_id) io.to(s.socket_id).emit('forced_submit', { reason: 'timeout', result: resultPayload(r) });
      }
    }
  } catch (e) { console.error('[sweep]', e); }
}, 10000).unref();

// ===== SOCKET.IO =====
const studentSockets = new Map(); // socket.id -> { ssId, sessionId }
const ownsSS = (socket, ssId) => studentSockets.get(socket.id)?.ssId === ssId;

io.use((socket, next) => {
  if (!sameOrigin(socket.handshake.headers.origin, socket.handshake.headers.host)) return next(new Error('Origine nepermisă'));
  socket.data.isTeacher = isTeacher(socket.handshake.address, socket.handshake.headers.cookie, socket.handshake.headers);
  next();
});

const AC_LABELS = {
  left: 'A ieșit din fereastra testului',
  returned: 'S-a întors în fereastra testului',
  contextmenu: 'Click dreapta',
  copy: 'Copiere',
  cut: 'Decupare',
  paste: 'Lipire',
  devtools_key: 'Scurtătură DevTools / cod sursă',
  devtools_open: 'Posibil DevTools deschis',
  print: 'Tipărire',
  screenshot: 'Print Screen',
  fullscreen_exit: 'A ieșit din ecran complet',
  rejoin: 'Pagina a fost reîncărcată / reconectată',
  rejoin_other: 'Cerere de reintrare de pe alt dispozitiv'
};

async function pushEvent(ssId, code, detail) {
  const ss = await db.ss.findOne({ id: ssId });
  if (!ss || (ss.events || []).length >= MAX_EVENTS_PER_STUDENT) return null;
  const ev = { code, type: AC_LABELS[code] || code, detail: String(detail || '').slice(0, 200), at: Date.now(), ts: new Date().toLocaleTimeString('ro-RO') };
  await db.ss.update({ id: ssId }, { $push: { events: ev } });
  const events = [...(ss.events || []), ev];
  const violations = events.filter(e => !NON_VIOLATION.has(e.code)).length;
  toTeacher(ss.session_id, 'anticheat_event', { student_id: ssId, student_name: ss.student_name, event: ev, violations });
  return { ss, ev, events };
}

// Leagă un socket de un elev (intrare nouă, reîncărcare sau reconectare)
async function bindStudent(socket, ss, session, extra) {
  if (ss.socket_id && ss.socket_id !== socket.id) {
    studentSockets.delete(ss.socket_id);
    io.to(ss.socket_id).emit('session_replaced', { message: 'Testul a fost deschis în altă fereastră. Folosește fereastra nouă.' });
  }
  const active = session.status === 'active';
  const set = { socket_id: socket.id, status: active ? 'active' : 'waiting' };
  if (active && !ss.start_ts) { set.start_ts = Date.now(); set.started_at = nowIso(); }
  if (extra) Object.assign(set, extra);
  await db.ss.update({ id: ss.id }, { $set: set });
  studentSockets.set(socket.id, { ssId: ss.id, sessionId: session.id });
  return { ...ss, ...set };
}

// ===== REINTRARE PE UN NUME DEJA FOLOSIT =====
// Fiecare browser are un cod de dispozitiv aleator (localStorage). Reintrarea cu același nume de pe același
// browser merge direct (ca până acum); de pe alt dispozitiv/browser elevul așteaptă, iar profesorul decide
// „Permite” / „Refuză”. Astfel nimeni nu poate prelua testul unui coleg doar scriindu-i numele.
const DEVICE_RE = /^[A-Za-z0-9_-]{16,64}$/;
const deviceOf = d => (typeof d === 'string' && DEVICE_RE.test(d) ? d : null);
const rejoinReqs = new Map(); // reqId → { id, ssId, sessionId, socketId, ip, device, name, at }
const REQS_PER_SESSION = 30, REQS_PER_IP = 3;
const reqView = r => ({ req_id: r.id, ss_id: r.ssId, name: r.name, at: r.at });
function dropRejoinReq(id, studentMsg) {
  const r = rejoinReqs.get(id);
  if (!r) return null;
  rejoinReqs.delete(id);
  toTeacher(r.sessionId, 'rejoin_request_gone', { req_id: id });
  if (studentMsg) io.to(r.socketId).emit('rejoin_denied', { error: studentMsg });
  return r;
}
const dropSessionReqs = (sessionId, msg) => { for (const r of [...rejoinReqs.values()]) if (r.sessionId === sessionId) dropRejoinReq(r.id, msg); };

io.on('connection', socket => {
  const ip = clientIp(socket.handshake.address, socket.handshake.headers);

  // ---- TEACHER ----
  const requireTeacher = () => {
    if (socket.data.isTeacher) return true;
    socket.emit('auth_error', { error: 'Acces interzis.' });
    return false;
  };

  socket.on('teacher_join', async ({ session_id } = {}) => {
    if (!requireTeacher()) return;
    try {
      const session = await db.sessions.findOne({ id: session_id });
      if (!session) return;
      socket.join(`t:${session_id}`);
      const test = await db.tests.findOne({ id: session.test_id });
      const students = await studentSummaries(session_id, session.test_id);
      socket.emit('session_state', { session, test, students, questions: await questionList(session.test_id), now: Date.now() });
      const reqs = [...rejoinReqs.values()].filter(r => r.sessionId === session_id).map(reqView);
      if (reqs.length) socket.emit('rejoin_requests', reqs);
    } catch (e) { console.error(e); }
  });

  socket.on('start_session', async ({ session_id } = {}) => {
    if (!requireTeacher()) return;
    try {
      const session = await db.sessions.findOne({ id: session_id });
      if (!session || session.status !== 'waiting') return;
      const test = await db.tests.findOne({ id: session.test_id });
      const settings = normalizeSettings(test.settings);
      const now = Date.now();
      await db.sessions.update({ id: session_id }, { $set: { status: 'active', started_at: nowIso(), started_ts: now } });

      const allQs = (await db.questions.find({ test_id: session.test_id })).sort((a, b) => a.order_num - b.order_num);
      const students = await db.ss.find({ session_id });
      const usage = usageOf([]); // ordinile se împart echilibrat între toți elevii sesiunii
      for (const s of students) {
        const order = pickOrder(allQs, settings, usage);
        const set = { question_order: order, start_ts: now, started_at: nowIso() };
        if (s.status === 'waiting') set.status = 'active';
        await db.ss.update({ id: s.id }, { $set: set });
      }

      const fresh = await db.sessions.findOne({ id: session_id });
      for (const s of await db.ss.find({ session_id })) {
        if (!s.socket_id) continue;
        io.to(s.socket_id).emit('session_started', await studentPayload(s, fresh, test));
      }
      socket.emit('session_status_changed', { status: 'active' });
      toTeacher(session_id, 'session_status_changed', { status: 'active' });
      toTeacher(session_id, 'session_state', { session: fresh, test, students: await studentSummaries(session_id, session.test_id), questions: await questionList(session.test_id), now: Date.now() });
    } catch (e) { console.error(e); }
  });

  // +N minute pentru un singur elev (problemă tehnică, nevoi speciale); elevul vede cronometrul actualizat imediat
  socket.on('extend_time', async ({ ss_id, minutes } = {}, cb) => {
    if (!requireTeacher()) return;
    const reply = typeof cb === 'function' ? cb : () => {};
    try {
      const m = Math.round(Number(minutes)); // pozitiv = timp în plus, negativ = timp scăzut
      if (!(Math.abs(m) >= 1 && Math.abs(m) <= 60)) return reply({ error: 'Între 1 și 60 de minute.' });
      const ss = await db.ss.findOne({ id: String(ss_id || '') });
      if (!ss || ss.status === 'completed') return reply({ error: 'Elevul a predat deja testul.' });
      const session = await db.sessions.findOne({ id: ss.session_id });
      if (!session || session.status === 'ended') return reply({ error: 'Sesiunea s-a încheiat.' });
      const limit = normalizeSettings((await db.tests.findOne({ id: session.test_id }))?.settings).time_limit;
      if (!limit) return reply({ error: 'Testul nu are limită de timp.' });
      const extra_ms = Math.min(180 * 60000, (ss.extra_ms || 0) + m * 60000);
      if (m < 0) { // la scădere elevului trebuie să-i rămână cel puțin un minut (nu i se închide testul pe loc)
        const left = ss.start_ts ? deadlineOf(ss, limit) - Date.now() : (limit * 60000 + (ss.extra_ms || 0));
        if (left + m * 60000 < 60000) {
          const lm = Math.max(0, Math.floor(left / 60000));
          return reply({ error: `Elevului îi mai rămân ${lm < 1 ? 'mai puțin de un minut' : lm === 1 ? 'un minut' : lm + ' minute'}: nu poți scădea ${-m} minute (trebuie să-i rămână cel puțin un minut).` });
        }
      }
      await db.ss.update({ id: ss.id }, { $set: { extra_ms } });
      const time_left = ss.start_ts ? Math.max(0, Math.ceil((deadlineOf({ ...ss, extra_ms }, limit) - Date.now()) / 1000)) : null;
      if (ss.socket_id) io.to(ss.socket_id).emit('time_extended', { minutes: m, time_left });
      toTeacher(ss.session_id, 'student_extended', { id: ss.id, extra_min: extra_ms / 60000 });
      reply({ ok: true, extra_min: extra_ms / 60000 });
    } catch (e) { console.error(e); reply({ error: 'Eroare internă.' }); }
  });

  // scoate un elev: dacă a început testul, i se predă acum cu răspunsurile salvate (ca la „Finalizează”);
  // dacă încă așteaptă pornirea, dispare din listă
  socket.on('remove_student', async ({ ss_id } = {}, cb) => {
    if (!requireTeacher()) return;
    const reply = typeof cb === 'function' ? cb : () => {};
    try {
      const ss = await db.ss.findOne({ id: String(ss_id || '') });
      if (!ss) return reply({ error: 'Elev negăsit.' });
      if (ss.status === 'completed') return reply({ error: 'Elevul a predat deja testul.' });
      const session = await db.sessions.findOne({ id: ss.session_id });
      if (!session || session.status === 'ended') return reply({ error: 'Sesiunea s-a încheiat.' });
      if (session.status === 'active' && ss.start_ts) {
        const [r] = await forceFinalize([ss], session, 'removed');
        return r ? reply({ ok: true, submitted: true, pct: r.pct }) : reply({ error: 'Testul elevului se predă deja.' });
      }
      await db.ss.remove({ id: ss.id });
      liveProgress.delete(ss.id);
      if (ss.socket_id) io.to(ss.socket_id).emit('removed', { message: 'Profesorul te-a scos din sesiune.' });
      toTeacher(session.id, 'student_removed', { id: ss.id });
      reply({ ok: true, submitted: false });
      if (session.status === 'active') maybeAutoEnd(session.id).catch(e => console.error(e)); // ceilalți au terminat deja
    } catch (e) { console.error(e); reply({ error: 'Eroare internă.' }); }
  });

  socket.on('end_session', async ({ session_id } = {}) => {
    if (!requireTeacher()) return;
    try { await endSession(session_id); } catch (e) { console.error(e); }
  });

  // ---- STUDENT ----
  // după ce elevul scrie codul: lista de nume a grupei (dacă sesiunea are grupă)
  socket.on('session_info', async ({ code } = {}, cb) => {
    if (typeof cb !== 'function') return;
    try {
      if (joinLimit.blocked(ip)) return cb({ error: 'Prea multe încercări. Așteaptă un minut.' });
      const session = await db.sessions.findOne({ code: String(code || '').trim(), status: { $in: ['waiting', 'active'] } });
      if (!session) { joinLimit.fail(ip); return cb({ error: 'Codul este invalid sau sesiunea nu există.' }); }
      cb({ ok: true, roster: await rosterOf(session) });
    } catch (e) { console.error(e); cb({ error: 'Eroare internă.' }); }
  });

  socket.on('student_join', async ({ code, name, device } = {}, cb) => {
    if (typeof cb !== 'function') return;
    try {
      if (joinLimit.blocked(ip)) return cb({ error: 'Prea multe încercări. Așteaptă un minut.' });
      let trimName = String(name || '').trim().slice(0, 60);
      if (!trimName) return cb({ error: 'Introdu numele tău.' });
      const session = await db.sessions.findOne({ code: String(code || '').trim(), status: { $in: ['waiting', 'active'] } });
      if (!session) { joinLimit.fail(ip); return cb({ error: 'Codul este invalid sau sesiunea nu există.' }); }
      const roster = await rosterOf(session);
      if (roster) { // sesiune cu grupă: doar nume din listă (scris exact ca în listă)
        const hit = roster.find(n => norm(n) === norm(trimName));
        if (!hit) return cb({ error: 'Alege-ți numele din listă.', roster });
        trimName = hit;
      }
      const test = await db.tests.findOne({ id: session.test_id });
      if (!test) return cb({ error: 'Testul asociat sesiunii nu mai există.' });

      // un singur elev pentru fiecare nume (fără reluări ale testului)
      const same = (await db.ss.find({ session_id: session.id })).find(s => norm(s.student_name) === norm(trimName));
      if (same) {
        if (same.status === 'completed') return cb({ error: 'Ai trimis deja testul în această sesiune.' });
        const dev = deviceOf(device);
        if (!dev || dev !== same.device) { // alt dispozitiv (sau necunoscut): decide profesorul
          if (socket.data.rejoinReq) dropRejoinReq(socket.data.rejoinReq);
          for (const r of [...rejoinReqs.values()]) if (r.ssId === same.id) dropRejoinReq(r.id, 'A apărut o cerere nouă pentru acest nume.');
          const all = [...rejoinReqs.values()];
          if (all.filter(r => r.sessionId === session.id).length >= REQS_PER_SESSION || all.filter(r => r.ip === ip).length >= REQS_PER_IP) {
            return cb({ error: 'Prea multe cereri de reintrare în așteptare. Încearcă peste un minut.' });
          }
          const req = { id: uuidv4(), ssId: same.id, sessionId: session.id, socketId: socket.id, ip, device: dev, name: same.student_name, at: Date.now() };
          rejoinReqs.set(req.id, req);
          socket.data.rejoinReq = req.id;
          toTeacher(session.id, 'rejoin_request', reqView(req));
          return cb({ pending: true, req_id: req.id, student_name: same.student_name, code: session.code });
        }
        const bound = await bindStudent(socket, same, session);
        socket.data.ssId = bound.id;
        toTeacher(session.id, 'student_reconnected', { id: bound.id, status: bound.status });
        if (bound.status === 'active') await pushEvent(bound.id, 'rejoin', 'A reintrat în sesiune');
        return cb(await studentPayload(bound, session, test));
      }

      const settings = normalizeSettings(test.settings);
      const allQs = (await db.questions.find({ test_id: session.test_id })).sort((a, b) => a.order_num - b.order_num);
      // elev venit mai târziu: se ține cont de ce au primit deja colegii
      const qOrder = pickOrder(allQs, settings, session.status === 'active' ? usageOf((await db.ss.find({ session_id: session.id }, { question_order: 1 })).map(x => x.question_order || [])) : undefined);

      const isActive = session.status === 'active';
      const ssDoc = {
        id: uuidv4(), session_id: session.id, socket_id: socket.id,
        student_name: trimName, status: isActive ? 'active' : 'waiting', device: deviceOf(device),
        score: 0, max_score: 0, answers: {}, draft_answers: {}, events: [],
        question_order: qOrder, created_at: nowIso(),
        started_at: isActive ? nowIso() : null, start_ts: isActive ? Date.now() : null, completed_at: null
      };
      await db.ss.insert(ssDoc);
      studentSockets.set(socket.id, { ssId: ssDoc.id, sessionId: session.id });

      toTeacher(session.id, 'student_joined', studentSummary(ssDoc));
      cb(await studentPayload(ssDoc, session, test));
    } catch (e) { console.error(e); cb({ error: 'Eroare internă. Încearcă din nou.' }); }
  });

  // elevul renunță la cererea de reintrare
  socket.on('rejoin_cancel', () => { if (socket.data.rejoinReq) dropRejoinReq(socket.data.rejoinReq); socket.data.rejoinReq = null; });

  // profesorul: „Permite” / „Refuză” pentru o cerere de reintrare
  socket.on('rejoin_decide', async ({ req_id, allow } = {}, cb) => {
    if (!requireTeacher()) return;
    const reply = typeof cb === 'function' ? cb : () => {};
    const r = dropRejoinReq(String(req_id || ''));
    if (!r) return reply({ error: 'Cererea nu mai este valabilă (elevul a renunțat sau s-a deconectat).' });
    const sock = io.sockets.sockets.get(r.socketId);
    if (sock) sock.data.rejoinReq = null;
    try {
      if (!allow) {
        sock?.emit('rejoin_denied', { error: 'Profesorul nu a permis reintrarea cu acest nume.' });
        joinLimit.fail(r.ip);
        await pushEvent(r.ssId, 'rejoin_other', 'refuzată de profesor');
        return reply({ ok: true });
      }
      if (!sock) return reply({ error: 'Elevul care a cerut reintrarea s-a deconectat între timp.' });
      const ss = await db.ss.findOne({ id: r.ssId });
      const session = ss && await db.sessions.findOne({ id: ss.session_id });
      const test = session && await db.tests.findOne({ id: session.test_id });
      if (!ss || ss.status === 'completed' || !session || session.status === 'ended' || !test) {
        sock.emit('rejoin_denied', { error: ss?.status === 'completed' ? 'Testul cu acest nume a fost deja trimis.' : 'Sesiunea s-a terminat.' });
        return reply({ error: 'Testul nu mai poate fi reluat (a fost predat sau sesiunea s-a încheiat).' });
      }
      const wasStatus = ss.status;
      const bound = await bindStudent(sock, ss, session, { device: r.device }); // fereastra veche (dacă mai e deschisă) primește „deschis în altă fereastră”
      sock.data.ssId = bound.id;
      toTeacher(session.id, 'student_reconnected', { id: bound.id, status: bound.status });
      if (session.status === 'active' && wasStatus !== 'waiting') await pushEvent(bound.id, 'rejoin_other', 'aprobată de profesor');
      sock.emit('rejoin_approved', await studentPayload(bound, session, test));
      reply({ ok: true });
    } catch (e) { console.error(e); reply({ error: 'Eroare internă.' }); }
  });

  socket.on('student_rejoin', async ({ ssId, device } = {}, cb) => {
    if (typeof cb !== 'function') return;
    try {
      const ss = await db.ss.findOne({ id: String(ssId || '') });
      if (!ss) return cb({ error: 'Sesiunea nu mai este disponibilă.' });
      if (ss.status === 'completed') { // ex. eliminat / sesiune încheiată cât era deconectat: își vede direct punctajul
        if (ss.socket_id !== socket.id) await db.ss.update({ id: ss.id }, { $set: { socket_id: socket.id } });
        return cb({ error: 'Ai trimis deja testul.', completed: true, reason: ss.submit_reason, result: await resultFor(ss) });
      }
      const session = await db.sessions.findOne({ id: ss.session_id });
      if (!session || session.status === 'ended') return cb({ error: 'Sesiunea s-a terminat.' });
      const test = await db.tests.findOne({ id: session.test_id });
      if (!test) return cb({ error: 'Testul nu mai există.' });

      const wasStatus = ss.status;
      const dev = deviceOf(device);
      const bound = await bindStudent(socket, ss, session, dev && dev !== ss.device ? { device: dev } : null); // reintră prin codul salvat: acest browser devine al lui
      toTeacher(session.id, 'student_reconnected', { id: bound.id, status: bound.status });
      if (session.status === 'active' && wasStatus !== 'waiting') await pushEvent(bound.id, 'rejoin', wasStatus === 'disconnected' ? 'Reconectat după deconectare' : 'Pagină reîncărcată');
      cb(await studentPayload(bound, session, test));
    } catch (e) { console.error(e); cb({ error: 'Eroare internă.' }); }
  });

  // Autosalvare periodică a răspunsurilor
  socket.on('save_answers', async ({ ssId, answers, nav } = {}, cb) => {
    try {
      if (!ownsSS(socket, ssId) || !answers || typeof answers !== 'object' || Array.isArray(answers)) return;
      if (JSON.stringify(answers).length > MAX_ANSWERS_BYTES) return;
      const ss = await db.ss.findOne({ id: ssId });
      if (!ss || ss.status !== 'active') return;
      const session = await db.sessions.findOne({ id: ss.session_id });
      if (!session || session.status !== 'active') return;
      const test = await db.tests.findOne({ id: session.test_id });
      const limit = normalizeSettings(test?.settings).time_limit;
      if (limit > 0 && ss.start_ts && Date.now() > deadlineOf(ss, limit) + GRACE_MS) return; // după termen nu se mai acceptă
      const clean = { ...answers };
      for (const id of Object.keys(ss.checked || {})) delete clean[id]; // răspunsurile verificate sunt blocate
      const set = { draft_answers: clean };
      if (nav && Array.isArray(nav.queue)) { // poziția în test (întrebările rămase, în ordinea curentă)
        const valid = new Set(ss.question_order || []);
        const queue = nav.queue.filter(id => typeof id === 'string' && valid.has(id)).slice(0, 500);
        const inQueue = new Set(queue);
        const skipped = Array.isArray(nav.skipped)
          ? nav.skipped.filter(id => typeof id === 'string' && inQueue.has(id)).slice(0, 500) : [];
        set.draft_nav = { queue, skipped, intro: nav.intro === true };
      }
      if (nav && Array.isArray(nav.flagged)) { // întrebările marcate de elev pentru revizuire
        const valid = new Set(ss.question_order || []);
        set.draft_nav = { ...(set.draft_nav || ss.draft_nav || {}), flagged: [...new Set(nav.flagged.filter(id => typeof id === 'string' && valid.has(id)))].slice(0, 500) };
      }
      const same = Object.keys(set).every(k => JSON.stringify(set[k]) === JSON.stringify(ss[k]));
      if (!same) {
        await db.ss.update({ id: ssId }, { $set: set });
        refreshProgress(ssId);
      }
      if (typeof cb === 'function') cb({ ok: true }); // elevul nu mai retrimite ce e deja salvat
    } catch (e) { console.error(e); }
  });

  // Verificarea unui răspuns (feedback instant). După verificare, răspunsul este blocat.
  const checking = new Set();
  socket.on('check_answer', async ({ ssId, qId, answer } = {}, cb) => {
    if (typeof cb !== 'function') return;
    const key = `${ssId}:${qId}`;
    try {
      if (!ownsSS(socket, ssId)) return cb({ error: 'Conexiune nevalidată.', code: 'NOT_BOUND' });
      if (typeof qId !== 'string' || checking.has(key)) return cb({ error: 'Cerere invalidă.' });
      if (JSON.stringify(answer ?? null).length > 20000) return cb({ error: 'Răspuns invalid.' });
      checking.add(key);
      const ss = await db.ss.findOne({ id: ssId });
      if (!ss || ss.status !== 'active') return cb({ error: 'Testul nu este activ.' });
      const session = await db.sessions.findOne({ id: ss.session_id });
      if (!session || session.status !== 'active') return cb({ error: 'Sesiunea s-a terminat.' });
      const test = await db.tests.findOne({ id: session.test_id });
      const settings = normalizeSettings(test?.settings);
      if (!settings.instant_feedback) return cb({ error: 'Feedback-ul instant este dezactivat.' });
      if (settings.time_limit > 0 && ss.start_ts && Date.now() > deadlineOf(ss, settings.time_limit) + GRACE_MS) return cb({ error: 'Timpul a expirat.' });
      if (!(ss.question_order || []).includes(qId)) return cb({ error: 'Întrebare invalidă.' });
      if (ss.checked?.[qId]) return cb({ error: 'Întrebarea a fost deja verificată.', fb: ss.checked[qId].fb, answer: ss.checked[qId].answer });
      const q = await db.questions.findOne({ id: qId, test_id: session.test_id });
      if (!q || q.type === 'open_question' || (q.type === 'code_task' && (!hasCodeRef(q.content) || coderun.isRunnable(q.content)))) return cb({ error: 'Această întrebare nu se verifică automat.' });
      if (isEmptyAnswer(answer)) return cb({ error: 'Alege un răspuns înainte de verificare.' });
      const r = grade(q, answer);
      const fb = buildFeedback(q, answer, r, settings);
      await db.ss.update({ id: ssId }, { $set: { ['checked.' + qId]: { answer, fb } } });
      cb({ ok: true, fb });
      refreshProgress(ssId);
    } catch (e) { console.error(e); cb({ error: 'Eroare la verificare. Încearcă din nou.' }); }
    finally { checking.delete(key); }
  });

  // Rularea codului (Python / MS SQL). Nu blochează răspunsul: elevul poate corecta și rula din nou.
  socket.on('run_code', async ({ ssId, qId, code } = {}, cb) => {
    if (typeof cb !== 'function') return;
    try {
      if (!ownsSS(socket, ssId)) return cb({ error: 'Conexiune nevalidată.', code: 'NOT_BOUND' });
      if (typeof qId !== 'string' || typeof code !== 'string' || !code.trim() || code.length > 10000) return cb({ error: 'Scrie codul înainte de rulare.' });
      if (socket.data.running) return cb({ error: 'Codul anterior încă se rulează.' });
      socket.data.running = true;
      try {
        const ss = await db.ss.findOne({ id: ssId });
        if (!ss || ss.status !== 'active') return cb({ error: 'Testul nu este activ.' });
        const session = await db.sessions.findOne({ id: ss.session_id });
        if (!session || session.status !== 'active') return cb({ error: 'Sesiunea s-a terminat.' });
        const test = await db.tests.findOne({ id: session.test_id });
        const settings = normalizeSettings(test?.settings);
        if (settings.time_limit > 0 && ss.start_ts && Date.now() > deadlineOf(ss, settings.time_limit) + GRACE_MS) return cb({ error: 'Timpul a expirat.' });
        if (!(ss.question_order || []).includes(qId)) return cb({ error: 'Întrebare invalidă.' });
        const q = await db.questions.findOne({ id: qId, test_id: session.test_id });
        if (!q || q.type !== 'code_task' || !coderun.isRunnable(q.content)) return cb({ error: 'Acest cod nu poate fi rulat.' });
        const r = await coderun.evaluate(q.content, code);
        // pe calculatorul profesorului se arată motivul real; elevii primesc doar mesajul general
        if (r.status === 'unavailable') return cb({ error: socket.data.isTeacher ? 'Codul nu poate fi rulat: ' + r.message : 'Codul nu poate fi rulat acum. Anunță profesorul.' });
        // verdictul se arată doar dacă testul are feedback instant activ
        const status = settings.instant_feedback && hasCodeRef(q.content) ? r.status : undefined;
        cb({ ok: true, view: r.view, status });
        refreshProgress(ssId);
      } finally { socket.data.running = false; }
    } catch (e) { console.error(e); cb({ error: 'Eroare la rulare. Încearcă din nou.' }); }
  });

  socket.on('submit_answers', async ({ ssId, answers } = {}, cb) => {
    if (typeof cb !== 'function') return;
    try {
      if (!ownsSS(socket, ssId)) return cb({ error: 'Conexiune nevalidată. Se reîncearcă...', code: 'NOT_BOUND' });
      const ss = await db.ss.findOne({ id: ssId });
      if (!ss) return cb({ error: 'Sesiune invalidă.' });
      if (ss.status === 'completed') return cb({ error: 'Testul a fost deja trimis.' });
      const session = await db.sessions.findOne({ id: ss.session_id });
      if (!session || session.status !== 'active') return cb({ error: 'Sesiunea s-a terminat.' });
      const test = await db.tests.findOne({ id: session.test_id });
      if (!test) return cb({ error: 'Testul nu mai există.' });
      if (!answers || typeof answers !== 'object' || Array.isArray(answers) || JSON.stringify(answers).length > MAX_ANSWERS_BYTES) return cb({ error: 'Răspunsuri invalide.' });

      const limit = normalizeSettings(test.settings).time_limit;
      let use = answers, late = false;
      if (limit > 0 && ss.start_ts && Date.now() > deadlineOf(ss, limit) + GRACE_MS) { use = ss.draft_answers || {}; late = true; }

      const r = await finalizeStudent(ssId, use, late ? 'late' : 'manual');
      if (!r) return cb({ error: 'Testul a fost deja trimis.' });
      if (late) await pushEvent(ssId, 'left', 'Predat după expirarea timpului – s-au luat în calcul doar răspunsurile salvate automat');
      cb(resultPayload(r));
    } catch (e) { console.error(e); cb({ error: 'Eroare la trimitere. Încearcă din nou.' }); }
  });

  socket.on('result_sync', async ({ ssId } = {}, cb) => {
    if (typeof cb !== 'function') return;
    try {
      const ss = await db.ss.findOne({ id: String(ssId || '') });
      if (!ss || ss.status !== 'completed') return cb({ error: 'Indisponibil.' });
      if (ss.socket_id !== socket.id) await db.ss.update({ id: ss.id }, { $set: { socket_id: socket.id } });
      cb((await resultFor(ss)) || { error: 'Indisponibil.' });
    } catch (e) { console.error(e); cb({ error: 'Eroare internă.' }); }
  });

  socket.on('anticheat_event', async ({ ssId, code, detail } = {}) => {
    try {
      if (!ownsSS(socket, ssId) || !Object.prototype.hasOwnProperty.call(AC_LABELS, code) || SERVER_EVENTS.has(code)) return;
      const ss0 = await db.ss.findOne({ id: ssId });
      if (!ss0 || ss0.status !== 'active') return;
      const out = await pushEvent(ssId, code, detail);
      if (!out) return;
      // depășirea numărului maxim de ieșiri => predare automată
      if (code === 'left' || code === 'fullscreen_exit') {
        const session = await db.sessions.findOne({ id: ss0.session_id });
        const test = await db.tests.findOne({ id: session.test_id });
        const max = normalizeSettings(test?.settings).max_violations;
        const count = out.events.filter(e => e.code === 'left' || e.code === 'fullscreen_exit').length;
        if (max > 0 && count >= max && session.status === 'active') {
          const latest = await db.ss.findOne({ id: ssId });
          const r = await finalizeStudent(ssId, latest?.draft_answers || {}, 'violations');
          if (r) socket.emit('forced_submit', { reason: 'violations', result: resultPayload(r) });
        }
      }
    } catch (e) { console.error(e); }
  });

  socket.on('disconnect', async () => {
    if (socket.data.rejoinReq) dropRejoinReq(socket.data.rejoinReq);
    const info = studentSockets.get(socket.id);
    if (!info) return;
    studentSockets.delete(socket.id);
    try {
      const ss = await db.ss.findOne({ id: info.ssId });
      // doar dacă acesta e încă socketul curent al elevului (nu unul înlocuit la reîncărcare)
      if (ss && ss.socket_id === socket.id && ss.status !== 'completed') {
        await db.ss.update({ id: info.ssId }, { $set: { status: 'disconnected', socket_id: null } });
        toTeacher(info.sessionId, 'student_disconnected', { id: info.ssId, student_name: ss.student_name });
      }
    } catch (e) { console.error(e); }
  });
});

// ===== PORNIRE, CU PORT DE REZERVĂ =====
// Dacă portul ales e blocat de Windows (EACCES: porturi rezervate de Hyper-V/WSL/Docker) sau ocupat de alt program,
// serverul încearcă singur alte porturi. Dacă pe port rulează deja QuizMaster, nu pornește a doua oară
// (două servere pe aceleași fișiere de date le-ar putea strica).
const WANTED_PORT = parseInt(process.env.PORT, 10) || 3000;
const PORT_CANDIDATES = [...new Set([WANTED_PORT, WANTED_PORT + 1, WANTED_PORT + 2, 8080, 8000, 5000, 4000, 0])]; // 0 = un port liber ales de sistem
let PORT = WANTED_PORT;
function isQuizMasterOn(port) {
  return new Promise(resolve => {
    const req = http.get({ host: '127.0.0.1', port, path: '/student.html', timeout: 1500 }, res => {
      let body = ''; res.setEncoding('utf8');
      res.on('data', d => { if (body.length < 4000) body += d; });
      res.on('end', () => resolve(/QuizMaster/.test(body)));
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}
function listenOn(i = 0) {
  const port = PORT_CANDIDATES[i];
  const onError = async e => {
    server.off('listening', onListening);
    if (e.code !== 'EACCES' && e.code !== 'EADDRINUSE') { console.error('\n❌ Serverul nu a putut porni:', e.message, '\n'); process.exit(1); }
    if (e.code === 'EADDRINUSE' && await isQuizMasterOn(port)) {
      console.error(`\n❌ QuizMaster rulează deja pe portul ${port} (în altă fereastră). Folosește-l pe acela sau închide-l și pornește din nou.\n`);
      process.exit(1);
    }
    if (i + 1 >= PORT_CANDIDATES.length) { console.error('\n❌ Nu am găsit niciun port liber pentru server.\n'); process.exit(1); }
    const next = PORT_CANDIDATES[i + 1];
    console.log(`⚠️  Portul ${port} ${e.code === 'EACCES' ? 'este blocat de Windows (EACCES)' : 'este ocupat de alt program'} → încerc ${next || 'un port liber ales de sistem'}...`);
    listenOn(i + 1);
  };
  const onListening = () => { server.off('error', onError); started(); };
  server.once('error', onError);
  server.once('listening', onListening);
  server.listen(port);
}
listenOn();
function started() {
  PORT = server.address().port;
  if (process.send) process.send({ type: 'listening', port: PORT }); // online.js află portul real
  coderun.prepare(); // interpretorul Python se pregătește din timp
  console.log('\n=========================================');
  console.log('  🎓  QuizMaster – Pornit cu succes!');
  console.log('=========================================');
  console.log(`  📚 Profesor: http://localhost:${PORT}/teacher.html`);
  console.log(`  👨‍🎓 Elevi:    http://localhost:${PORT}/student.html`);
  console.log(TEACHER_PASSWORD
    ? '  🔐 Pagina profesorului: acces cu parolă (TEACHER_PASSWORD)'
    : '  🔒 Pagina profesorului: doar de pe acest calculator (localhost)');
  if (PORT !== WANTED_PORT) console.log(`  ℹ️  Portul ${WANTED_PORT} nu era disponibil; folosește adresele de mai sus (portul ${PORT}).`);
  console.log('=========================================\n');
}
