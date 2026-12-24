'use strict';
// Import de teste din fișiere (PDF / DOCX / TXT / MD).
// Analizează documentul și recunoaște întrebările numerotate, variantele a) b) c) d)
// și – dacă există în document – răspunsurile corecte. Rulează local, fără internet.

const zlib = require('zlib');
const MAX_QUESTIONS = 300;
const MAX_PAGES = 120;
const MAX_IMG_SIDE = 1600;          // imaginile mai mari se micșorează (pentru PDF)
const MAX_IMG_BYTES = 6 * 1024 * 1024;
const MAX_DOC_IMAGES = 400;

// ---------- 1. Extragere linii ----------
// Linie = { segs: [{ x, xEnd, text }], pageIdx }. x/xEnd există doar pentru PDF.

let _pdfjs = null;
async function loadPdfjs() {
  if (_pdfjs) return _pdfjs;
  const log = console.log; // pdfjs afișează avertismente inutile despre „canvas" (nu avem nevoie de randare)
  console.log = () => {};
  try { _pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs'); }
  catch (e) { throw new Error('Importul din PDF necesită Node.js 20 sau mai nou.'); }
  finally { console.log = log; }
  return _pdfjs;
}

// ----- encodare PNG minimală (fără dependențe) -----
const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = buf => { let c = 0xFFFFFFFF; for (let i = 0; i < buf.length; i++) c = CRC_T[(c ^ buf[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
function pngChunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
// ch: 1 (gri), 3 (RGB) sau 4 (RGBA), 8 biți/canal
function encodePng(w, h, ch, px) {
  const stride = w * ch, raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (stride + 1)] = 0; Buffer.from(px.buffer, px.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = ch === 1 ? 0 : ch === 3 ? 2 : 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), pngChunk('IHDR', ihdr), pngChunk('IDAT', zlib.deflateSync(raw, { level: 6 })), pngChunk('IEND', Buffer.alloc(0))]);
}
// imagine decodată de pdf.js ({width,height,data}) → PNG (micșorată dacă e foarte mare)
function pdfImageToPng(img) {
  let w = img.width, h = img.height, d = img.data;
  if (!w || !h || !d || w < 2 || h < 2) return null;
  let ch;
  if (d.length >= w * h * 4) ch = 4; else if (d.length >= w * h * 3) ch = 3; else if (d.length >= w * h) ch = 1;
  else if (d.length >= ((w + 7) >> 3) * h) { // alb-negru, 1 bit/pixel
    const rb = (w + 7) >> 3, g = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) g[y * w + x] = (d[y * rb + (x >> 3)] >> (7 - (x & 7))) & 1 ? 255 : 0;
    d = g; ch = 1;
  } else return null;
  let px = d instanceof Uint8Array || d instanceof Uint8ClampedArray ? d : Uint8Array.from(d);
  const k = Math.ceil(Math.max(w, h) / MAX_IMG_SIDE);
  if (k > 1) { // medie pe blocuri k×k
    const nw = Math.floor(w / k), nh = Math.floor(h / k), out = new Uint8Array(nw * nh * ch);
    for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) for (let c = 0; c < ch; c++) {
      let sum = 0;
      for (let dy = 0; dy < k; dy++) for (let dx = 0; dx < k; dx++) sum += px[((y * k + dy) * w + (x * k + dx)) * ch + c];
      out[(y * nw + x) * ch + c] = Math.round(sum / (k * k));
    }
    px = out; w = nw; h = nh;
  }
  if (ch === 4) { // dacă nu are transparență reală, RGB e mai mic
    let opaque = true; for (let i = 3; i < px.length; i += 4) if (px[i] !== 255) { opaque = false; break; }
    if (opaque) { const rgb = new Uint8Array(w * h * 3); for (let i = 0, j = 0; i < px.length; i += 4) { rgb[j++] = px[i]; rgb[j++] = px[i + 1]; rgb[j++] = px[i + 2]; } px = rgb; ch = 3; }
  }
  return encodePng(w, h, ch, px);
}
const mulM = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];

