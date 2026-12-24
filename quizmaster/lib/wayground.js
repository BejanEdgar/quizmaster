'use strict';
// Import din Wayground (fostul Quizizz): transformă testele (JSON-ul folosit de Wayground) în întrebări QuizMaster.
// Imaginile rămân deocamdată adrese de pe internet; serverul le descarcă și le înlocuiește cu fișiere locale.

const HEX24 = /^[0-9a-f]{24}$/i;
const ENT = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = s => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] !== '#') return ENT[e.toLowerCase()] ?? m;
  const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  try { return String.fromCodePoint(n); } catch { return ''; }
});
// formulele matematice: se păstrează textul LaTeX
const MATH = /<span\b[^>]*\bdata-value="([^"]*)"[^>]*>[\s\S]*?<\/span>/gi;

// HTML → text simplu (spațiile libere devin „____”)
function txt(html, blank = ' ____ ') {
  return decode(String(html ?? '')
    .replace(MATH, (m, v) => ` ${v} `)
    .replace(/<blank\b[^>]*>[\s\S]*?<\/blank>/gi, blank)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '• ')
    .replace(/<\/(p|div|li|h[1-6]|tr|pre)>/gi, '\n')
    .replace(/<[^>]+>/g, ''))
    .replace(/[\u200b\ufeff]/g, '').replace(/[ \t\u00a0]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
// HTML → formatarea acceptată de QuizMaster (îngroșat, cursiv, subliniat, cod); null dacă nu are formatare
function rich(html) {
  const h = String(html ?? '');
  if (!/<(strong|b|em|i|u|code|pre)\b/i.test(h)) return null;
  const out = h.replace(MATH, (m, v) => ` ${v} `)
    .replace(/<blank\b[^>]*>[\s\S]*?<\/blank>/gi, ' ____ ')
    .replace(/<(\/?)(strong|b)\b[^>]*>/gi, '<$1b>').replace(/<(\/?)(em|i)\b[^>]*>/gi, '<$1i>')
    .replace(/<(\/?)u\b[^>]*>/gi, '<$1u>').replace(/<(\/?)(code|pre)\b[^>]*>/gi, '<$1code>')
    .replace(/<br\s*\/?>/gi, '<br>').replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '<br>')
    .replace(/<(?!\/?(b|i|u|code|br)>)[^>]+>/gi, '')
    .replace(/[\u200b\ufeff]/g, '').replace(/(<br>\s*){3,}/g, '<br><br>').replace(/^(\s*<br>)+|(<br>\s*)+$/g, '');
  return out.trim() || null;
}
// ===== Cod în textul întrebării =====
// Liniile care arată a cod (Python / SQL) devin bloc de cod; numerotarea „1)” / „1.” din fața lor dispare.
const escH = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const NUM = /^\s*\d{1,3}[.)]\s?/;
const PY_BLOCK = /^(def|class|if|elif|for|while|with|try|except|finally|else|async\s+def)\b[^]*:\s*(#.*)?$/;
const PY_LINE = /^(return\b|import\s+\w|from\s+[\w.]+\s+import\b|print\s*\(|pass$|break$|continue$|raise\b|assert\b|yield\b|global\s+\w|nonlocal\s+\w|lambda\b|del\s+\w|#|>>>)/;
const ASSIGN = /^[A-Za-z_]\w*(\s*,\s*[A-Za-z_]\w*)*(\[[^\]]*\]|\.\w+)*\s*(=|\+=|-=|\*=|\/=|\/\/=|%=|\*\*=)(?!=)\s*\S/;
const CALL = /^[A-Za-z_][\w.]*\(.*\)\s*(#.*)?$/;
const SQL = /^(SELECT|INSERT\s+INTO|UPDATE|DELETE\s+FROM|CREATE\s+(TABLE|VIEW|INDEX|DATABASE)|ALTER\s+TABLE|DROP\s+(TABLE|VIEW)|FROM|WHERE|GROUP\s+BY|ORDER\s+BY|HAVING|(INNER|LEFT|RIGHT|FULL)?\s*JOIN|VALUES|SET)\b/;
const NUM_ONLY = /^\s*\d{1,3}[.)]/;
// indentarea: fiecare nivel distinct devine 4 spații (după numerotare rămân adesea 1, 3, 7 … spații)
function levels(ls) {
  const w = l => l.match(/^ */)[0].length;
  const widths = [...new Set(ls.filter(l => l.trim()).map(w))].sort((a, b) => a - b);
  return ls.map(l => (l.trim() ? '    '.repeat(widths.indexOf(w(l))) + l.trimStart() : ''));
}
const looksCode = l => { const t = l.trim(); return !!t && (PY_BLOCK.test(t) || PY_LINE.test(t) || ASSIGN.test(t) || CALL.test(t) || SQL.test(t)); };

// HTML → linii, cu indentarea păstrată; liniile din <pre> / blocuri <code> sunt marcate ca fiind cod (\u0004)
function rawLines(html) {
  return decode(String(html ?? '')
    .replace(MATH, (m, v) => ` ${v} `)
    .replace(/<blank\b[^>]*>[\s\S]*?<\/blank>/gi, ' ____ ')
    .replace(/<(pre|code)\b[^>]*>([\s\S]*?)<\/\1>/gi, (m, t, body) => (t.toLowerCase() === 'pre' || /<br|\n/i.test(body)
      ? '\n' + body.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').split('\n').map(l => '\u0004' + l).join('\n') + '\n' : body))
    .replace(/<br\s*\/?>/gi, '\n').replace(/<li\b[^>]*>/gi, '• ').replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n').replace(/<[^>]+>/g, ''))
    .replace(/[\u200b\ufeff]/g, '').replace(/\u00a0/g, ' ').replace(/\t/g, '    ')
    .split('\n').map(l => l.replace(/\s+$/, ''));
}
// indentarea pierdută (tot blocul la stânga): corpul de după „…:” se mută cu 4 spații
function reindent(block) {
  if (block.some(l => /^\s/.test(l)) || !block.some(l => /:\s*(#.*)?$/.test(l))) return block;
  const out = []; let depth = 0, inBody = false;
  for (const [i, l] of block.entries()) {
    const prev = block[i - 1] || '';
    if (/^(def|class|@)\b|^if\s+__name__/.test(l)) depth = 0;
    else if (/^(else|elif|except|finally)\b/.test(l)) depth = Math.max(0, depth - 1);
    else if (i && /:\s*(#.*)?$/.test(prev)) depth++;
    else if (inBody && /^(return|break|continue|pass|raise)\b/.test(prev.trim())) depth = Math.max(0, depth - 1);
    inBody = depth > 0;
    out.push('    '.repeat(depth) + l);
  }
  return out;
}
// textul întrebării → { text, html }; html = null dacă nu are cod și nici altă formatare
function formatQ(src) {
  const lines = rawLines(src);
  const isCode = lines.map(l => l.startsWith('\u0004') || looksCode(l.replace(NUM, '')));
  if (!isCode.some(Boolean)) return { text: txt(src), html: rich(src) };
  const parts = []; // { code: bool, lines: [] }
  lines.forEach((l, i) => {
    const code = isCode[i] || (!!l.trim() && /^\s{2,}/.test(l) && (isCode[i - 1] || isCode[i + 1])); // linie indentată lângă cod
    const last = parts[parts.length - 1];
    if (last && last.code === code && (code ? !!l.trim() || l.startsWith('\u0004') : true)) last.lines.push(l);
    else parts.push({ code, lines: [l] });
  });
  const text = [], html = [];
  for (const p of parts) {
    if (p.code) {
      let ls = p.lines.map(l => l.replace(/^\u0004/, ''));
      if (ls.some(l => NUM.test(l))) ls = ls.map(l => l.replace(NUM_ONLY, '')); // fără „1)” / „1.” în fața liniilor de cod
      ls = reindent(levels(ls));
      while (ls.length && !ls[ls.length - 1].trim()) ls.pop();
      if (!ls.length) continue;
      text.push(ls.join('\n'));
      html.push(`<code>${ls.map(escH).join('<br>')}</code>`);
    } else {
      const t = p.lines.map(l => l.trim().replace(/\s+/g, ' ')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
      if (!t) continue;
      text.push(t);
      html.push(escH(t).replace(/\n/g, '<br>'));
    }
  }
  return { text: text.join('\n'), html: html.join('<br>') };
}

const images = media => (Array.isArray(media) ? media : [])
  .filter(m => m && typeof m.url === 'string' && /^https:\/\//i.test(m.url) && (!m.type || /image/i.test(m.type)))
  .map(m => m.url);
const optId = o => String(o?.id || o?._id || '');
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

// răspunsul unei întrebări cu variante: index sau id → index
function indexOf(opts, a) {
  if (typeof a === 'number') return Number.isInteger(a) && a >= 0 && a < opts.length ? a : -1;
  if (typeof a === 'string') { const i = opts.findIndex(o => o.id === a); return i >= 0 ? i : (/^\d+$/.test(a) ? indexOf(opts, +a) : -1); }
  return -1;
}
// pentru spațiile libere: { idSpațiu: [id-urile variantelor corecte] }
function targetMap(s) {
  const map = new Map();
  for (const a of Array.isArray(s.answer) ? s.answer : []) {
    if (!a || typeof a !== 'object' || !a.targetId) continue;
    map.set(String(a.targetId), (Array.isArray(a.optionId) ? a.optionId : [a.optionId]).filter(Boolean).map(String));
  }
  return map;
}

/** Transformă un test Wayground; întoarce { title, questions, warnings }. Imaginile sunt încă adrese https. */
function convertQuiz(quiz) {
  const info = quiz?.info || {};
  const title = clip(txt(info.name) || 'Test din Wayground', 200);
  let list = Array.isArray(quiz?.questions) && quiz.questions.length ? quiz.questions : Array.isArray(info.questions) ? info.questions : [];
  if (!list.length && Array.isArray(info.questionDrafts)) list = info.questionDrafts.filter(q => q && typeof q === 'object');
  const warnings = [], questions = [], skipped = {};
  const skip = (n, why) => { skipped[why] = (skipped[why] || 0) + 1; void n; };
  // textele de lectură (COMPREHENSION) se pun în fața întrebărilor care țin de ele
  const passages = new Map();
  for (const q of list) if (/COMPREHENSION|PASSAGE/i.test(q?.structure?.kind || q?.type || '')) passages.set(String(q._id || q.id), formatQ(q.structure?.query?.text));

  list.forEach((q, n) => {
    const s = q?.structure || {};
    const kind = String(s.kind || q?.type || '').toUpperCase();
    if (/COMPREHENSION|PASSAGE/.test(kind)) return;
    if (/SLIDE|CONTENT|INFO|WEBPAGE/.test(kind)) return skip(n, 'diapozitive fără întrebare');
    const points = Math.min(100, Math.max(1, Math.round(Number(s.marks?.correct) || 1)));
    const passage = passages.get(String(q.comprehensionQuestionId || ''));
    const fq = formatQ(s.query?.text);
    let question = fq.text;
    let qhtml = fq.html;
    if (passage) { // textul de lectură în fața întrebării (cu blocurile lui de cod, dacă are)
      if (passage.html || qhtml) qhtml = `${passage.html || escH(passage.text).replace(/\n/g, '<br>')}<br><br>${qhtml || escH(question).replace(/\n/g, '<br>')}`;
      question = `${passage.text}\n\n${question}`;
    }
    const imgs = images(s.query?.media);
    const opts = (Array.isArray(s.options) ? s.options : []).map((o, i) => ({ id: optId(o) || 'o' + i, text: txt(o?.text), img: images(o?.media)[0] || null, geometry: o?.geometry }));
    // variantele care sunt doar imagine: imaginea trece la întrebare, varianta primește o etichetă
    const labelImages = arr => arr.forEach((o, i) => {
      if (o.img && imgs.length < 6) { imgs.push(o.img); if (!o.text) o.text = `Imaginea ${String.fromCharCode(65 + i)}`; }
      if (!o.text) o.text = `Varianta ${String.fromCharCode(65 + i)}`;
    });
    const base = (extra = {}) => {
      const content = { question: clip(question || 'Întrebare', 2000), ...extra };
      if (qhtml) content.question_html = qhtml;
      if (imgs.length) content.images = imgs.slice(0, 6);
      return content;
    };
    const push = (type, content) => questions.push({ type, points, content });
    const open = (expected, why) => { if (why) skip(n, why); push('open_question', base({ expected_answer: clip(expected || '', 5000) })); };
    const noKey = s.settings?.hasCorrectAnswer === false;

    if (kind === 'MCQ' || kind === 'MSQ') {
      if (opts.length < 2) return open('', 'întrebări cu mai puțin de 2 variante (importate ca deschise)');
      labelImages(opts);
      const ans = (Array.isArray(s.answer) ? s.answer : [s.answer]).map(a => indexOf(opts, a)).filter(i => i >= 0);
      if (noKey || !ans.length) return skip(n, 'sondaje fără răspuns corect');
      const multi = kind === 'MSQ' || ans.length > 1;
      const options = opts.slice(0, 20).map((o, i) => ({ id: 'o' + i, text: clip(o.text, 500), correct: ans.includes(i) }));
      if (!options.some(o => o.correct)) return skip(n, 'sondaje fără răspuns corect');
      return push(multi ? 'multiple_choice_multiple' : 'multiple_choice_single', base({ options }));
    }
    if (kind === 'BLANK') {
      const map = targetMap(s);
      const byId = new Map(opts.map(o => [o.id, o.text]));
      const sets = map.size ? [...map.values()].map(ids => ids.map(id => byId.get(id)).filter(Boolean)) : [opts.map(o => o.text).filter(Boolean)];
      if (sets.length === 1 && sets[0].length) return push('fill_blank', base({ correct_answer: clip(sets[0][0], 500), accepted_answers: sets[0].slice(1, 31).map(a => clip(a, 500)) }));
      if (sets.length > 1) return open(sets.map((a, i) => `(${i + 1}) ${a.join(' / ')}`).join('\n'), 'completări cu mai multe spații (importate ca deschise, cu răspunsul ca referință)');
      return open('', 'completări fără răspuns (importate ca deschise)');
    }
    if (kind === 'DROPDOWN' || kind === 'DRAGNDROP') {
      const map = targetMap(s), byId = new Map(opts.map(o => [o.id, o.text]));
      const esc = t => t.replace(/\|/g, '\\|').replace(/\]\]/g, '] ]').replace(/\n/g, ' ').slice(0, 200);
      let ok = true;
      const lists = [];
      // fiecare spațiu devine o listă: întâi varianta corectă, apoi celelalte variante ale întrebării
      const drag = kind === 'DRAGNDROP', used = new Set();
      const slotText = t => t.replace(/[\]\n]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
      const tpl = String(s.query?.text || '').replace(/<blank\b[^>]*\bid="([^"]*)"[^>]*>[\s\S]*?<\/blank>/gi, (m, id) => {
        const right = (map.get(id) || []).map(i => byId.get(i)).filter(Boolean);
        if (drag) { // trage în spații: fiecare spațiu primește răspunsul lui; restul variantelor devin bucăți-capcană
          const ans = right.length ? slotText(right[0]) : '';
          if (!ans) { ok = false; return ' ____ '; }
          used.add(ans); lists.push(`[[${ans}]]`);
          return `\u0003${lists.length - 1}\u0003`;
        }
        const all = [...new Set([right[0], ...opts.map(o => o.text).filter(t => t && !right.includes(t))].filter(Boolean).map(esc))].slice(0, 10);
        if (!right.length || all.length < 2) { ok = false; return ' ____ '; }
        lists.push(`[[${all.join('|')}]]`);
        return `\u0003${lists.length - 1}\u0003`;
      });
      if (ok && lists.length) {
        let template = rawLines(tpl).map(l => l.replace(/^\u0004/, '')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
        const tl = template.split('\n'), codeish = tl.filter(l => looksCode(l.replace(NUM, '').replace(/\u0003\d+\u0003/g, 'x'))).length;
        let lang = 'text';
        if (codeish && codeish * 2 >= tl.filter(l => l.trim()).length) {
          lang = 'python';
          template = levels(tl.some(l => NUM.test(l)) ? tl.map(l => l.replace(NUM_ONLY, '')) : tl).join('\n');
        } else template = tl.map(l => l.trim().replace(/\s+/g, ' ')).join('\n');
        if (drag) template = template.replace(/\[\[/g, '\\[['); // „[[” din textul original nu e spațiu
        template = template.replace(/\u0003(\d+)\u0003/g, (m, k) => lists[k]);
        question = kind === 'DROPDOWN' ? 'Alege varianta corectă din fiecare listă.' : 'Completează spațiile libere cu variantele potrivite.';
        if (drag) {
          const distractors = [...new Set(opts.map(o => slotText(o.text || '')).filter(t => t && !used.has(t)))].slice(0, 10);
          return push('drag_drop', base({ language: lang, template, distractors }));
        }
        return push('code_dropdown', base({ language: lang, template }));
      }
      return open([...map.values()].map((ids, i) => `(${i + 1}) ${ids.map(id => byId.get(id)).filter(Boolean).join(' / ')}`).join('\n'), 'liste fără variante (importate ca deschise)');
    }
    if (kind === 'MATCH') {
      const matches = (Array.isArray(s.matches) ? s.matches : []).map((o, i) => ({ id: optId(o), text: txt(o?.text), img: images(o?.media)[0] || null, i }));
      labelImages(opts); labelImages(matches);
      // answer[i] = perechea variantei i din „matches” (de obicei [0,1,2,…])
      const ans = Array.isArray(s.answer) && s.answer.length === opts.length ? s.answer.map(a => (Number.isInteger(+a) ? +a : matches.findIndex(m => m.id === a))) : opts.map((o, i) => i);
      const pairs = opts.map((o, i) => ({ left_id: 'l' + i, left: clip(matches[ans[i]]?.text || '', 500), right_id: 'r' + i, right: clip(o.text, 500) })).filter(p => p.left && p.right).slice(0, 20);
      if (pairs.length >= 2) return push('matching', base({ pairs }));
      return open('', 'potriviri incomplete (importate ca deschise)');
    }
    if (kind === 'REORDER') {
      labelImages(opts);
      const order = Array.isArray(s.answer) && s.answer.length ? s.answer.map(a => indexOf(opts, a)).filter(i => i >= 0) : opts.map((o, i) => i);
      // la ordonarea liniilor de cod contează indentarea: se păstrează spațiile de la început
      const lead = i => (decode(String(s.options[i]?.text || '').replace(/<[^>]+>/g, '')).match(/^[ \u00a0]+/) || [''])[0].replace(/\u00a0/g, ' ');
      const items = order.map((i, k) => ({ id: 'l' + k, text: clip(lead(i) + opts[i].text.replace(/\s*\n\s*/g, ' '), 300) })).slice(0, 30);
      if (s.order === 'desc') items.reverse();
      if (items.length >= 2) return push('ordering', base({ language: 'text', items, distractors: [] }));
      return open('', 'ordonări incomplete (importate ca deschise)');
    }
    if (kind === 'HOTSPOT') {
      const hot = imgs[0];
      const ans = new Set((Array.isArray(s.answer) ? s.answer : [s.answer]).map(String));
      const pts = opts.map((o, i) => ({ id: 'z' + i, p: o.geometry?.points?.[0], correct: ans.has(o.id) || ans.has(String(i)) })).filter(z => z.p && Number.isFinite(+z.p.x) && Number.isFinite(+z.p.y));
      if (hot && pts.length >= 2 && pts.some(z => z.correct)) {
        imgs.splice(0, 1);
        return push('hot_area', base({ hot_image: hot, _points: pts.map(z => ({ id: z.id, x: +z.p.x, y: +z.p.y, correct: z.correct })) }));
      }
      return open('', 'zone pe imagine incomplete (importate ca deschise)');
    }
    if (kind === 'OPEN' || kind === 'DRAW' || kind === 'VIDEO' || kind === 'AUDIO') return open(txt(s.explain?.text), kind === 'OPEN' ? null : 'răspunsuri desenate / video / audio (importate ca întrebări deschise)');
    if (kind === 'POLL' || kind === 'WORDCLOUD') return skip(n, 'sondaje fără răspuns corect');
    // tipuri pe care QuizMaster nu le are (ecuații, grafice, clasificare, etichete pe imagine …): rămân ca întrebări deschise
    labelImages(opts);
    const map = targetMap(s), byId = new Map(opts.map(o => [o.id, o.text]));
    const ref = map.size ? [...map.values()].map((ids, i) => `(${i + 1}) ${ids.map(id => byId.get(id)).filter(Boolean).join(', ')}`).join('\n')
      : (Array.isArray(s.answer) ? s.answer : [s.answer]).map(a => opts[indexOf(opts, a)]?.text).filter(Boolean).join(', ');
    return open(ref, `tipuri fără echivalent (${kind || 'necunoscut'}) – importate ca deschise`);
  });
  for (const [why, k] of Object.entries(skipped)) warnings.push(`${k} × ${why}`);
  return { title, questions, warnings };
}

// dimensiunile unei imagini (PNG, JPG, GIF, WEBP) – pentru a transforma punctele zonelor în procente
function imageSize(b) {
  try {
    if (b[0] === 0x89 && b[1] === 0x50) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
    if (b.slice(0, 3).toString('latin1') === 'GIF') return { w: b.readUInt16LE(6), h: b.readUInt16LE(8) };
    if (b.slice(0, 4).toString('latin1') === 'RIFF') {
      const t = b.slice(12, 16).toString('latin1');
      if (t === 'VP8X') return { w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
      if (t === 'VP8 ') return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
      if (t === 'VP8L') { const v = b.readUInt32LE(21); return { w: 1 + (v & 0x3fff), h: 1 + ((v >> 14) & 0x3fff) }; }
    }
    if (b[0] === 0xFF && b[1] === 0xD8) {
      let i = 2;
      while (i < b.length - 9) {
        if (b[i] !== 0xFF) { i++; continue; }
        const m = b[i + 1], len = b.readUInt16BE(i + 2);
        if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
        i += 2 + len;
      }
    }
  } catch { /* imagine necunoscută */ }
  return null;
}
// zonele (puncte în pixeli) → dreptunghiuri în procente, în jurul fiecărui punct
function finishHotArea(content, size) {
  const pts = content._points; delete content._points;
  if (!size || !size.w || !size.h) return false;
  const W = 9, H = 9 * size.w / size.h; // aproximativ un cerc de ~9% din lățime
  content.areas = pts.map(p => {
    const cx = p.x / size.w * 100, cy = p.y / size.h * 100;
    const h = Math.min(30, Math.max(3, H)), x = Math.min(100 - W, Math.max(0, cx - W / 2)), y = Math.min(100 - h, Math.max(0, cy - h / 2));
    return { id: p.id, x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100, w: W, h: Math.round(h * 100) / 100, correct: p.correct };
  });
  return true;
}

// id-urile testelor dintr-un text cu linkuri (sau id-uri simple)
function idsFromText(text) {
  const out = new Set();
  for (const m of String(text || '').matchAll(/(?:^|[^0-9a-f])([0-9a-f]{24})(?![0-9a-f])/gi)) out.add(m[1].toLowerCase());
  return [...out].slice(0, 500);
}

module.exports = { convertQuiz, imageSize, finishHotArea, idsFromText, HEX24, txt, formatQ };
