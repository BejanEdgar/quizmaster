'use strict';
// Export de teste în Word (.docx) și citirea înapoi a exporturilor proprii.
// Documentul este lizibil (răspunsurile corecte sunt evidențiate) și conține, ascuns,
// datele exacte ale testului (customXml), ca reimportul să nu piardă nimic.

const crypto = require('crypto');
const JSZip = require('jszip');
const QMX = require('../public/qextra.js');

const NS = 'urn:quizmaster:export:1';
const MAX_W = 5400000, MAX_H = 3600000; // dimensiunea maximă a unei imagini în document (EMU: ~15 × 10 cm)
const MIME = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };
const TYPE_NAMES = {
  multiple_choice_single: 'Alegere simplă', multiple_choice_multiple: 'Alegere multiplă', true_false: 'Adevărat / Fals',
  fill_blank: 'Completare', open_question: 'Întrebare deschisă', code_task: 'Cod / Task', matching: 'Potrivire', ...QMX.LABELS
};
const LANG_NAMES = { python: 'Python', sql: 'MS SQL', javascript: 'JavaScript', java: 'Java', c: 'C', cpp: 'C++', csharp: 'C#', html: 'HTML', text: 'Text simplu' };
// rândul cu tipul și punctajul; la reanalizarea unui document modificat este ignorat
const META_RE = /^\[[^\]]+ · [\d.,]+ (?:punct|puncte)\]$/;