// imaginile unei pagini PDF, cu poziția verticală (centrul) – pentru a le lega de întrebarea potrivită
async function pdfPageImages(pdfjs, page) {
  const out = [];
  try {
    const { OPS } = pdfjs;
    const ops = await page.getOperatorList();
    let ctm = [1, 0, 0, 1, 0, 0]; const stack = [];
    // imaginile sosesc asincron de la worker: așteptăm (max. 5 s) obiectul cerut
    const getObj = id => new Promise(resolve => {
      const store = /^g_/.test(id) ? page.commonObjs : page.objs;
      const t = setTimeout(() => resolve(null), 5000);
      try { store.get(id, d => { clearTimeout(t); resolve(d); }); } catch { clearTimeout(t); resolve(null); }
    });
    for (let i = 0; i < ops.fnArray.length; i++) {
      const fn = ops.fnArray[i], a = ops.argsArray[i];
      if (fn === OPS.save) stack.push(ctm);
      else if (fn === OPS.restore) { if (stack.length) ctm = stack.pop(); }
      else if (fn === OPS.transform) ctm = mulM(ctm, a);
      else if (fn === OPS.paintFormXObjectBegin) { stack.push(ctm); if (Array.isArray(a?.[0])) ctm = mulM(ctm, a[0]); }
      else if (fn === OPS.paintFormXObjectEnd) { if (stack.length) ctm = stack.pop(); }
      else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject) {
        const img = fn === OPS.paintImageXObject ? await getObj(a[0]) : a[0];
        if (!img || !img.data) continue;
        const width = Math.hypot(ctm[0], ctm[1]), height = Math.hypot(ctm[2], ctm[3]);
        if (width < 24 || height < 24) continue; // decor / linii subțiri
        const png = pdfImageToPng(img);
        if (png && png.length <= MAX_IMG_BYTES) out.push({ buf: png, y: ctm[1] * 0.5 + ctm[3] * 0.5 + ctm[5] });
      }
      if (out.length > 60) break;
    }
  } catch { /* o pagină cu imagini ilizibile nu oprește importul */ }
  return out;
}

async function linesFromPdf(buffer) {
  const pdfjs = await loadPdfjs();
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(buffer), isEvalSupported: false, disableFontFace: true,
    useSystemFonts: false, verbosity: 0
  }).promise;
  let meta = '';
  try { meta = ((await doc.getMetadata()).info || {}).Title || ''; } catch { /* fără metadate */ }
  const pages = Math.min(doc.numPages, MAX_PAGES);
  const lines = [], images = [], placements = [];
  for (let p = 1; p <= pages; p++) {
    const page = await doc.getPage(p);
    if (images.length < MAX_DOC_IMAGES) for (const im of await pdfPageImages(pdfjs, page)) { images.push(im.buf); placements.push({ id: images.length - 1, page: p, y: im.y }); }
    const tc = await page.getTextContent();
    const items = tc.items
      .filter(it => typeof it.str === 'string' && it.str.trim() !== '')
      .map(it => ({ x: it.transform[4], y: it.transform[5], w: it.width || 0, text: it.str }));
    items.sort((a, b) => b.y - a.y || a.x - b.x);
    // grupare pe rânduri (aceeași linie de bază ± 2.5pt)
    const rows = [];
    for (const it of items) {
      const row = rows.find(r => Math.abs(r.y - it.y) <= 2.5);
      if (row) row.items.push(it); else rows.push({ y: it.y, items: [it] });
    }
    rows.sort((a, b) => b.y - a.y);
    for (const r of rows) {
      r.items.sort((a, b) => a.x - b.x);
      const segs = [];
      for (const it of r.items) {
        const last = segs[segs.length - 1];
        const gap = last ? it.x - last.xEnd : 0;
        const startsMarker = /^\(?[A-Ha-h][.)](\s|$)/.test(it.text) && gap > 5 && last && !/^\(?[A-Ha-h][.)]$/.test(last.text); // „b)" lipit de coloana din stânga
        if (last && gap < 9 && !startsMarker) { // același fragment (spațiul dintre cuvinte ~3-4pt)
          last.text += (gap > 1.2 ? ' ' : '') + it.text;
          last.xEnd = it.x + it.w;
        } else {
          segs.push({ x: it.x, xEnd: it.x + it.w, text: it.text });
        }
      }
      lines.push({ segs, pageIdx: p, y: r.y });
    }
  }
  return { lines, meta, hasX: true, images, placements };
}

const decodeEntities = t => t.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (m, e) => {
  e = e.toLowerCase();
  if (e[0] === '#') { const n = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); try { return String.fromCodePoint(n); } catch { return ''; } }
  return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }[e];
});

