// Linii blocate în sarcinile cu cod: profesorul poate bloca rânduri din codul inițial,
// iar elevul nu le poate modifica, șterge sau împărți. Același fișier rulează în browser și pe server.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.QMLock = factory();
})(this, function () {
  'use strict';
  const rstrip = s => s.replace(/\s+$/, '');
  const textsOf = (starter, idx) => { const L = String(starter).split('\n'); return idx.map(i => L[i]).filter(t => t !== undefined); };

  // care dintre liniile `lines` sunt cele blocate din codul inițial
  function match(lines, starter, idx) {
    const flags = lines.map(() => false);
    const S = String(starter).split('\n');
    if (lines.length === S.length && lines.every((l, i) => l === S[i])) { idx.forEach(i => { if (i >= 0 && i < flags.length) flags[i] = true; }); return flags; }
    const texts = textsOf(starter, idx);
    for (let i = 0, k = 0; i < lines.length && k < texts.length; i++) if (lines[i] === texts[k]) { flags[i] = true; k++; }
    return flags;
  }

  // O modificare a textului: sunt comparate liniile de la început și de la sfârșit care au rămas la fel;
  // liniile blocate din zona modificată trebuie să se regăsească neschimbate, în aceeași ordine.
  // strict (elev): întoarce ok=false dacă o linie blocată a fost atinsă. Altfel (profesor): doar urmărește unde au ajuns lacătele.
  function step(prev, prevFlags, cur, strict) {
    const n = prev.length, m = cur.length;
    let p = 0; while (p < n && p < m && prev[p] === cur[p]) p++;
    let q = 0; while (q < n - p && q < m - p && prev[n - 1 - q] === cur[m - 1 - q]) q++;
    const flags = new Array(m).fill(false);
    for (let i = 0; i < p; i++) flags[i] = !!prevFlags[i];
    for (let k = 0; k < q; k++) flags[m - 1 - k] = !!prevFlags[n - 1 - k];
    const oldEnd = n - q, newEnd = m - q;
    let ok = true, ptr = p;
    for (let i = p; i < oldEnd; i++) {
      if (!prevFlags[i]) continue;
      let j = ptr; while (j < newEnd && cur[j] !== prev[i]) j++;
      if (j < newEnd) { flags[j] = true; ptr = j + 1; } else { ok = false; if (strict) break; }
    }
    if (!strict && oldEnd - p === newEnd - p) for (let i = p; i < oldEnd; i++) flags[i] = !!prevFlags[i]; // linie editată pe loc: lacătul rămâne
    return { ok: strict ? ok : true, flags };
  }

  // verificare pe server: liniile blocate există, neschimbate, în ordine (spațiile de la capăt nu contează)
  function intact(code, starter, idx) {
    const lines = String(code).replace(/\r\n?/g, '\n').split('\n').map(rstrip);
    let k = 0;
    const texts = textsOf(starter, idx).map(rstrip);
    for (let i = 0; i < lines.length && k < texts.length; i++) if (lines[i] === texts[k]) k++;
    return k === texts.length;
  }
  const indices = flags => (flags || []).map((f, i) => (f ? i : -1)).filter(i => i >= 0);

  const api = { match, step, intact, indices };
  if (typeof document === 'undefined') return api;

  // ---------- partea de browser ----------
  const T = key => (window.QMI18n ? window.QMI18n.t(key) : key);
  let getInfo = () => null; // întoarce { starter, idx } pentru un editor sau null
  const isEditor = el => el && el.classList && el.classList.contains('ce-ta');
  const lockable = ta => ta.dataset.lockable === '1';

  const style = document.createElement('style');
  style.textContent = `.ce-locks{flex:none;width:24px;padding:8px 0;background:#1e1e1e;user-select:none;text-align:center}
.ce-lk{display:block;width:24px;height:22px;line-height:22px;padding:0;margin:0;border:0;background:transparent;color:#9d9d9d;font-size:11px}.ce-lk svg{display:block;margin:5px auto 0}.ce-lk.on,span.ce-lk{color:#D97706}
button.ce-lk{cursor:pointer;opacity:.28}button.ce-lk:hover,button.ce-lk:focus-visible{opacity:.95}button.ce-lk.on{opacity:1}
.ce-inner{isolation:isolate}.ce-lockbg{position:absolute;inset:0;z-index:-1;pointer-events:none}
.ce-lockbg i{position:absolute;left:0;right:0;height:22px;background:rgba(255,255,255,.07);transition:background .25s}
.ce-denied .ce-lockbg i{background:rgba(242,140,10,.5)}`;
  document.head.appendChild(style);

  function reset(ta) { // după ce valoarea a fost pusă din cod
    const info = getInfo(ta), lines = ta.value.split('\n');
    ta._lock = info && info.idx && info.idx.length ? match(lines, info.starter, info.idx) : (lockable(ta) ? lines.map(() => false) : null);
    ta._prev = ta.value;
  }

  function render(ta) { // lacătele din stânga și fundalul liniilor blocate
    const ce = ta.closest('.ce'); if (!ce) return;
    if (ta._lock === undefined) reset(ta);
    const flags = ta._lock, main = ce.querySelector('.ce-main'), inner = ce.querySelector('.ce-inner');
    let col = ce.querySelector('.ce-locks'), bg = ce.querySelector('.ce-lockbg');
    if (!flags || (!lockable(ta) && !flags.some(Boolean))) { if (col) { col.remove(); if (bg) bg.remove(); ce._lk = ''; } return; }
    const n = ta.value.split('\n').length;
    while (flags.length < n) flags.push(false);
    flags.length = n;
    const edit = lockable(ta), tip = T('Linie blocată – nu poate fi modificată');
    const LK = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>', ULK = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.8-1.2"/></svg>';
    const colHtml = flags.map((f, i) => (edit
      ? `<button type="button" class="ce-lk${f ? ' on' : ''}" data-line="${i}" tabindex="-1" title="${f ? 'Deblochează linia' : 'Blochează linia (elevul nu o poate modifica)'}">${f ? LK : ULK}</button>`
      : `<span class="ce-lk"${f ? ` title="${tip}" data-tt="Linie blocată – nu poate fi modificată"` : ''}>${f ? LK : ''}</span>`)).join('');
    const bgHtml = flags.map((f, i) => (f ? `<i style="top:${8 + 22 * i}px"></i>` : '')).join('');
    if (ce._lk === colHtml + '|' + bgHtml) return;
    ce._lk = colHtml + '|' + bgHtml;
    if (!col) { col = document.createElement('div'); col.className = 'ce-locks'; main.insertBefore(col, main.firstChild); }
    if (!bg) { bg = document.createElement('div'); bg.className = 'ce-lockbg'; bg.setAttribute('aria-hidden', 'true'); inner.insertBefore(bg, inner.firstChild); }
    col.innerHTML = colHtml; bg.innerHTML = bgHtml;
  }

  function attach(infoFn) {
    getInfo = infoFn;
    document.addEventListener('beforeinput', e => { if (isEditor(e.target)) e.target._sel = [e.target.selectionStart, e.target.selectionEnd]; }, true);
    // înainte de orice alt ascultător: o modificare care atinge o linie blocată se anulează
    document.addEventListener('input', e => {
      const ta = e.target;
      if (!isEditor(ta) || !ta._lock || ta._prev === undefined) return;
      const strict = !lockable(ta);
      const res = step(ta._prev.split('\n'), ta._lock, ta.value.split('\n'), strict);
      if (!res.ok) {
        e.stopImmediatePropagation();
        const s = ta._sel || [ta._prev.length, ta._prev.length];
        ta.value = ta._prev;
        ta.setSelectionRange(Math.min(s[0], ta.value.length), Math.min(s[1], ta.value.length));
        const ce = ta.closest('.ce');
        if (ce) { ce.classList.add('ce-denied'); clearTimeout(ce._dt); ce._dt = setTimeout(() => ce.classList.remove('ce-denied'), 450); }
        return;
      }
      ta._lock = res.flags; ta._prev = ta.value;
    }, true);
    document.addEventListener('click', e => { // profesorul apasă pe lacăt
      const b = e.target.closest && e.target.closest('button.ce-lk');
      const ta = b && b.closest('.ce').querySelector('.ce-ta');
      if (!ta) return;
      ta._lock[Number(b.dataset.line)] = !ta._lock[Number(b.dataset.line)];
      render(ta);
    }, true); // în faza de capturare: ferestrele profesorului opresc propagarea click-urilor
  }
  return Object.assign(api, { attach, reset, render });
});
