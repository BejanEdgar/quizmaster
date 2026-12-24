// Formatare simplă (bold / italic / underline / code) pentru textul întrebării.
// Același fișier rulează în browser (profesor + elev) și pe server (curățare).
// Se păstrează DOAR etichetele <b> <i> <u> <code> <br>; orice altceva este transformat în text.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.QMRich = factory();
})(this, function () {
  'use strict';
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const unesc = s => s.replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const SPLIT = /(<\/?(?:b|i|u|code)>|<br\s*\/?>)/i, TAG = /^<(\/?)(b|i|u|code|br)\s*\/?>$/i;
  const HAS_FMT = /<(?:b|i|u|code)>/;

  // stilul „code" (ca editorul de Python): același aspect la profesor, elev și în rezultate
  if (typeof document !== 'undefined' && !document.getElementById('qm-rich-css')) {
    const st = document.createElement('style');
    st.id = 'qm-rich-css';
    st.textContent = 'code:not(.ai-note code){display:inline-block;max-width:100%;box-sizing:border-box;vertical-align:baseline;margin:2px 1px;padding:1px 8px;' +
      "border-radius:6px;background:#1e1e1e;color:#d4d4d4;border:1px solid #3c3c3c;font:500 .88em/1.6 'Cascadia Code','Cascadia Mono',Consolas,'SF Mono',Menlo,'Liberation Mono',monospace;" +
      'white-space:pre-wrap;word-break:break-word;tab-size:4;text-align:left;text-decoration:none}';
    document.head.appendChild(st);
  }

  // HTML primit → HTML sigur (doar b/i/u/br, etichete echilibrate); '' dacă e prea lung
  function clean(html, max = 8000) {
    if (typeof html !== 'string') return '';
    const open = { b: 0, i: 0, u: 0, code: 0 };
    let out = '';
    for (const part of html.split(SPLIT)) {
      const m = TAG.exec(part);
      if (!m) { out += esc(unesc(part)); continue; }
      const t = m[2].toLowerCase();
      if (t === 'br') out += '<br>';
      else if (m[1]) { if (open[t] > 0) { open[t]--; out += `</${t}>`; } }
      else { open[t]++; out += `<${t}>`; }
    }
    for (const t of ['code', 'u', 'i', 'b']) while (open[t]-- > 0) out += `</${t}>`;
    out = out.replace(/<(b|i|u|code)><\/\1>/g, ''); // etichete goale
    return out.length <= max ? out : '';
  }

  // cum se afișează întrebarea (elev, rezultate, simulare)
  const html = c => (c && c.question_html ? clean(c.question_html) : esc((c && c.question) || ''));

  // pune întrebarea în editor (div contenteditable)
  const toDom = (el, c) => { el.innerHTML = c && c.question_html ? clean(c.question_html) : esc((c && c.question) || '').replace(/\n/g, '<br>'); };

  // editor → { text (simplu), html (null dacă nu există formatare) }
  // în interiorul lui <code> nu se păstrează b / i / u (cod = text simplu, cu indentarea intactă)
  function fromDom(el) {
    let h = '', t = '';
    const walk = (n, f) => {
      if (n.nodeType === 3) {
        const s = n.nodeValue.replace(/\u00a0/g, ' ').replace(/\u200b/g, '');
        if (!s) return;
        t += s;
        let x = esc(s);
        if (!f.code) { if (f.u) x = `<u>${x}</u>`; if (f.i) x = `<i>${x}</i>`; if (f.b) x = `<b>${x}</b>`; }
        h += x; return;
      }
      if (n.nodeType !== 1) return;
      const tag = n.tagName;
      if (tag === 'BR') { h += '<br>'; t += '\n'; return; }
      if (tag === 'CODE') {
        if (f.code) { n.childNodes.forEach(c => walk(c, f)); return; }
        const h0 = h.length, t0 = t.length;
        h += '<code>';
        n.childNodes.forEach(c => walk(c, { code: true }));
        if (!t.slice(t0).trim()) { h = h.slice(0, h0); t = t.slice(0, t0); } // cod gol → dispare
        else h += '</code>';
        return;
      }
      const st = n.style || {}, dec = (st.textDecorationLine || st.textDecoration || '');
      const g = {
        code: f.code,
        b: f.b || tag === 'B' || tag === 'STRONG' || /^(bold|[6-9]00)$/.test(st.fontWeight),
        i: f.i || tag === 'I' || tag === 'EM' || st.fontStyle === 'italic',
        u: f.u || tag === 'U' || /underline/.test(dec)
      };
      const block = tag === 'DIV' || tag === 'P';
      if (block && t && !t.endsWith('\n')) { h += '<br>'; t += '\n'; }
      n.childNodes.forEach(c => walk(c, g));
    };
    el.childNodes.forEach(c => walk(c, {}));
    for (let p; p !== h;) { p = h; h = h.replace(/<\/u><u>|<\/i><i>|<\/b><b>|<\/code><code>/g, ''); }
    h = h.replace(/<code>(?:<br>)+/g, '<code>').replace(/(?:<br>)+<\/code>/g, '</code>').replace(/^(?:<br>)+|(?:<br>)+$/g, '');
    return { text: t.trim(), html: HAS_FMT.test(h) ? h : null };
  }

  // ---- buton „code" din editor (doar în browser) ----
  const ZW = '\u200b'; // caracter invizibil: permite cursorului să iasă din / să intre în blocul de cod
  const codeOf = (ed, node) => { for (let n = node; n && n !== ed; n = n.parentNode) if (n.nodeType === 1 && n.tagName === 'CODE') return n; return null; };
  const unwrap = c => { const p = c.parentNode; while (c.firstChild) p.insertBefore(c.firstChild, c); p.removeChild(c); };
  const stripFmt = c => c.querySelectorAll('b,i,u,strong,em,span,font').forEach(unwrap);
  const caretAt = (node, off) => { const r = document.createRange(); r.setStart(node, off); r.collapse(true); const s = getSelection(); s.removeAllRanges(); s.addRange(r); };

  // se asigură că există text înainte și după bloc (altfel cursorul nu poate ieși din cod)
  function pad(c) {
    if (!c.previousSibling) c.parentNode.insertBefore(document.createTextNode(ZW), c);
    if (!c.nextSibling) c.parentNode.appendChild(document.createTextNode(ZW));
    else if (c.nextSibling.nodeType !== 3) c.parentNode.insertBefore(document.createTextNode(ZW), c.nextSibling);
  }

  // marginile liniei curente (între două <br> / marginile editorului), pentru cursor fără selecție
  function lineRange(ed, node, off) {
    let top = node; while (top.parentNode && top.parentNode !== ed) top = top.parentNode;
    const r = document.createRange();
    let a = node === ed ? ed.childNodes[off] || null : top, b = a;
    if (node === ed) { // cursorul e direct în editor: pornește de la copilul indicat
      a = ed.childNodes[off - 1] && ed.childNodes[off - 1].nodeName !== 'BR' ? ed.childNodes[off - 1] : ed.childNodes[off] || null;
      b = a;
    }
    if (!a) return null;
    while (a.previousSibling && a.previousSibling.nodeName !== 'BR') a = a.previousSibling;
    while (b.nextSibling && b.nextSibling.nodeName !== 'BR') b = b.nextSibling;
    if (a.nodeName === 'BR') return null;
    r.setStartBefore(a); r.setEndAfter(b);
    return r;
  }

  // comută „code" pe selecție (sau pe linia curentă); returnează true dacă e activ după comutare
  function toggleCode(ed) {
    const sel = getSelection();
    if (!sel.rangeCount || !ed.contains(sel.anchorNode)) return false;
    let r = sel.getRangeAt(0);
    const c1 = codeOf(ed, r.startContainer), c2 = codeOf(ed, r.endContainer);
    if (c1 || c2) { // deja cod → scoate formatarea (tot blocul atins)
      new Set([c1, c2].filter(Boolean)).forEach(unwrap); ed.normalize();
      return false;
    }
    if (r.collapsed) {
      const lr = lineRange(ed, r.startContainer, r.startOffset);
      if (!lr || !lr.toString().replace(/\u200b/g, '').trim()) { // linie goală → bloc nou, cursorul înăuntru
        const c = document.createElement('code'), z = document.createTextNode(ZW);
        c.appendChild(z); r.insertNode(c); pad(c); caretAt(z, 1); return true;
      }
      r = lr;
    }
    const c = document.createElement('code');
    c.appendChild(r.extractContents());
    stripFmt(c);
    r.insertNode(c); pad(c);
    const rr = document.createRange(); rr.selectNodeContents(c); sel.removeAllRanges(); sel.addRange(rr);
    return true;
  }

  // taste speciale în blocul de cod (returnează true dacă a tratat tasta):
  //  Tab = 4 spații · Enter = linie nouă în bloc · Enter pe linie goală la sfârșit = ieșire din bloc
  function codeKey(ed, e) {
    const sel = getSelection();
    if (!sel.rangeCount) return false;
    const c = codeOf(ed, sel.anchorNode);
    if (!c) return false;
    if (e.key === 'Tab' && !e.shiftKey) { document.execCommand('insertText', false, '    '); return true; }
    if (e.key !== 'Enter' || e.ctrlKey || e.metaKey) return false;
    const r = sel.getRangeAt(0);
    r.deleteContents();
    const tail = document.createRange(); tail.setStart(r.endContainer, r.endOffset); tail.setEnd(c, c.childNodes.length);
    const atEnd = !tail.toString().replace(/\u200b/g, '');
    let last = c.lastChild; while (last && last.nodeType === 3 && !last.nodeValue.replace(/\u200b/g, '')) last = last.previousSibling;
    if (atEnd && last && last.nodeName === 'BR') { // linie goală la sfârșit → ieșire
      while (c.lastChild !== last) c.removeChild(c.lastChild);
      c.removeChild(last);
      pad(c);
      const br = document.createElement('br'); c.parentNode.insertBefore(br, c.nextSibling);
      if (!br.nextSibling || br.nextSibling.nodeType !== 3) br.parentNode.insertBefore(document.createTextNode(ZW), br.nextSibling);
      caretAt(br.nextSibling, br.nextSibling.nodeValue.length ? 1 : 0);
      return true;
    }
    const br = document.createElement('br');
    r.insertNode(br);
    if (!br.nextSibling || br.nextSibling.nodeType !== 3) br.parentNode.insertBefore(document.createTextNode(ZW), br.nextSibling);
    caretAt(br.nextSibling, br.nextSibling.nodeValue.startsWith(ZW) ? 1 : 0);
    return true;
  }

  return { esc, clean, html, toDom, fromDom, toggleCode, codeKey, inCode: (ed, n) => !!codeOf(ed, n) };
});