async function linesFromDocx(buffer) {
  const mammoth = require('mammoth');
  // fără imagini în document: comportamentul rămâne cel de până acum (text simplu)
  if (!buffer.includes('word/media/')) {
    const { value } = await mammoth.extractRawText({ buffer });
    return linesFromText(value);
  }
  const images = [], warnings = [];
  const { value: html } = await mammoth.convertToHtml({ buffer }, {
    convertImage: mammoth.images.imgElement(async image => {
      let buf = null;
      try { buf = await image.read(); } catch { /* imagine ilizibilă */ }
      if (images.length >= MAX_DOC_IMAGES || !buf || buf.length > MAX_IMG_BYTES) buf = null;
      images.push(buf);
      return { src: 'qm-img:' + (images.length - 1) };
    })
  });
  // paragraf / titlu / element de listă / celulă = linie; imaginile se atașează ultimei linii de text dinaintea lor
  const lines = [];
  const attach = ids => { if (lines.length) (lines[lines.length - 1].imgs ||= []).push(...ids); };
  for (const part of html.split(/<\/(?:p|h[1-6]|li|td|th|tr|div|blockquote)>|<br\s*\/?>/i)) {
    const ids = [];
    const txt = part.replace(/<img\b[^>]*?src="qm-img:(\d+)"[^>]*>/gi, (m, i) => { ids.push(Number(i)); return ''; }).replace(/<[^>]+>/g, '');
    for (const l of decodeEntities(txt).replace(/\r\n?/g, '\n').split('\n').map(x => x.replace(/\t/g, '    ').trim()).filter(Boolean))
      lines.push({ segs: [{ x: 0, xEnd: 0, text: l }], pageIdx: 1, y: 0 });
    if (ids.length) attach(ids);
  }
  const bad = images.filter(b => !b).length;
  if (bad) warnings.push(`${bad} ${bad === 1 ? 'imagine din document nu a putut' : 'imagini din document nu au putut'} fi citite (format neacceptat sau prea mari) și au fost ignorate.`);
  return { lines, meta: '', hasX: false, images, warnings };
}

function linesFromText(text) {
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n')
    .map(l => l.replace(/\t/g, '    ').replace(/\s+$/, ''))
    .filter(l => l.trim() !== '')
    .map(l => ({ segs: [{ x: 0, xEnd: 0, text: l.trim() }], pageIdx: 1, y: 0 }));
  return { lines, meta: '', hasX: false };
}

// ---------- 2. Curățare antet / subsol (PDF tipărit din browser) ----------
function stripPageNoise(lines) {
  const noise = [
    /^\d{1,2}[./]\d{1,2}[./]\d{2,4},?\s+\d{1,2}:\d{2}\b/,   // 11.12.2026, 22:36 ...
    /^https?:\/\/\S+/i,                                      // URL din subsol
    /^\d+\s*\/\s*\d+$/,                                      // 1/5
    /^(page|pagina|стр\.?|страница)\s*\d+(\s*(\/|of|din|из)\s*\d+)?$/i
  ];
  const out = [];
  for (const l of lines) {
    const t = l.segs.map(s => s.text).join(' ').trim();
    if (!noise.some(re => re.test(t))) out.push(l);
    else if (l.imgs && out.length) (out[out.length - 1].imgs ||= []).push(...l.imgs);
  }
  return out;
}

// ---------- 3. Recunoaștere structură ----------
const MARK_RE = /^\(?([A-Ha-h])[.)]\s*(.*)$/s;           // a) text   A. text   (a) text
const QNUM_RE = /^(\d{1,3})([.)])\s*(.*)$/s;              // 1. text   1) text
const KEY_HEAD_RE = /^(answers?(\s*keys?)?|răspunsuri(\s+corecte)?|raspunsuri(\s+corecte)?|che(ia|ie|ile)(\s+de)?(\s+(răspuns|raspuns)(uri)?)?|ответы|ключи?(\s+(к\s+)?ответ(а|ов|ам))?)\s*:?$/i;
const INLINE_ANS_RE = /^(correct\s+answers?|answers?|răspuns(?:uri)?(?:\s+corect(?:e)?)?|raspuns(?:uri)?(?:\s+corect(?:e)?)?|ответ(?:ы)?|правильный\s+ответ)\s*[:\-–]\s*(.+)$/i;
const CORRECT_MARK_END = /\s*(?:[✓✔☑✅]|\((?:correct|corect|corectă|верно)\)|\[(?:x|✓|correct|corect)\])\s*$/i;
const CORRECT_MARK_START = /^\s*(?:[✓✔☑✅*]\s*|\[(?:x|✓)\]\s*)/;