const xml = s => String(s ?? '').replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// ---------- paragrafe ----------
function run(text, o = {}) {
  const pr = (o.mono ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>' : '') + (o.bold ? '<w:b/>' : '') + (o.italic ? '<w:i/>' : '') +
    (o.color ? `<w:color w:val="${o.color}"/>` : '') + (o.size ? `<w:sz w:val="${o.size}"/>` : '') + (o.mark ? '<w:highlight w:val="green"/>' : '');
  const body = String(text).replace(/\r\n?/g, '\n').split('\n')
    .map(line => line.split('\t').map(t => `<w:t xml:space="preserve">${xml(t)}</w:t>`).join('<w:tab/>')).join('<w:br/>');
  return `<w:r>${pr ? `<w:rPr>${pr}</w:rPr>` : ''}${body}</w:r>`;
}
function para(runs, o = {}) {
  const pr = (o.style ? `<w:pStyle w:val="${o.style}"/>` : '') + (o.keep ? '<w:keepNext/>' : '') +
    (o.shade ? '<w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/>' : '') +
    (o.before !== undefined || o.after !== undefined ? `<w:spacing w:before="${o.before || 0}" w:after="${o.after ?? 60}"/>` : '') +
    (o.indent ? `<w:ind w:left="${o.indent}"/>` : '');
  return `<w:p>${pr ? `<w:pPr>${pr}</w:pPr>` : ''}${runs}</w:p>`;
}

// dimensiunile unei imagini, din antetul fișierului
function imageSize(b) {
  try {
    if (b[0] === 0x89) return [b.readUInt32BE(16), b.readUInt32BE(20)];
    if (b[0] === 0x47) return [b.readUInt16LE(6), b.readUInt16LE(8)];
    if (b[0] === 0xFF) {
      for (let i = 2; i + 9 < b.length;) {
        const m = b[i + 1];
        if (m >= 0xC0 && m <= 0xCF && ![0xC4, 0xC8, 0xCC].includes(m)) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
        i += 2 + b.readUInt16BE(i + 2);
      }
    }
    const kind = b.slice(12, 16).toString('latin1');
    if (kind === 'VP8X') return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
    if (kind === 'VP8 ') return [b.readUInt16LE(26) & 0x3FFF, b.readUInt16LE(28) & 0x3FFF];
    if (kind === 'VP8L') { const v = b.readUInt32LE(21); return [(v & 0x3FFF) + 1, ((v >> 14) & 0x3FFF) + 1]; }
  } catch { /* antet neobișnuit */ }
  return [600, 400];
}

function drawing(n, buf) {
  const [w, h] = imageSize(buf);
  const k = Math.min(1, MAX_W / (w * 9525 || 1), MAX_H / (h * 9525 || 1));
  const cx = Math.max(1, Math.round(w * 9525 * k)), cy = Math.max(1, Math.round(h * 9525 * k));
  return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${n}" name="Imagine ${n}"/>` +
    '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
    `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${n}" name="image${n}"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="rImg${n}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>` +
    '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>';
}

const points = n => `${n} ${n === 1 ? 'punct' : 'puncte'}`;

function answerParagraphs(q) {
  const c = q.content || {}, out = [];
  const option = (i, text, correct) => para(run(`${String.fromCharCode(97 + i)}) ${text}${correct ? '  ✓' : ''}`, correct ? { bold: true, mark: true } : {}), { indent: 360 });
  const labelled = (label, value) => para(run(label + ': ', { bold: true }) + run(value, { mark: true }), { indent: 360 });
  const code = (label, text, mark) => {
    if (!text) return;
    out.push(para(run(label + ':', { bold: true }), { indent: 360, keep: true }));
    String(text).replace(/\r\n?/g, '\n').split('\n').forEach(line => out.push(para(run(line, { mono: true, size: 19, mark: mark && !!line.trim() }), { indent: 360, shade: true, after: 0 })));
  };
  switch (q.type) {
    case 'multiple_choice_single':
    case 'multiple_choice_multiple':
      (c.options || []).forEach((o, i) => out.push(option(i, o.text, o.correct)));
      break;
    case 'true_false':
      out.push(option(0, 'Adevărat', c.correct_answer === true), option(1, 'Fals', c.correct_answer === false));
      break;
    case 'fill_blank':
      out.push(labelled('Răspuns', c.correct_answer || ''));
      if (c.accepted_answers?.length) out.push(para(run('Se acceptă și: ' + c.accepted_answers.join('; ')), { indent: 360 }));
      break;
    case 'open_question':
      if (c.expected_answer) out.push(labelled('Răspuns', c.expected_answer));
      break;
    case 'code_task':
      out.push(para(run('Limbaj: ', { bold: true }) + run(LANG_NAMES[c.language] || c.language || ''), { indent: 360 }));
      code('Cod inițial', c.starter_code);
      if (c.locked_lines?.length) out.push(para(run('Linii blocate pentru elev: ' + c.locked_lines.map(i => i + 1).join(', ')), { indent: 360 }));
      code('Date de pregătire', c.setup_code);
      code('Soluția corectă', c.expected_answer, true);
      break;
    case 'matching':
      (c.pairs || []).forEach(p => out.push(para(run(`• ${p.left}  →  `) + run(p.right, { mark: true }), { indent: 360 })));
      break;
    case 'code_dropdown': { // fiecare listă apare ca [corect / greșit / ...], cu varianta corectă evidențiată
      out.push(para(run('Limbaj: ', { bold: true }) + run(LANG_NAMES[c.language] || c.language || ''), { indent: 360 }));
      let line = '';
      const flush = () => { out.push(para(line || run(' ', { mono: true }), { indent: 360, shade: true, after: 0 })); line = ''; };
      for (const p of QMX.parseTemplate(c.template)) {
        if (typeof p === 'string') p.split('\n').forEach((t, k) => { if (k) flush(); if (t) line += run(t, { mono: true, size: 19 }); });
        else line += run('[', { mono: true, size: 19 }) + run(p.options[0], { mono: true, size: 19, bold: true, mark: true }) + run(' / ' + p.options.slice(1).join(' / ') + ']', { mono: true, size: 19 });
      }
      flush();
      break;
    }
    case 'drag_drop': { // fiecare spațiu apare ca [răspuns], evidențiat; apoi bucățile-capcană
      const mono = c.language !== 'text';
      out.push(para(run('Limbaj: ', { bold: true }) + run(LANG_NAMES[c.language] || c.language || ''), { indent: 360 }));
      let line = '';
      const flush = () => { out.push(para(line || run(' ', { mono }), { indent: 360, shade: mono, after: 0 })); line = ''; };
      for (const p of QMX.parseSlots(c.template)) {
        if (typeof p === 'string') p.split('\n').forEach((t, k) => { if (k) flush(); if (t) line += run(t, { mono, size: 19 }); });
        else line += run('[', { mono, size: 19 }) + run(p.answer, { mono, size: 19, bold: true, mark: true }) + run(']', { mono, size: 19 });
      }
      flush();
      if (c.distractors?.length) out.push(para(run('Bucăți-capcană: ', { bold: true }) + run(c.distractors.join('   ·   '), { mono, size: 19 }), { indent: 360, before: 60 }));
      break;
    }
    case 'ordering':
      out.push(para(run('Ordinea corectă:', { bold: true }), { indent: 360, keep: true }));
      (c.items || []).forEach((it, k) => out.push(para(run(`${k + 1}. `) + run(it.text, { mono: c.language !== 'text', size: 19, mark: true }), { indent: 360, after: 0 })));
      if (c.distractors?.length) {
        out.push(para(run('Linii-capcană (nu se folosesc):', { bold: true }), { indent: 360, before: 60, keep: true }));
        c.distractors.forEach(it => out.push(para(run('• ') + run(it.text, { mono: c.language !== 'text', size: 19 }), { indent: 360, after: 0 })));
      }
      break;
    case 'yes_no':
      (c.statements || []).forEach(st => out.push(para(run(`• ${st.text}  —  `) + run(st.answer ? 'Da' : 'Nu', { bold: true, mark: true }), { indent: 360 })));
      break;
    case 'hot_area': {
      const ok = (c.areas || []).map((a, k) => (a.correct ? k + 1 : 0)).filter(Boolean);
      out.push(para(run(`Zone pe imagine: ${(c.areas || []).length}. Corecte: `) + run(ok.map(k => 'zona ' + k).join(', '), { mark: true }), { indent: 360 }));
      break;
    }
  }
  return out;
}

// text + ce este evidențiat: dacă se schimbă în Word, documentul se consideră modificat
function fingerprint(doc) {
  let all = '', marked = '';
  for (const r of doc.match(/<w:r[ >][\s\S]*?<\/w:r>/g) || []) {
    const t = [...r.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map(m => m[1]).join('');
    all += t;
    if (/<w:highlight w:val="(?!none)/.test(r)) marked += t;
  }
  const clean = s => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/[\s\u00AD\u2011]+/g, '');
  const images = (doc.match(/<a:blip [^>]*r:embed=/g) || []).length;
  return crypto.createHash('sha256').update(`${clean(all)}|${clean(marked)}|${images}`).digest('hex');
}

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

// test = { title, description, settings, questions: [{type, points, content}] }; readImage(url) → Buffer | null
async function buildDocx(test, readImage) {
  const zip = new JSZip();
  const rels = [`<Relationship Id="rStyles" Type="${REL}/styles" Target="styles.xml"/>`, `<Relationship Id="rData" Type="${REL}/customXml" Target="../customXml/item1.xml"/>`];
  const body = [para(run(test.title), { style: 'Title' })];
  if (test.description) body.push(para(run(test.description, { italic: true, color: '475569' })));
  let n = 0;
  const data = { title: test.title, description: test.description || '', settings: test.settings || {}, questions: [] };

  test.questions.forEach((q, i) => {
    const { images = [], ...content } = q.content || {};
    const kept = [];
    body.push(para(run(`[${TYPE_NAMES[q.type] || q.type} · ${points(q.points || 1)}]`, { color: '64748B', size: 18 }), { before: 240, after: 0, keep: true }));
    const [first, ...rest] = String(content.question || '').replace(/\r\n?/g, '\n').split('\n');
    body.push(para(run(`${i + 1}. ${first}`, { bold: true }), { keep: true }));
    rest.forEach(line => body.push(para(run(line))));
    const embed = url => { // imaginea intră în document; se întoarce poziția ei (pentru reimport)
      const buf = readImage(url);
      if (!buf) return -1;
      const ext = (url.match(/\.(png|jpg|gif|webp)$/) || [])[1] || 'png';
      n++;
      zip.file(`word/media/image${n}.${ext}`, buf, { compression: 'STORE' }); // imaginile sunt deja comprimate
      rels.push(`<Relationship Id="rImg${n}" Type="${REL}/image" Target="media/image${n}.${ext}"/>`);
      body.push(para(drawing(n, buf), { indent: 360 }));
      return n - 1;
    };
    for (const url of images) { const k = embed(url); if (k >= 0) kept.push(k); }
    if (content.hot_image) { const k = embed(content.hot_image); if (k >= 0) content.hot_image = k; else delete content.hot_image; }
    body.push(...answerParagraphs({ type: q.type, content }));
    data.questions.push({ type: q.type, points: q.points || 1, content: kept.length ? { ...content, images: kept } : content });
  });

  const document = HEAD + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
    `xmlns:r="${REL}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><w:body>${body.join('')}` +
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr></w:body></w:document>';
  const payload = Buffer.from(JSON.stringify({ ...data, fingerprint: fingerprint(document) }), 'utf8').toString('base64');

  zip.file('[Content_Types].xml', HEAD + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
    Object.entries(MIME).map(([e, m]) => `<Default Extension="${e}" ContentType="${m}"/>`).join('') +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
    '<Override PartName="/customXml/itemProps1.xml" ContentType="application/vnd.openxmlformats-officedocument.customXmlProperties+xml"/>' +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>');
  zip.file('_rels/.rels', HEAD + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    `<Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/>` +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>');
  zip.file('docProps/core.xml', HEAD + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">' +
    `<dc:title>${xml(test.title)}</dc:title><dc:creator>QuizMaster</dc:creator></cp:coreProperties>`);
  zip.file('word/document.xml', document);
  zip.file('word/_rels/document.xml.rels', HEAD + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join('')}</Relationships>`);
  zip.file('word/styles.xml', HEAD + '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri" w:eastAsia="Calibri"/><w:sz w:val="22"/><w:lang w:val="ro-RO"/></w:rPr></w:rPrDefault>' +
    '<w:pPrDefault><w:pPr><w:spacing w:after="60" w:line="259" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:color w:val="312E81"/><w:sz w:val="36"/></w:rPr></w:style></w:styles>');
  zip.file('customXml/item1.xml', HEAD + `<quizmaster xmlns="${NS}">${payload}</quizmaster>`);
  zip.file('customXml/itemProps1.xml', HEAD + `<ds:datastoreItem ds:itemID="{${crypto.randomUUID().toUpperCase()}}" xmlns:ds="http://schemas.openxmlformats.org/officeDocument/2006/customXml"><ds:schemaRefs><ds:schemaRef ds:uri="${NS}"/></ds:schemaRefs></ds:datastoreItem>`);
  zip.file('customXml/_rels/item1.xml.rels', HEAD + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/customXmlProps" Target="itemProps1.xml"/></Relationships>`);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
}

// Întoarce null dacă fișierul nu este un export QuizMaster.
// Altfel: { changed, title, description, settings, questions } – content.images devine lista de Buffer.
async function readExport(buffer) {
  if (buffer[0] !== 0x50 || buffer[1] !== 0x4B || !buffer.includes('customXml/')) return null;
  let zip, data;
  try {
    zip = await JSZip.loadAsync(buffer);
    for (const file of zip.file(/^customXml\/item\d*\.xml$/)) {
      const m = (await file.async('string')).match(new RegExp(`<quizmaster xmlns="${NS}">([A-Za-z0-9+/=\\s]+)</quizmaster>`));
      if (m) { data = JSON.parse(Buffer.from(m[1], 'base64').toString('utf8')); break; }
    }
  } catch { return null; }
  if (!data || !Array.isArray(data.questions)) return null;

  const document = await zip.file('word/document.xml')?.async('string') || '';
  if (fingerprint(document) !== data.fingerprint) return { changed: true };

  // imaginile se iau în ordinea din document (Word le poate redenumi la salvare)
  const rels = await zip.file('word/_rels/document.xml.rels')?.async('string') || '';
  const targets = {};
  for (const [tag] of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = tag.match(/\bId="([^"]+)"/)?.[1], target = tag.match(/\bTarget="([^"]+)"/)?.[1];
    if (id && target) targets[id] = target.startsWith('/') ? target.slice(1) : 'word/' + target;
  }
  const embeds = [...document.matchAll(/<a:blip [^>]*r:embed="([^"]+)"/g)].map(m => m[1]);
  const questions = [];
  for (const q of data.questions) {
    const content = { ...q.content };
    if (content.images) {
      const found = await Promise.all(content.images.map(i => zip.file(targets[embeds[i]] || '')?.async('nodebuffer') || null));
      content.images = found.filter(Boolean);
    }
    if (typeof content.hot_image === 'number') content.hot_image = await zip.file(targets[embeds[content.hot_image]] || '')?.async('nodebuffer') || null;
    questions.push({ type: q.type, points: q.points, content });
  }
  return { changed: false, title: data.title, description: data.description, settings: data.settings, questions };
}

module.exports = { buildDocx, readExport, META_RE };
