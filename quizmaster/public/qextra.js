// Tipuri de întrebări în stil Certiport (IT Specialist):
//   code_dropdown – cod cu liste derulante (prima variantă din [[...]] este cea corectă)
//   ordering      – ordonarea liniilor de cod (opțional cu linii-capcană)
//   yes_no        – Da / Nu pentru mai multe afirmații
//   hot_area      – zone pe o imagine (click pe zona corectă)
//   drag_drop     – trage bucăți (cuvinte / fragmente de cod) în spațiile libere: [[răspuns]]; plus bucăți-capcană
// Același fișier rulează pe server (validare, notare, ce primește elevul) și în browser (afișare, răspuns, rezultate),
// ca regulile să fie identice peste tot. Nu atinge tipurile vechi de întrebări.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.QMX = factory();
})(this, function () {
  'use strict';
  const TYPES = ['code_dropdown', 'ordering', 'yes_no', 'hot_area', 'drag_drop'];
  const LABELS = { code_dropdown: 'Cod cu liste', ordering: 'Ordonare', yes_no: 'Da / Nu (afirmații)', hot_area: 'Zone pe imagine', drag_drop: 'Trage în spații' };
  const LANGS = ['python', 'sql', 'text'];
  const has = t => TYPES.includes(t);
  const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const fmt = (k, a) => String(k).replace(/\{(\d)(?::\w+)?\}/g, (_, i) => a[i]);
  // textele interfeței; pagina elevului le înlocuiește cu traducerea RO / RU (QMI18n)
  const ui = { html: (k, ...a) => esc(fmt(k, a)), text: (k, ...a) => fmt(k, a) };
  const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const idOk = v => (typeof v === 'string' ? v.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64) : '');
  const shuffle = (arr, rng = Math.random) => {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  };

  // ---------- cod cu liste: [[corect|greșit|greșit]]; \| = bară verticală în variantă ----------
  // Un [[...]] fără | (ex. listă Python [[1, 2]]) rămâne text obișnuit.
  const BLANK = /\[\[([^\n]*?)\]\](?!\])/g;
  function parseTemplate(src) {
    const parts = [];
    let last = 0, m;
    const s = String(src || '');
    BLANK.lastIndex = 0;
    while ((m = BLANK.exec(s))) {
      const opts = m[1].split(/(?<!\\)\|/).map(o => o.replace(/\\\|/g, '|').trim());
      if (opts.length < 2 || opts.some(o => !o)) continue;
      if (m.index > last) parts.push(s.slice(last, m.index));
      parts.push({ options: opts });
      last = m.index + m[0].length;
    }
    if (last < s.length) parts.push(s.slice(last));
    return parts;
  }
  const blanksOf = c => parseTemplate(c.template).filter(p => typeof p !== 'string');
  // ce a ales elevul într-o listă: valoarea e chiar textul variantei (variantele sunt amestecate la fiecare elev, deci
  // din pagină nu se poate afla care e cea corectă). Răspunsurile salvate mai demult („o0”, „o1”… = poziția variantei
  // în lista profesorului) se citesc în continuare corect.
  function pickOf(p, v) {
    if (typeof v !== 'string') return null;
    if (p.options.includes(v)) return v;
    const m = /^o(\d+)$/.exec(v);
    return m && p.options[+m[1]] !== undefined ? p.options[+m[1]] : null;
  }

  // ---------- trage în spații: [[răspuns]] (fără „]” și fără rând nou); \[[...]] = text obișnuit (ex. listă Python) ----------
  const SLOT = /(\\?)\[\[([^\n\]]+?)\]\](?!\])/g;
  function parseSlots(src) {
    const parts = [], s = String(src || '');
    const text = t => { if (t) parts.push(t.replace(/\\\[\[/g, '[[')); };
    let last = 0, m;
    SLOT.lastIndex = 0;
    while ((m = SLOT.exec(s))) {
      const answer = m[2].trim();
      if (m[1] || !answer) continue;
      text(s.slice(last, m.index));
      parts.push({ answer });
      last = m.index + m[0].length;
    }
    text(s.slice(last));
    return parts;
  }
  const slotsOf = c => parseSlots(c.template).filter(p => typeof p !== 'string');

  // ---------- validare (server, la salvarea întrebării) ----------
  // opts: { imageOk(url) → bool }
  function clean(type, c, opts = {}) {
    const lang = LANGS.includes(c.language) ? c.language : 'python';
    if (type === 'code_dropdown') {
      const template = typeof c.template === 'string' ? c.template.replace(/\r\n?/g, '\n').replace(/\s+$/, '').slice(0, 10000) : '';
      const blanks = parseTemplate(template).filter(p => typeof p !== 'string');
      if (!blanks.length) return { error: 'Pune cel puțin o listă în cod: [[corect|greșit|greșit]].' };
      if (blanks.length > 20) return { error: 'Maximum 20 de liste într-o întrebare.' };
      for (const b of blanks) {
        if (b.options.length > 10) return { error: 'Maximum 10 variante într-o listă.' };
        if (b.options.some(o => o.length > 200)) return { error: 'O variantă din listă este prea lungă (max. 200 de caractere).' };
        if (new Set(b.options).size !== b.options.length) return { error: 'O listă are variante identice.' };
      }
      return { language: lang, template };
    }
    if (type === 'drag_drop') {
      const template = typeof c.template === 'string' ? c.template.replace(/\r\n?/g, '\n').replace(/\s+$/, '').slice(0, 10000) : '';
      const slots = slotsOf({ template });
      if (!slots.length) return { error: 'Pune cel puțin un spațiu în text: [[răspunsul corect]].' };
      if (slots.length > 20) return { error: 'Maximum 20 de spații într-o întrebare.' };
      if (slots.some(p => p.answer.length > 100)) return { error: 'Un răspuns dintr-un spațiu este prea lung (max. 100 de caractere).' };
      const answers = new Set(slots.map(p => p.answer));
      const distractors = [...new Set((Array.isArray(c.distractors) ? c.distractors : []).map(d => str(d, 100).replace(/\s+/g, ' ')).filter(Boolean))];
      if (distractors.length > 10) return { error: 'Maximum 10 bucăți-capcană.' };
      if (distractors.some(d => answers.has(d))) return { error: 'O bucată-capcană este identică cu un răspuns corect.' };
      return { language: lang, template, distractors };
    }
    if (type === 'ordering') {
      const ids = new Set();
      const lines = (list, max) => {
        const out = [];
        for (const [i, it] of (Array.isArray(list) ? list : []).slice(0, max).entries()) {
          const text = typeof it?.text === 'string' ? it.text.replace(/[\r\n]+/g, ' ').replace(/\s+$/, '').slice(0, 300) : '';
          if (!text.trim()) continue;
          let id = idOk(it.id) || 'l' + i;
          while (ids.has(id)) id += 'x';
          ids.add(id);
          out.push({ id, text });
        }
        return out;
      };
      const items = lines(c.items, 30), distractors = lines(c.distractors, 10);
      if (items.length < 2) return { error: 'Sunt necesare cel puțin 2 linii de ordonat.' };
      const texts = new Set(items.map(i => i.text.trim()));
      if (distractors.some(d => texts.has(d.text.trim()))) return { error: 'O linie-capcană este identică cu o linie corectă.' };
      return { language: lang, items, distractors };
    }
    if (type === 'yes_no') {
      const ids = new Set(), statements = [];
      for (const s of Array.isArray(c.statements) ? c.statements : []) {
        const text = str(s?.text, 500), id = idOk(s?.id);
        if (!text || !id || ids.has(id) || typeof s.answer !== 'boolean') return { error: 'Fiecare afirmație are nevoie de text și de răspunsul Da sau Nu.' };
        ids.add(id); statements.push({ id, text, answer: s.answer });
      }
      if (statements.length < 2 || statements.length > 10) return { error: 'Sunt necesare între 2 și 10 afirmații.' };
      return { statements };
    }
    if (type === 'hot_area') {
      if (typeof c.hot_image !== 'string' || !(opts.imageOk ? opts.imageOk(c.hot_image) : true)) return { error: 'Încarcă imaginea pe care elevul alege zona.' };
      const ids = new Set(), areas = [];
      const num = v => Math.round(Math.min(100, Math.max(0, Number(v) || 0)) * 100) / 100;
      for (const a of Array.isArray(c.areas) ? c.areas : []) {
        const id = idOk(a?.id);
        if (!id || ids.has(id)) return { error: 'Zone invalide.' };
        const x = num(a.x), y = num(a.y), w = Math.min(num(a.w), 100 - x), h = Math.min(num(a.h), 100 - y);
        if (w < 1 || h < 1) return { error: 'O zonă este prea mică.' };
        ids.add(id); areas.push({ id, x, y, w, h, correct: !!a.correct });
      }
      if (areas.length < 2 || areas.length > 20) return { error: 'Desenează între 2 și 20 de zone pe imagine.' };
      if (!areas.some(a => a.correct)) return { error: 'Marchează cel puțin o zonă corectă.' };
      return { hot_image: c.hot_image, areas };
    }
    return { error: 'Tip de întrebare invalid.' };
  }

  // ---------- ce primește elevul (fără răspunsurile corecte) ----------
  function forStudent(type, c, rng) {
    if (type === 'code_dropdown') {
      let k = 0;
      return { language: c.language || 'python', segments: parseTemplate(c.template).map(p => typeof p === 'string' ? p
        : { id: 'b' + k++, options: shuffle(p.options.map(text => ({ id: text, text })), rng) }) }; // id = textul: nu dezvăluie varianta corectă
    }
    if (type === 'ordering') return { language: c.language || 'python', slots: (c.items || []).length, pool: shuffle([...(c.items || []), ...(c.distractors || [])], rng) };
    if (type === 'drag_drop') { // bucățile se amestecă: din ordinea lor nu se poate afla unde merge fiecare
      let k = 0;
      return { language: c.language || 'python', segments: parseSlots(c.template).map(p => typeof p === 'string' ? p : { id: 's' + k++ }),
        bank: shuffle([...slotsOf(c).map(p => p.answer), ...(c.distractors || [])], rng) };
    }
    if (type === 'yes_no') return { statements: (c.statements || []).map(({ id, text }) => ({ id, text })) };
    if (type === 'hot_area') return { hot_image: c.hot_image, multi: (c.areas || []).filter(a => a.correct).length > 1, areas: (c.areas || []).map(({ id, x, y, w, h }) => ({ id, x, y, w, h })) };
    return {};
  }

  // ---------- notare (server + simularea profesorului) ----------
  function correctAnswer(type, c) {
    if (type === 'code_dropdown') return Object.fromEntries(blanksOf(c).map((p, i) => ['b' + i, p.options[0]]));
    if (type === 'ordering') return (c.items || []).map(i => i.id);
    if (type === 'yes_no') return Object.fromEntries((c.statements || []).map(s => [s.id, s.answer]));
    if (type === 'hot_area') return (c.areas || []).filter(a => a.correct).map(a => a.id);
    if (type === 'drag_drop') return Object.fromEntries(slotsOf(c).map((p, i) => ['s' + i, p.answer])); // răspunsul = textul bucății din fiecare spațiu
    return null;
  }
  const ordTexts = (c, ids) => { const all = new Map([...(c.items || []), ...(c.distractors || [])].map(i => [i.id, i.text.trim()])); return ids.map(id => all.get(id)); };
  function grade(type, c, a) {
    const correct_answer = correctAnswer(type, c);
    const res = (hits, total, exact = hits === total) => ({ correct: total > 0 && exact, partial: total > 0 ? Math.max(0, Math.min(1, hits / total)) : 0, correct_answer });
    if (type === 'code_dropdown') {
      const n = blanksOf(c).length;
      return res(isObj(a) ? blanksOf(c).filter((p, i) => pickOf(p, a['b' + i]) === p.options[0]).length : 0, n);
    }
    if (type === 'yes_no') {
      const st = c.statements || [];
      return res(isObj(a) ? st.filter(s => a[s.id] === s.answer).length : 0, st.length);
    }
    if (type === 'drag_drop') { // punctaj pe fiecare spațiu; două bucăți cu același text sunt interschimbabile
      const want = Object.entries(correct_answer);
      return res(isObj(a) ? want.filter(([k, t]) => a[k] === t).length : 0, want.length);
    }
    if (type === 'ordering') {
      // se compară textele (două linii identice pot sta în orice ordine între ele)
      const ids = Array.isArray(a) ? [...new Set(a.filter(x => typeof x === 'string'))] : [];
      const want = (c.items || []).map(i => i.text.trim()), got = ordTexts(c, ids);
      const hits = got.filter((t, i) => t !== undefined && t === want[i]).length;
      return { ...res(hits, Math.max(want.length, got.length)), correct: got.length === want.length && hits === want.length };
    }
    if (type === 'hot_area') {
      const ok = new Set(correct_answer), ids = Array.isArray(a) ? [...new Set(a)] : [];
      const hits = ids.filter(id => ok.has(id)).length, wrong = ids.length - hits;
      return { ...res(hits - wrong, ok.size), correct: hits === ok.size && !wrong };
    }
    return { correct: false, partial: 0, correct_answer };
  }
  // marcajele pentru feedback instant: id → 'ok' | 'bad'
  function marks(type, c, a) {
    const m = {};
    if (type === 'code_dropdown' && isObj(a)) blanksOf(c).forEach((p, i) => { const k = 'b' + i; if (a[k]) m[k] = pickOf(p, a[k]) === p.options[0] ? 'ok' : 'bad'; });
    else if (type === 'yes_no' && isObj(a)) (c.statements || []).forEach(s => { if (typeof a[s.id] === 'boolean') m[s.id] = a[s.id] === s.answer ? 'ok' : 'bad'; });
    else if (type === 'ordering' && Array.isArray(a)) { const want = (c.items || []).map(i => i.text.trim()); ordTexts(c, a).forEach((t, i) => { m[a[i]] = t !== undefined && t === want[i] ? 'ok' : 'bad'; }); }
    else if (type === 'hot_area' && Array.isArray(a)) { const ok = new Set(correctAnswer(type, c)); a.forEach(id => { m[id] = ok.has(id) ? 'ok' : 'bad'; }); }
    else if (type === 'drag_drop' && isObj(a)) Object.entries(correctAnswer(type, c)).forEach(([k, t]) => { if (typeof a[k] === 'string') m[k] = a[k] === t ? 'ok' : 'bad'; });
    return m;
  }
  // răspuns complet (pentru „Verifică” și bifa de răspuns dat); c = conținutul primit de elev
  function complete(type, c, a) {
    if (type === 'code_dropdown' || type === 'drag_drop') return isObj(a) && (c.segments || []).filter(s => typeof s !== 'string').every(b => a[b.id]);
    if (type === 'yes_no') return isObj(a) && (c.statements || []).every(s => typeof a[s.id] === 'boolean');
    return Array.isArray(a) && a.length > 0;
  }

  // ---------- browser: afișare, răspuns, blocare după verificare, rezultate ----------
  const mono = l => (l === 'text' ? '' : ' qx-mono');
  function inputHTML(type, c, qid) {
    const T = ui.html, q = esc(qid);
    let body = '';
    if (type === 'code_dropdown') {
      body = `<div class="qx-hint">${T('Alege varianta corectă din fiecare listă.')}</div><pre class="qx-code">${(c.segments || []).map(s => typeof s === 'string' ? esc(s)
        : `<select class="qx-sel" data-b="${esc(s.id)}"><option value="" data-t="— alege —">${esc(ui.text('— alege —'))}</option>${s.options.map(o => `<option value="${esc(o.id)}">${esc(o.text)}</option>`).join('')}</select>`).join('')}</pre>`;
    } else if (type === 'ordering') {
      const line = (it, i) => `<div class="qx-line${mono(c.language)}" data-id="${esc(it.id)}" data-i="${i}" draggable="true" tabindex="0"><span class="qx-t">${esc(it.text)}</span><span class="qx-tools"><button type="button" data-act="up" aria-label="↑">↑</button><button type="button" data-act="down" aria-label="↓">↓</button><button type="button" data-act="out" aria-label="✕">✕</button></span></div>`;
      body = `<div class="qx-hint">${c.slots < (c.pool || []).length ? T('Așază {0} linii în ordinea corectă. Nu toate liniile se folosesc.', c.slots) : T('Așază liniile în ordinea corectă.')} ${T('Apasă pe o linie ca s-o adaugi; ordonează cu ↑ ↓ sau trăgând-o.')}</div>
        <div class="qx-ord"><div class="qx-col qx-col-pool"><div class="qx-h">${T('Linii disponibile')}</div><div class="qx-pool">${(c.pool || []).map(line).join('')}</div></div>
        <div class="qx-col"><div class="qx-h">${T('Răspunsul tău')}</div><div class="qx-ans" data-empty="${esc(ui.text('Trage sau apasă liniile aici'))}"></div></div></div>`;
    } else if (type === 'drag_drop') {
      const code = c.language !== 'text', slots = (c.segments || []).filter(s => typeof s !== 'string').length;
      const tag = code ? 'pre' : 'div';
      body = `<div class="qx-hint">${T('Trage fiecare bucată în spațiul potrivit, sau apasă pe bucată și apoi pe spațiu. Apasă pe o bucată pusă ca s-o scoți.')}${(c.bank || []).length > slots ? ' ' + T('Nu toate bucățile se folosesc.') : ''}</div>
        <${tag} class="${code ? 'qx-code' : 'qx-dd-text'}">${(c.segments || []).map(s => typeof s === 'string' ? esc(s)
          : `<span class="qx-slot" data-s="${esc(s.id)}" tabindex="0" role="button" aria-label="${esc(ui.text('spațiu liber'))}"></span>`).join('')}</${tag}>
        <div class="qx-bank" data-empty="${esc(ui.text('Toate bucățile sunt puse.'))}">${(c.bank || []).map((t, i) =>
          `<span class="qx-tile${code ? ' qx-mono' : ''}" data-i="${i}" draggable="true" tabindex="0" role="button">${esc(t)}</span>`).join('')}</div>`;
    } else if (type === 'yes_no') {
      body = `<table class="qx-yn"><thead><tr><th></th><th>${T('Da')}</th><th>${T('Nu')}</th></tr></thead><tbody>${(c.statements || []).map(s => `<tr data-s="${esc(s.id)}"><td>${esc(s.text)}</td>${[true, false].map(v =>
        `<td class="qx-yn-c"><label><input type="radio" name="qx-${q}-${esc(s.id)}" data-s="${esc(s.id)}" value="${v ? 1 : 0}"><span></span></label></td>`).join('')}</tr>`).join('')}</tbody></table>`;
    } else if (type === 'hot_area') {
      body = `<div class="qx-hint">${c.multi ? T('Apasă pe toate zonele corecte din imagine.') : T('Apasă pe zona corectă din imagine.')}</div><div class="qx-hot" data-multi="${c.multi ? 1 : 0}"><img src="${esc(c.hot_image)}" alt="" draggable="false">${(c.areas || []).map((a, i) =>
        `<button type="button" class="qx-area" data-id="${esc(a.id)}" style="left:${a.x}%;top:${a.y}%;width:${a.w}%;height:${a.h}%" aria-label="${i + 1}" aria-pressed="false"></button>`).join('')}</div>`;
    }
    return `<div class="qx" data-qx="${q}" data-type="${type}">${body}</div>`;
  }

  function readAnswer(w) {
    const type = w.dataset.type;
    if (type === 'code_dropdown' || type === 'yes_no' || type === 'drag_drop') {
      const o = {};
      if (type === 'code_dropdown') w.querySelectorAll('.qx-sel').forEach(s => { if (s.value) o[s.dataset.b] = s.value; });
      else if (type === 'drag_drop') w.querySelectorAll('.qx-slot').forEach(s => { const t = s.querySelector('.qx-tile'); if (t) o[s.dataset.s] = t.textContent; });
      else w.querySelectorAll('input[type=radio]:checked').forEach(r => { o[r.dataset.s] = r.value === '1'; });
      return Object.keys(o).length ? o : undefined;
    }
    const ids = type === 'ordering' ? [...w.querySelectorAll('.qx-ans .qx-line')].map(l => l.dataset.id) : [...w.querySelectorAll('.qx-area.on')].map(b => b.dataset.id);
    return ids.length ? ids : undefined;
  }
  function setAnswer(w, a) {
    const type = w.dataset.type;
    if (type === 'code_dropdown') w.querySelectorAll('.qx-sel').forEach(s => { s.value = (isObj(a) && a[s.dataset.b]) || ''; s.classList.toggle('chosen', !!s.value); });
    else if (type === 'yes_no') w.querySelectorAll('input[type=radio]').forEach(r => { r.checked = isObj(a) && a[r.dataset.s] === (r.value === '1'); });
    else if (type === 'ordering') {
      const pool = w.querySelector('.qx-pool'), ans = w.querySelector('.qx-ans');
      [...ans.children].forEach(l => backToPool(w, l));
      (Array.isArray(a) ? a : []).forEach(id => { const l = [...pool.children].find(x => x.dataset.id === id); if (l) ans.appendChild(l); });
    } else if (type === 'hot_area') w.querySelectorAll('.qx-area').forEach(b => { const on = Array.isArray(a) && a.includes(b.dataset.id); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    else if (type === 'drag_drop') {
      w.querySelectorAll('.qx-slot .qx-tile').forEach(t => ddBack(w, t));
      if (isObj(a)) w.querySelectorAll('.qx-slot').forEach(s => {
        const t = typeof a[s.dataset.s] === 'string' && [...w.querySelector('.qx-bank').children].find(x => x.textContent === a[s.dataset.s]);
        if (t) ddPlace(w, t, s);
      });
    }
  }
  // trage în spații: o bucată intră într-un spațiu (cea care era acolo revine în bancă) sau revine pe locul ei din bancă
  function ddPlace(w, tile, slot) {
    const old = slot.querySelector('.qx-tile');
    if (old === tile) return;
    if (old) ddBack(w, old);
    const from = tile.parentNode;
    if (from?.classList.contains('qx-slot')) from.classList.remove('full');
    slot.appendChild(tile); slot.classList.add('full');
  }
  function ddBack(w, tile) {
    const bank = w.querySelector('.qx-bank'), i = Number(tile.dataset.i);
    tile.parentNode?.classList.remove('full');
    bank.insertBefore(tile, [...bank.children].find(t => Number(t.dataset.i) > i) || null);
  }
  const ddClear = w => w.querySelectorAll('.qx-tile.pick, .qx-slot.pick').forEach(el => el.classList.remove('pick'));

  // un singur set de ascultători pentru tot containerul; cb(qid, răspuns, widget)
  function bind(root, cb) {
    if (!root || root._qx) return;
    root._qx = true;
    const live = e => { const w = e.target.closest && e.target.closest('.qx'); return w && !w.classList.contains('qx-locked') && root.contains(w) ? w : null; };
    const done = w => cb(w.dataset.qx, readAnswer(w), w);
    root.addEventListener('change', e => {
      const w = live(e); if (!w) return;
      if (e.target.classList.contains('qx-sel')) e.target.classList.toggle('chosen', !!e.target.value);
      done(w);
    });
    root.addEventListener('click', e => {
      const w = live(e); if (!w) return;
      const area = e.target.closest('.qx-area');
      if (area) {
        const on = !area.classList.contains('on');
        if (on && w.querySelector('.qx-hot').dataset.multi !== '1') w.querySelectorAll('.qx-area.on').forEach(b => { b.classList.remove('on'); b.setAttribute('aria-pressed', false); });
        area.classList.toggle('on', on); area.setAttribute('aria-pressed', on);
        return done(w);
      }
      const tile = e.target.closest('.qx-tile'), slot = e.target.closest('.qx-slot');
      if (tile || slot) { // trage în spații, cu atingeri (telefon) sau clic
        const picked = w.querySelector('.qx-tile.pick'), target = w.querySelector('.qx-slot.pick');
        if (tile && tile.closest('.qx-bank')) { // bucată din bancă
          if (target) { ddPlace(w, tile, target); ddClear(w); return done(w); }
          const on = !tile.classList.contains('pick'); ddClear(w); tile.classList.toggle('pick', on);
          return;
        }
        const s = slot || tile.closest('.qx-slot');
        if (picked) { ddPlace(w, picked, s); ddClear(w); return done(w); } // bucata aleasă intră în spațiul apăsat
        if (s.classList.contains('full')) { ddBack(w, s.querySelector('.qx-tile')); ddClear(w); return done(w); } // apăsat pe o bucată pusă: revine în bancă
        const on = !s.classList.contains('pick'); ddClear(w); s.classList.toggle('pick', on); // spațiu gol: următoarea bucată apăsată vine aici
        return;
      }
      const line = e.target.closest('.qx-line'); if (!line) return;
      const pool = w.querySelector('.qx-pool'), ans = w.querySelector('.qx-ans'), act = e.target.closest('button')?.dataset.act;
      if (line.parentNode === pool) ans.appendChild(line);
      else if (act === 'up' && line.previousElementSibling) ans.insertBefore(line, line.previousElementSibling);
      else if (act === 'down' && line.nextElementSibling) ans.insertBefore(line.nextElementSibling, line);
      else if (act === 'out') backToPool(w, line);
      else return;
      done(w);
    });
    root.addEventListener('keydown', e => { // Enter / Space pe o linie = click
      if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('.qx-line, .qx-tile, .qx-slot')) { e.preventDefault(); e.target.click(); }
    });
    // tragere cu mouse-ul (ordonare)
    let drag = null;
    root.addEventListener('dragstart', e => { const w = live(e), l = e.target.closest?.('.qx-line'); if (!w || !l) return; drag = l; l.classList.add('drag'); e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', ''); } catch { /* Firefox */ } });
    root.addEventListener('dragend', () => { if (drag) drag.classList.remove('drag'); drag = null; });
    root.addEventListener('dragover', e => { if (drag && e.target.closest?.('.qx') === drag.closest('.qx') && e.target.closest('.qx-ans, .qx-pool')) e.preventDefault(); });
    // tragere cu mouse-ul (trage în spații)
    let dragT = null;
    const ddZone = e => dragT && e.target.closest?.('.qx') === dragT.closest('.qx') ? e.target.closest('.qx-slot, .qx-bank') : null;
    root.addEventListener('dragstart', e => { const w = live(e), t = e.target.closest?.('.qx-tile'); if (!w || !t) return; dragT = t; ddClear(w); t.classList.add('drag'); e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', ''); } catch { /* Firefox */ } });
    root.addEventListener('dragend', () => { if (dragT) { dragT.classList.remove('drag'); dragT.closest('.qx')?.querySelectorAll('.over').forEach(x => x.classList.remove('over')); } dragT = null; });
    root.addEventListener('dragover', e => { const z = ddZone(e); if (!z) return; e.preventDefault(); if (!z.classList.contains('over')) { z.closest('.qx').querySelectorAll('.over').forEach(x => x.classList.remove('over')); z.classList.add('over'); } });
    root.addEventListener('drop', e => {
      const z = ddZone(e); if (!z) return;
      e.preventDefault();
      const w = z.closest('.qx'); z.classList.remove('over');
      if (z.classList.contains('qx-slot')) ddPlace(w, dragT, z); else if (dragT.closest('.qx-slot')) ddBack(w, dragT);
      done(w);
    });
    root.addEventListener('drop', e => {
      if (!drag) return;
      const w = drag.closest('.qx'), zone = e.target.closest?.('.qx-ans, .qx-pool');
      if (!zone || zone.closest('.qx') !== w) return;
      e.preventDefault();
      if (zone.classList.contains('qx-pool')) backToPool(w, drag);
      else {
        const t = e.target.closest('.qx-line');
        if (t && t !== drag && t.parentNode === zone) zone.insertBefore(drag, e.clientY > t.getBoundingClientRect().top + t.offsetHeight / 2 ? t.nextSibling : t);
        else if (!t) zone.appendChild(drag);
      }
      done(w);
    });
  }
  function backToPool(w, line) { // revine pe locul inițial din listă
    const pool = w.querySelector('.qx-pool'), i = Number(line.dataset.i);
    pool.insertBefore(line, [...pool.children].find(l => Number(l.dataset.i) > i) || null);
  }

  // după verificare (feedback instant): blochează și colorează; ca = răspunsul corect (doar la rezultate complete)
  function lock(w, m = {}, ca) {
    const type = w.dataset.type;
    w.classList.add('qx-locked');
    w.querySelectorAll('select, input, button').forEach(el => { el.disabled = true; });
    w.querySelectorAll('[draggable]').forEach(el => el.setAttribute('draggable', 'false'));
    const paint = (el, k) => { if (m[k]) el.classList.add(m[k] === 'ok' ? 'qx-ok' : 'qx-bad'); };
    if (type === 'code_dropdown') w.querySelectorAll('.qx-sel').forEach(s => {
      paint(s, s.dataset.b);
      if (ca && m[s.dataset.b] !== 'ok' && typeof ca[s.dataset.b] === 'string') s.insertAdjacentHTML('afterend', `<span class="qx-fix">→ ${esc(ca[s.dataset.b])}</span>`); // ca = textul variantei corecte
    });
    else if (type === 'yes_no') w.querySelectorAll('tr[data-s]').forEach(tr => {
      paint(tr, tr.dataset.s);
      if (ca && m[tr.dataset.s] !== 'ok' && typeof ca[tr.dataset.s] === 'boolean') tr.querySelector(`input[value="${ca[tr.dataset.s] ? 1 : 0}"]`)?.closest('td').classList.add('qx-miss');
    });
    else if (type === 'ordering') {
      w.querySelectorAll('.qx-ans .qx-line').forEach(l => paint(l, l.dataset.id));
      if (ca && Object.values(m).some(v => v !== 'ok') || ca && w.querySelectorAll('.qx-ans .qx-line').length !== ca.length) {
        const txt = id => w.querySelector(`.qx-line[data-id="${id}"] .qx-t`)?.textContent || '';
        w.insertAdjacentHTML('beforeend', `<div class="qx-right"><div class="qx-h">${ui.html('Ordinea corectă')}</div>${ca.map(id => `<div class="qx-line${w.querySelector('.qx-mono') ? ' qx-mono' : ''}">${esc(txt(id))}</div>`).join('')}</div>`);
      }
    } else if (type === 'hot_area') w.querySelectorAll('.qx-area').forEach(b => {
      paint(b, b.dataset.id);
      if (ca && !m[b.dataset.id] && ca.includes(b.dataset.id)) b.classList.add('qx-miss');
    });
    else if (type === 'drag_drop') w.querySelectorAll('.qx-slot').forEach(s => {
      s.removeAttribute('tabindex'); paint(s, s.dataset.s);
      if (ca && m[s.dataset.s] !== 'ok' && typeof ca[s.dataset.s] === 'string') s.insertAdjacentHTML('afterend', `<span class="qx-fix">→ ${esc(ca[s.dataset.s])}</span>`);
    });
  }

  // rezultatele (elev după test, profesor, simulare): c = conținutul complet al întrebării
  function resultHTML(type, c, a) {
    const T = ui.html, none = `<em class="qx-none">${T('(fără răspuns)')}</em>`;
    const g = grade(type, c, a), m = marks(type, c, a);
    if (type === 'code_dropdown') {
      let k = 0;
      return `<pre class="qx-code">${parseTemplate(c.template).map(p => {
        if (typeof p === 'string') return esc(p);
        const id = 'b' + k++, pick = isObj(a) ? pickOf(p, a[id]) : null;
        const mine = pick !== null ? `<span class="qx-pick ${m[id] === 'ok' ? 'qx-ok' : 'qx-bad'}">${esc(pick)}</span>` : `<span class="qx-pick qx-bad">—</span>`;
        return mine + (m[id] === 'ok' ? '' : `<span class="qx-fix">→ ${esc(p.options[0])}</span>`);
      }).join('')}</pre>`;
    }
    if (type === 'ordering') {
      const all = new Map([...(c.items || []), ...(c.distractors || [])].map(i => [i.id, i.text]));
      const ids = Array.isArray(a) ? a.filter(id => all.has(id)) : [];
      const line = (text, cls) => `<div class="qx-line${mono(c.language)} ${cls}">${esc(text)}</div>`;
      return `<div class="qx-ord qx-res"><div class="qx-col"><div class="qx-h">${T('Răspunsul tău')}</div>${ids.length ? ids.map(id => line(all.get(id), m[id] === 'ok' ? 'qx-ok' : 'qx-bad')).join('') : none}</div>
        ${g.correct ? '' : `<div class="qx-col"><div class="qx-h">${T('Ordinea corectă')}</div>${(c.items || []).map(i => line(i.text, '')).join('')}</div>`}</div>`;
    }
    if (type === 'drag_drop') {
      let k = 0;
      const inner = parseSlots(c.template).map(p => {
        if (typeof p === 'string') return esc(p);
        const id = 's' + k++, pick = isObj(a) && typeof a[id] === 'string' ? a[id] : null;
        return (pick ? `<span class="qx-pick ${m[id] === 'ok' ? 'qx-ok' : 'qx-bad'}">${esc(pick)}</span>` : `<span class="qx-pick qx-bad">—</span>`)
          + (m[id] === 'ok' ? '' : `<span class="qx-fix">→ ${esc(p.answer)}</span>`);
      }).join('');
      return c.language === 'text' ? `<div class="qx-dd-text qx-res">${inner}</div>` : `<pre class="qx-code">${inner}</pre>`;
    }
    if (type === 'yes_no') {
      const yn = v => (v === true ? T('Da') : v === false ? T('Nu') : '—');
      return `<table class="qx-yn qx-res"><thead><tr><th></th><th>${T('Răspunsul tău')}</th><th>${T('Răspuns corect')}</th></tr></thead><tbody>${(c.statements || []).map(s =>
        `<tr class="${m[s.id] === 'ok' ? 'qx-ok' : 'qx-bad'}"><td>${esc(s.text)}</td><td>${yn(isObj(a) ? a[s.id] : undefined)}</td><td>${yn(s.answer)}</td></tr>`).join('')}</tbody></table>`;
    }
    if (type === 'hot_area') {
      const picked = Array.isArray(a) ? a : [];
      return `<div class="qx-hot qx-res"><img src="${esc(c.hot_image)}" alt="" draggable="false">${(c.areas || []).map((z, i) =>
        `<span class="qx-area ${m[z.id] ? (m[z.id] === 'ok' ? 'qx-ok' : 'qx-bad') : z.correct ? 'qx-miss' : ''}" style="left:${z.x}%;top:${z.y}%;width:${z.w}%;height:${z.h}%" title="${i + 1}"></span>`).join('')}</div>
        <div class="qx-legend"><span class="qx-ok">${T('ales corect')}</span> <span class="qx-bad">${T('ales greșit')}</span> <span class="qx-miss">${T('zonă corectă neleasă')}</span>${picked.length ? '' : ' · ' + none}</div>`;
    }
    return '';
  }

  // stilurile (o singură dată pe pagină); culorile vin din variabilele paginii, cu valori de rezervă
  if (typeof document !== 'undefined' && !document.getElementById('qx-css')) {
    const st = document.createElement('style');
    st.id = 'qx-css';
    st.textContent = `
.qx{--qx-ok:var(--success,#16A34A);--qx-bad:var(--danger,#DC2626);--qx-line:var(--border,#E2E8F0)}
.qx-hint{font-size:12px;color:var(--muted,#64748B);margin-bottom:10px;font-style:italic}
.qx-code{margin:0;padding:14px 16px;background:#1e1e1e;color:#d4d4d4;border-radius:10px;font:14px/2.1 'Cascadia Code',Consolas,'SF Mono',Menlo,monospace;white-space:pre-wrap;overflow-x:auto;tab-size:4}
.qx-sel{font:inherit;font-size:13px;padding:2px 6px;border-radius:6px;border:2px dashed #569cd6;background:#252526;color:#9cdcfe;max-width:100%;cursor:pointer}
.qx-sel.chosen{border-style:solid;color:#fff}
.qx-sel.qx-ok,.qx-pick.qx-ok{border:2px solid var(--qx-ok,#16A34A);color:#4ade80}
.qx-sel.qx-bad,.qx-pick.qx-bad{border:2px solid var(--qx-bad,#DC2626);color:#f87171}
.qx-pick{display:inline-block;padding:0 6px;border-radius:6px;line-height:1.6}
.qx-fix{display:inline-block;margin-left:6px;padding:0 6px;border-radius:6px;background:#14532d;color:#bbf7d0;line-height:1.6}
.qx-ord{display:grid;grid-template-columns:1fr 1fr;gap:14px}
@media(max-width:640px){.qx-ord{grid-template-columns:1fr}}
.qx-h{font-size:12px;font-weight:700;color:var(--muted,#64748B);text-transform:uppercase;letter-spacing:.03em;margin-bottom:6px}
.qx-pool,.qx-ans{min-height:56px;padding:8px;border:2px dashed var(--qx-line);border-radius:10px;display:flex;flex-direction:column;gap:6px}
.qx-ans{border-color:var(--primary,#4F46E5);background:var(--primary-light,rgba(79,70,229,.06))}
.qx-ans:empty::before{content:attr(data-empty);color:var(--muted,#64748B);font-size:13px;margin:auto}
.qx-line{display:flex;align-items:center;gap:8px;padding:8px 10px;border:1px solid var(--qx-line);border-radius:8px;background:var(--card,#fff);color:var(--text,inherit);cursor:pointer;user-select:none}
.qx-line.qx-mono .qx-t,.qx-res .qx-line.qx-mono,.qx-right .qx-line.qx-mono{font-family:'Cascadia Code',Consolas,'SF Mono',Menlo,monospace;font-size:13px;white-space:pre}
.qx-t{flex:1;min-width:0;overflow-x:auto}
.qx-line:hover{border-color:var(--primary,#4F46E5)}
.qx-line.drag{opacity:.4}
.qx-tools{display:none;gap:4px}
.qx-ans .qx-tools{display:flex}
.qx-tools button{border:1px solid var(--qx-line);background:transparent;color:inherit;border-radius:6px;width:28px;height:26px;cursor:pointer;font-size:13px}
.qx-tools button:hover{background:var(--primary,#4F46E5);color:#fff}
.qx-locked .qx-tools,.qx-locked .qx-col-pool{display:none}
.qx-locked .qx-ord{grid-template-columns:1fr}
.qx-locked .qx-line{cursor:default}
.qx-line.qx-ok{border:2px solid var(--qx-ok);background:var(--success-light,rgba(22,163,74,.08))}
.qx-line.qx-bad{border:2px solid var(--qx-bad);background:var(--danger-light,rgba(220,38,38,.08))}
.qx-right{margin-top:10px;display:flex;flex-direction:column;gap:6px}
.qx-res .qx-col{display:flex;flex-direction:column;gap:6px}
.qx-yn{width:100%;border-collapse:separate;border-spacing:0 6px}
.qx-yn th{font-size:12px;color:var(--muted,#64748B);font-weight:700;padding:0 8px;text-align:center}
.qx-yn td{padding:10px 12px;background:var(--card,#fff);border-top:1px solid var(--qx-line);border-bottom:1px solid var(--qx-line);color:var(--text,inherit)}
.qx-yn td:first-child{border-left:1px solid var(--qx-line);border-radius:8px 0 0 8px;width:100%}
.qx-yn td:last-child{border-right:1px solid var(--qx-line);border-radius:0 8px 8px 0}
.qx-yn-c{text-align:center;width:64px}
.qx-yn-c label{position:relative;display:inline-flex;cursor:pointer;padding:4px}
.qx-yn-c input{position:absolute;opacity:0;pointer-events:none}
.qx-yn-c span{width:22px;height:22px;border:2px solid #94A3B8;border-radius:50%;display:inline-block;transition:.15s}
.qx-yn-c input:checked+span{border:7px solid var(--primary,#4F46E5)}
.qx-yn-c input:focus-visible+span{outline:2px solid var(--primary,#4F46E5);outline-offset:2px}
.qx-yn tr.qx-ok td{background:var(--success-light,rgba(22,163,74,.08));border-color:var(--qx-ok)}
.qx-yn tr.qx-bad td{background:var(--danger-light,rgba(220,38,38,.08));border-color:var(--qx-bad)}
.qx-yn-c.qx-miss span{border-color:var(--qx-ok);box-shadow:0 0 0 3px rgba(22,163,74,.3)}
.qx-res.qx-yn td:not(:first-child){text-align:center;white-space:nowrap}
.qx-hot{position:relative;display:inline-block;width:fit-content;max-width:100%;align-self:flex-start;line-height:0;border-radius:10px;overflow:hidden;border:1px solid var(--qx-line)}
.qx-hot img{max-width:100%;display:block;user-select:none}
.qx-area{position:absolute;padding:0;border:2px dashed rgba(79,70,229,.55);background:rgba(79,70,229,.06);border-radius:4px;cursor:pointer;transition:background .12s}
.qx-area:hover{background:rgba(79,70,229,.2)}
.qx-area.on{border:3px solid var(--primary,#4F46E5);background:rgba(79,70,229,.28)}
.qx-locked .qx-area,.qx-res .qx-area{cursor:default}
.qx-area.qx-ok{border:3px solid var(--qx-ok,#16A34A);background:rgba(22,163,74,.3)}
.qx-area.qx-bad{border:3px solid var(--qx-bad,#DC2626);background:rgba(220,38,38,.3)}
.qx-area.qx-miss{border:3px dashed var(--qx-ok,#16A34A);background:rgba(22,163,74,.12)}
.qx-res .qx-area:not(.qx-ok):not(.qx-bad):not(.qx-miss){border-color:rgba(100,116,139,.5);background:transparent}
.qx-legend{font-size:12px;margin-top:6px;color:var(--muted,#64748B)}
.qx-legend span{display:inline-block;padding:1px 8px;border-radius:6px;margin-right:4px}
.qx-legend .qx-ok{border:2px solid var(--success,#16A34A)}.qx-legend .qx-bad{border:2px solid var(--danger,#DC2626)}.qx-legend .qx-miss{border:2px dashed var(--success,#16A34A)}
.qx-none{color:var(--muted,#64748B)}
.qx-dd-text{padding:14px 16px;border:1px solid var(--qx-line);border-radius:10px;background:var(--card,#fff);color:var(--text,inherit);line-height:2.3;white-space:pre-wrap;font-size:15px}
.qx-slot{display:inline-flex;align-items:center;justify-content:center;vertical-align:middle;min-width:76px;min-height:1.75em;margin:0 2px;padding:1px;border:2px dashed #569cd6;border-radius:7px;cursor:pointer;line-height:1.5;transition:border-color .12s,background .12s,box-shadow .12s}
.qx-dd-text .qx-slot{border-color:var(--primary,#4F46E5)}
.qx-slot.full{border-style:solid;padding:0}
.qx-slot.pick,.qx-slot.over{box-shadow:0 0 0 3px rgba(86,156,214,.4);background:rgba(86,156,214,.18)}
.qx-bank{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px;padding:10px;min-height:52px;border:2px dashed var(--qx-line);border-radius:10px;transition:background .12s}
.qx-bank.over{background:var(--primary-light,rgba(79,70,229,.06))}
.qx-bank:empty::before{content:attr(data-empty);color:var(--muted,#64748B);font-size:13px;margin:auto}
.qx-tile{display:inline-block;padding:5px 12px;border:1px solid var(--qx-line);border-radius:8px;background:var(--card,#fff);color:var(--text,inherit);cursor:grab;user-select:none;-webkit-user-select:none;font-size:14px;line-height:1.5;white-space:pre;touch-action:manipulation;transition:border-color .12s,box-shadow .12s}
.qx-tile.qx-mono{font-family:'Cascadia Code',Consolas,'SF Mono',Menlo,monospace;font-size:13px}
.qx-tile:hover{border-color:var(--primary,#4F46E5)}
.qx-tile.pick{border:2px solid var(--primary,#4F46E5);box-shadow:0 0 0 3px rgba(79,70,229,.25)}
.qx-tile.drag{opacity:.4}
.qx-slot .qx-tile{border:0;border-radius:5px;padding:0 9px;background:#264f78;color:#fff;cursor:pointer}
.qx-dd-text .qx-slot .qx-tile{background:var(--primary-light,rgba(79,70,229,.12));color:var(--text,inherit)}
@media (prefers-reduced-motion:no-preference){.qx-slot .qx-tile{animation:qxIn .18s ease-out}}
@keyframes qxIn{from{transform:scale(.85);opacity:.4}to{transform:none;opacity:1}}
.qx-locked .qx-bank{display:none}
.qx-locked .qx-slot,.qx-locked .qx-slot .qx-tile{cursor:default}
.qx-slot.qx-ok{border:2px solid var(--qx-ok)}.qx-slot.qx-bad{border:2px solid var(--qx-bad)}
.qx-dd-text .qx-pick.qx-ok{color:#15803d;background:rgba(22,163,74,.1)}.qx-dd-text .qx-pick.qx-bad{color:#b91c1c;background:rgba(220,38,38,.08)}
.qx-dd-text .qx-fix{background:#dcfce7;color:#14532d}
.qm-ml,.qx-yn td:first-child{white-space:pre-wrap}`;
    document.head.appendChild(st);
  }

  return { TYPES, LABELS, has, ui, parseTemplate, parseSlots, clean, forStudent, correctAnswer, grade, marks, complete, inputHTML, readAnswer, setAnswer, bind, lock, resultHTML };
});