const clip = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);
const lineText = l => l.segs.map(s => s.text).join('  ');

function letterIdx(ch) { return 'abcdefgh'.indexOf(ch.toLowerCase()); }

function parseAnswerLetters(s) {
  // „b", „B, C", „b c", „bc", „a) 3"
  const m = s.trim().match(/^\(?([A-Ha-h](?:\s*[,;/&]?\s*(?:și|si|and|и)?\s*[A-Ha-h])*)\)?(?:[.)]|\s|$)/i);
  if (!m) return [];
  const letters = (m[1].match(/[A-Ha-h]/g) || []).map(c => c.toLowerCase());
  return [...new Set(letters)];
}

function parseDocument(doc, filename) {
  let lines = stripPageNoise(doc.lines);
  const warnings = [...(doc.warnings || [])];
  // PDF: imaginea aparține ultimei linii de text aflate deasupra centrului ei (în ordinea de citire)
  for (const pl of doc.placements || []) {
    let idx = -1;
    for (let i = 0; i < lines.length; i++) {
      const L = lines[i];
      if (L.pageIdx < pl.page || (L.pageIdx === pl.page && L.y >= pl.y - 2)) idx = i; else break;
    }
    if (idx >= 0) (lines[idx].imgs ||= []).push(pl.id);
  }

  // --- găsește începutul primei întrebări
  let first = lines.findIndex(l => /^1\./.test(l.segs[0].text) || /^1\)\s+\S/.test(l.segs[0].text));
  if (first < 0) first = lines.findIndex(l => QNUM_RE.test(l.segs[0].text));
  if (first < 0) return { title: titleFrom(doc, [], filename), questions: [], warnings: ['Nu am găsit întrebări numerotate (1., 2., 3. …) în document.'] };

  const preamble = lines.slice(0, first);
  const body = lines.slice(first);
  const qNumX = doc.hasX ? body[0].segs[0].x : 0;

  // --- secțiune de chei la sfârșit („Answers" urmat de „1. b")
  let keyMap = null;
  const keyAt = body.findIndex((l, i) => i > 2 && KEY_HEAD_RE.test(lineText(l).trim()));
  let qLines = body;
  if (keyAt > 0) {
    keyMap = parseKeySection(body.slice(keyAt + 1));
    if (keyMap.size) qLines = body.slice(0, keyAt); else keyMap = null;
  }

  // --- împarte în blocuri-întrebare
  const blocks = [];
  let cur = null, expected = 1;
  for (const l of qLines) {
    const first = l.segs[0];
    const m = first.text.match(QNUM_RE);
    let isStart = false;
    if (m && Number(m[1]) === expected) {
      const dotStyle = m[2] === '.';
      const xOk = !doc.hasX || Math.abs(first.x - qNumX) <= 8;
      // „3) cod" în interiorul unui enunț nu e întrebare: la stilul cu „)" cerem ca întrebarea curentă să aibă deja variante
      const curHasOptions = !cur || cur.lines.some(cl => MARK_RE.test(cl.segs[0].text) && /^[Bb]/.test(cl.segs[0].text.replace(/^\(/, '')));
      isStart = xOk && (dotStyle || curHasOptions || !doc.hasX && !cur);
      // numărul poate fi singur pe segment („1." + text separat)
    }
    if (isStart) { cur = { num: expected, lines: [l] }; blocks.push(cur); expected++; }
    else if (cur) cur.lines.push(l);
  }
  if (blocks.length > MAX_QUESTIONS) { blocks.length = MAX_QUESTIONS; warnings.push(`Am păstrat doar primele ${MAX_QUESTIONS} întrebări.`); }

  // lățimea coloanei de text, pentru a deosebi „rând continuat" de „rând nou"
  let maxRight = 0;
  if (doc.hasX) for (const b of blocks) for (const l of b.lines) if (l.segs.length === 1) maxRight = Math.max(maxRight, l.segs[0].xEnd);

  const questions = [];
  for (const b of blocks) {
    const q = parseBlock(b, doc.hasX, maxRight);
    if (keyMap && keyMap.has(b.num)) applyKey(q, keyMap.get(b.num));
    finalize(q, warnings);
    questions.push(q);
  }

  const needAns = questions.filter(q => q.type !== 'open_question');
  const withAns = needAns.filter(q => q.hasAnswer).length;
  if (needAns.length && withAns === 0) warnings.push('Documentul nu conține răspunsurile corecte (probabil e fișa pentru elev). Bifează-le în previzualizare.');
  else if (withAns < needAns.length) warnings.push(`${needAns.length - withAns} întrebări nu au răspuns corect în document – bifează-le în previzualizare.`);

  return { title: titleFrom(doc, preamble, filename), questions: questions.map(publicQ), warnings, images: doc.images || [] };
}

