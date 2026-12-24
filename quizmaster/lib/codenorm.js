// Normalizare cod pentru notarea automată a întrebărilor de tip „Cod / Task".
// Două coduri sunt considerate identice dacă diferă doar prin: spații/taburi în plus, linii goale,
// spații în jurul operatorilor și semnelor de punctuație, comentarii și (în Python) lățimea indentării.
// Textul din interiorul șirurilor ("...") rămâne exact așa cum e scris.
// NOTĂ: aceeași funcție este copiată și în public/teacher.html (simularea profesorului) — modifică în ambele locuri.

function normCode(src, lang) {
  lang = lang || 'text';
  const text = String(src == null ? '' : src).replace(/\r\n?/g, '\n').replace(/\t/g, '    ');
  if (lang === 'text') return JSON.stringify(text.split('\n').map(l => l.trim().replace(/\s+/g, ' ')).filter(Boolean));

  const py = lang === 'python';
  const lineC = { python: '#', sql: '--', javascript: '//', java: '//', c: '//', cpp: '//', csharp: '//', php: '//' }[lang] || '';
  const blockC = ['javascript', 'java', 'c', 'cpp', 'csharp', 'php', 'css', 'sql'].includes(lang) ? ['/*', '*/'] : lang === 'html' ? ['<!--', '-->'] : null;
  const unifyQuotes = ['python', 'javascript', 'php'].includes(lang);
  const lower = lang === 'sql';
  const OPS = ['>>>=', '<<=', '>>=', '**=', '//=', '===', '!==', '...', '==', '!=', '<=', '>=', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '&&', '||', '->', '=>', '::', '<<', '>>', '**', '//', '<>', '??', '?.'];
  const n = text.length;
  const toks = [];          // {v, indent?}
  let i = 0, depth = 0, lineStart = true, indent = 0;

  const push = v => {
    if (py && lineStart && depth === 0) toks.push({ nl: false, indent });
    lineStart = false;
    toks.push({ v });
  };

  while (i < n) {
    const ch = text[i];
    if (ch === '\n') {
      if (depth === 0 && !lineStart) { toks.push({ nl: true }); lineStart = true; }
      indent = 0; i++; continue;
    }
    if (ch === ' ') {
      if (lineStart && depth === 0) { let k = i; while (k < n && text[k] === ' ') k++; indent = k - i; i = k; } else i++;
      continue;
    }
    // comentarii
    if (lineC && text.startsWith(lineC, i)) { while (i < n && text[i] !== '\n') i++; continue; }
    if (blockC && text.startsWith(blockC[0], i)) { const e = text.indexOf(blockC[1], i + blockC[0].length); i = e < 0 ? n : e + blockC[1].length; continue; }
    // șiruri de caractere
    if (ch === '"' || ch === "'" || (ch === '`' && lang === 'javascript')) {
      const triple = py && text.startsWith(ch.repeat(3), i);
      const q = triple ? ch.repeat(3) : ch;
      let j = i + q.length, buf = '';
      while (j < n) {
        if (text[j] === '\\' && j + 1 < n) { buf += text[j] + text[j + 1]; j += 2; continue; }
        if (text.startsWith(q, j)) break;
        if (!triple && text[j] === '\n') break;
        buf += text[j]; j++;
      }
      i = Math.min(n, j + q.length);
      if (unifyQuotes && ch !== '`') buf = buf.replace(/\\(['"])/g, '$1');
      push('S' + (unifyQuotes && ch !== '`' ? '' : ch) + buf);
      continue;
    }
    // cuvinte / numere
    if (/[A-Za-z_$]/.test(ch)) { let j = i + 1; while (j < n && /[\w$]/.test(text[j])) j++; const w = text.slice(i, j); push('W' + (lower ? w.toLowerCase() : w)); i = j; continue; }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(text[i + 1] || ''))) { let j = i + 1; while (j < n && /[0-9a-zA-Z_.]/.test(text[j])) j++; push('N' + text.slice(i, j)); i = j; continue; }
    // operatori / punctuație
    const op = OPS.find(o => text.startsWith(o, i)) || ch;
    if (')]}'.includes(op)) depth = Math.max(0, depth - 1);
    push('P' + op);
    if ('([{'.includes(op)) depth++;
    i += op.length;
  }

  if (toks.length && toks[toks.length - 1].nl !== true) toks.push({ nl: true }); // ultima linie fără Enter = la fel ca una cu Enter
  if (!py) return JSON.stringify(toks.filter(t => t.v !== undefined).map(t => t.v));

  // Python: indentarea contează ca structură (nivele), nu ca număr de spații
  const out = [], stack = [0];
  for (const t of toks) {
    if (t.nl === true) { out.push('\n'); continue; }
    if (t.nl === false) {
      while (stack.length > 1 && stack[stack.length - 1] > t.indent) stack.pop();
      if (t.indent > stack[stack.length - 1]) stack.push(t.indent);
      out.push('L' + (stack.length - 1));
      continue;
    }
    out.push(t.v);
  }
  return JSON.stringify(out);
}

const sameCode = (a, b, lang) => normCode(a, lang) === normCode(b, lang);

module.exports = { normCode, sameCode };