function titleFrom(doc, preamble, filename) {
  const texts = preamble.map(l => l.segs[0].text.trim()).filter(Boolean);
  const idx = texts.findIndex(t => /всего вопросов|total questions|număr(ul)? de întrebări|numar(ul)? de intrebari|questions:/i.test(t));
  if (idx > 0 && texts[idx - 1].length <= 120) return texts[idx - 1];
  if (doc.meta) return doc.meta.replace(/^free printable\s+/i, '').trim().slice(0, 200) || fromName(filename);
  if (!doc.hasX && texts.length && texts[0].length <= 120) return texts[0];
  return fromName(filename);
}
function fromName(filename) {
  return String(filename || 'Test importat').replace(/\.[a-z0-9]+$/i, '').replace(/[_]+/g, ' ').trim().slice(0, 200) || 'Test importat';
}

// Cheia de la sfârșit: poate fi pe mai multe coloane, iar un răspuns lung continuă dedesubt, în aceeași coloană
function parseKeySection(lines) {
  const entries = new Map(), columns = []; // columns: { x, entry }
  const pair = /(\d{1,3})\s*[.):\-–]\s*([A-Ha-h](?:\s*[,;&]?\s*[A-Ha-h])*)(?=[\s,;.)]|$)/g;
  for (const l of lines) {
    const segs = [];
    for (const s of l.segs) { // în PDF, numărul („1.") și răspunsul („d) …") pot fi fragmente separate
      const prev = segs[segs.length - 1];
      if (prev && /^\d{1,3}\s*[.)]$/.test(prev.text)) prev.text += ' ' + s.text.trim();
      else segs.push({ x: s.x, text: s.text.trim() });
    }
    for (const s of segs) {
      const text = s.text;
      let col = [...columns].reverse().find(c => c.x <= s.x + 3);
      const found = [];
      for (const m of text.matchAll(pair)) // numerele cresc; „1) a" din textul unui răspuns nu e o cheie nouă
        if (!entries.has(Number(m[1])) && (!found.length || Number(m[1]) > Number(found[found.length - 1][1]))) found.push(m);
      const startsEntry = found.length && found[0].index === 0;
      if (!startsEntry && col) { col.entry.rest += ' ' + text; continue; }
      found.forEach((m, i) => {
        const end = i + 1 < found.length ? found[i + 1].index : text.length;
        const entry = { letters: parseAnswerLetters(m[2]), rest: text.slice(m.index + m[0].length, end) };
        entries.set(Number(m[1]), entry);
        if (!col || Math.abs(col.x - s.x) > 6) { col = { x: s.x, entry }; columns.push(col); columns.sort((a, b) => a.x - b.x); }
        col.entry = entry;
      });
    }
  }
  return entries;
}

// răspunsuri multiple scrise cu text: „a) A) primul..., d) D) al patrulea..."
function applyKey(q, key) {
  const squash = t => t.replace(/\s+/g, '').toLowerCase();
  const more = [...key.rest.matchAll(/[,;]\s*\(?([A-Ha-h])\)/g)];
  const letters = [...key.letters];
  more.forEach((m, i) => {
    const letter = m[1].toLowerCase();
    const o = q.options.find(o => o.letter === letter);
    const after = squash(key.rest.slice(m.index + m[0].length, i + 1 < more.length ? more[i + 1].index : undefined));
    // litera contează doar dacă după ea urmează chiar textul variantei (sau nimic)
    if (o && (!after || after.startsWith(squash(o.text).slice(0, 12)))) letters.push(letter);
  });
  applyAnswer(q, { letters });
}

function parseBlock(b, hasX, maxRight) {
  // 1) prima linie: scoate numărul
  const lines = b.lines.map(l => ({ ...l, segs: l.segs.map(s => ({ ...s })) }));
  const m0 = lines[0].segs[0].text.match(QNUM_RE);
  lines[0].segs[0].text = m0[3];
  if (!lines[0].segs[0].text && lines[0].segs.length > 1) lines[0].segs.shift();
  if (lines[0].segs[0]) { /* x rămâne al numărului – ne trebuie doar pentru stânga */ }

  // 2) unde încep variantele: prima linie al cărei prim segment e „a)" și urmează un „b)"
  let optStart = -1;
  for (let i = 0; i < lines.length; i++) {
    const segs = lines[i].segs;
    const mk = segs[0].text.match(MARK_RE);
    if (mk && letterIdx(mk[1]) === 0) {
      const rest = lines.slice(i, i + 14);
      const hasB = rest.some(l => l.segs.some(s => { const k = s.text.match(MARK_RE); return k && letterIdx(k[1]) === 1; }));
      if (hasB) { optStart = i; break; }
    }
  }
  let stemLines = optStart < 0 ? lines : lines.slice(0, optStart);
  const optLines = optStart < 0 ? [] : lines.slice(optStart);
  // „Răspuns: ..." scris în enunț (întrebări fără variante)
  let stemAns = null;
  stemLines = stemLines.filter((l, i) => {
    const ia = i > 0 && lineText(l).trim().match(INLINE_ANS_RE);
    if (ia) { stemAns = ia[2].trim(); return false; }
    return true;
  });

  const q = { num: b.num, stem: buildStem(stemLines, hasX, maxRight), options: [], answerText: null, answerLetters: [], hasAnswer: false, imgIds: [...new Set(b.lines.flatMap(l => l.imgs || []))] };

  // 3) variante
  const columns = []; // { x, opt }
  let last = null;
  for (const l of optLines) {
    // linie de răspuns inline: „Answer: b"
    const joined = lineText(l).trim();
    const ia = joined.match(INLINE_ANS_RE);
    if (ia && !MARK_RE.test(l.segs[0].text)) { applyAnswer(q, { letters: parseAnswerLetters(ia[2]), text: ia[2].trim() }); continue; }
    for (const s of l.segs) {
      const mk = s.text.match(MARK_RE);
      const idx = mk ? letterIdx(mk[1]) : -1;
      if (mk && idx >= 0 && idx <= q.options.length + 1) {
        const opt = { letter: mk[1].toLowerCase(), text: mk[2], marked: false };
        q.options.push(opt);
        if (hasX) {
          let col = columns.find(c => Math.abs(c.x - s.x) <= 6);
          if (!col) { col = { x: s.x, opt: null }; columns.push(col); columns.sort((a, b) => a.x - b.x); }
          col.opt = opt;
        }
        last = opt;
      } else if (last) {
        let target = last;
        if (hasX && columns.length > 1) {
          const col = [...columns].reverse().find(c => c.x <= s.x + 3) || columns[0];
          target = col.opt || last;
        }
        target.text += '\n' + s.text;
      } else if (!ia) {
        q.stem += '\n' + s.text;
      }
    }
  }

  if (stemAns) applyAnswer(q, { letters: q.options.length ? parseAnswerLetters(stemAns) : [], text: stemAns });

  // 4) marcaje de răspuns corect în text (✓, (corect), *)
  for (const o of q.options) {
    let t = o.text;
    if (CORRECT_MARK_END.test(t)) { o.marked = true; t = t.replace(CORRECT_MARK_END, ''); }
    if (CORRECT_MARK_START.test(t)) { o.marked = true; t = t.replace(CORRECT_MARK_START, ''); }
    o.text = t.trim();
  }
  if (q.options.some(o => o.marked)) { q.hasAnswer = true; }
  return q;
}

function buildStem(stemLines, hasX, maxRight) {
  // rândurile lungi (până la marginea dreaptă) sunt continuate pe linia următoare; restul = rânduri noi
  let out = '';
  stemLines.forEach((l, i) => {
    const text = l.segs.map(s => s.text).join('  ').trim();
    if (i === 0) { out = text; return; }
    const prev = stemLines[i - 1];
    const prevFull = hasX && prev.segs.length === 1 && maxRight && prev.segs[0].xEnd >= maxRight - 28;
    const prevText = out;
    out += (prevFull && !/[;:{}]$/.test(prevText) ? ' ' : '\n') + text;
  });
  return out.trim();
}

function applyAnswer(q, ans) {
  if (!ans) return;
  if (ans.letters && ans.letters.length && q.options.length) {
    for (const o of q.options) o.marked = ans.letters.includes(o.letter);
    q.hasAnswer = q.options.some(o => o.marked);
  } else if (ans.text) {
    q.answerText = ans.text;
    q.hasAnswer = true;
  }
}

function finalize(q, warnings) {
  const t = q.options.map(o => o.text.toLowerCase().replace(/[.!]$/, ''));
  const stemLow = q.stem.toLowerCase();
  const TF = [['true', 'false'], ['adevărat', 'fals'], ['adevarat', 'fals'], ['да', 'нет'], ['верно', 'неверно'], ['правда', 'ложь']];
  if (q.options.length === 2 && TF.some(p => p[0] === t[0] && p[1] === t[1])) {
    q.type = 'true_false';
    const i = q.options.findIndex(o => o.marked);
    q.tf = i >= 0 ? i === 0 : null;
    q.hasAnswer = i >= 0;
  } else if (q.options.length >= 2) {
    const marked = q.options.filter(o => o.marked).length;
    const multiHint = /select all|choose (two|three|all)|select (two|three)|all that apply|alege(ți)? (toate|două|doua|trei)|selecta(ți|ză|ti) (toate|două|doua|trei)|выберите (все|два|три)/i.test(stemLow);
    q.type = marked > 1 || multiHint ? 'multiple_choice_multiple' : 'multiple_choice_single';
  } else if (/_{3,}|…{2,}|\.{5,}/.test(q.stem) && (q.answerText || !q.options.length)) {
    q.type = 'fill_blank';
  } else {
    q.type = 'open_question';
    if (q.options.length) { // o singură variantă detectată: nu e întrebare cu variante
      q.stem += '\n' + q.options.map(o => `${o.letter}) ${o.text}`).join('\n');
      q.options = [];
    }
    if (!q.stem) warnings.push(`Întrebarea ${q.num} e goală.`);
  }
}

function publicQ(q) {
  const base = { num: q.num, type: q.type, question: clip(q.stem, 2000), points: 1, hasAnswer: !!q.hasAnswer };
  if (q.imgIds && q.imgIds.length) base.image_ids = q.imgIds.slice(0, 6);
  if (q.type === 'true_false') return { ...base, correct_answer: q.tf };
  if (q.type === 'fill_blank') return { ...base, correct_answer: q.answerText || '' };
  if (q.type === 'open_question') return { ...base, expected_answer: q.answerText || '' };
  return { ...base, options: q.options.slice(0, 20).map(o => ({ text: clip(o.text, 500), correct: !!o.marked })) };
}

// ---------- 4. Punct de intrare ----------
async function parseFile(buffer, filename, skip = null) {
  const ext = (String(filename).match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase() || '';
  let doc;
  if (ext === 'pdf' || buffer.slice(0, 5).toString() === '%PDF-') doc = await linesFromPdf(buffer);
  else if (ext === 'docx' || (buffer[0] === 0x50 && buffer[1] === 0x4B)) doc = await linesFromDocx(buffer);
  else if (['txt', 'md', 'text', ''].includes(ext)) doc = linesFromText(buffer.toString('utf8'));
  else throw new Error('Format neacceptat. Folosește PDF, DOCX sau TXT.');
  if (skip) { // rânduri de serviciu dintr-un export QuizMaster
    const kept = [];
    for (const l of doc.lines) {
      if (!skip.test(l.segs.map(s => s.text).join(' ').trim())) kept.push(l);
      else if (l.imgs && kept.length) (kept[kept.length - 1].imgs ||= []).push(...l.imgs);
    }
    doc.lines = kept;
  }
  if (!doc.lines.length) throw new Error('Nu am găsit text în fișier (dacă e un PDF scanat/imagine, nu poate fi citit).');
  const r = parseDocument(doc, filename);
  return r;
}

module.exports = { parseFile, parseDocument, linesFromText };
