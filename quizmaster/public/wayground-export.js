/* QuizMaster ← Wayground: marcaj (bookmarklet) care rulează pe wayground.com, cu contul profesorului deja deschis.
   Găsește testele din bibliotecă (derulând singur pagina), le citește cu răspunsurile corecte și descarcă un fișier .json
   pe care QuizMaster îl importă (cu imagini). Nu trimite nimic altundeva: fișierul rămâne pe calculatorul profesorului.
   Pagina profesorului transformă această funcție în link „javascript:…” pe care profesorul îl trage în bara de marcaje. */
(function () {
  'use strict';
  if (window.__qmWG) return;
  if (!/(^|\.)(wayground|quizizz)\.com$/.test(location.hostname)) { alert('QuizMaster: deschide wayground.com → Biblioteca mea → „Create de mine” și apasă din nou acest marcaj.'); return; }
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;width:340px;background:#111827;color:#fff;font:14px/1.45 system-ui,"Segoe UI",sans-serif;padding:14px 16px;border-radius:12px;box-shadow:0 12px 32px rgba(0,0,0,.35)';
  box.innerHTML = '<b>QuizMaster · export din Wayground</b><div data-s style="margin-top:6px;color:#D1D5DB"></div>'
    + '<div style="height:6px;background:#374151;border-radius:3px;margin-top:10px;overflow:hidden"><div data-b style="height:100%;width:0;background:#6366F1;transition:width .2s"></div></div>'
    + '<button data-x style="margin-top:10px;background:#374151;color:#fff;border:0;border-radius:8px;padding:6px 12px;cursor:pointer;font:inherit">Oprește</button>';
  document.body.appendChild(box);
  window.__qmWG = box;
  const q = s => box.querySelector('[' + s + ']');
  const say = (t, p) => { q('data-s').textContent = t; if (p != null) q('data-b').style.width = Math.round(p * 100) + '%'; };
  let stop = false;
  const HEX = /^[0-9a-f]{24}$/;
  const ids = new Set();
  const oFetch = window.fetch.bind(window), oSend = XMLHttpRequest.prototype.send;
  const restore = () => { window.fetch = oFetch; XMLHttpRequest.prototype.send = oSend; };
  q('data-x').onclick = () => { stop = true; restore(); box.remove(); window.__qmWG = null; };
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  // un test, oriunde apare în datele paginii, are _id și info.name
  const walk = (o, d, seen) => {
    if (!o || typeof o !== 'object' || d > 12 || seen.has(o)) return;
    seen.add(o);
    try {
      if (typeof o._id === 'string' && HEX.test(o._id) && o.info && typeof o.info === 'object' && 'name' in o.info) ids.add(o._id);
      for (const k in o) { const v = o[k]; if (v && typeof v === 'object') walk(v, d + 1, seen); }
    } catch (e) { /* obiect protejat */ }
  };
  const sniff = j => walk(j, 0, new WeakSet());
  // ascultă și datele aduse de pagină cât se derulează biblioteca
  window.fetch = function () {
    const p = oFetch.apply(this, arguments);
    p.then(r => { try { if (/json/.test(r.headers.get('content-type') || '')) r.clone().json().then(sniff, () => {}); } catch (e) { /* ignorat */ } }, () => {});
    return p;
  };
  XMLHttpRequest.prototype.send = function () {
    this.addEventListener('load', () => { try { if (/json/.test(this.getResponseHeader('content-type') || '')) sniff(JSON.parse(this.responseText)); } catch (e) { /* ignorat */ } });
    return oSend.apply(this, arguments);
  };
  const scan = () => {
    document.querySelectorAll('a[href*="quiz"]').forEach(a => { const m = (a.getAttribute('href') || '').match(/quiz\/([0-9a-f]{24})/); if (m) ids.add(m[1]); });
    document.querySelectorAll('[data-quiz-id],[data-quizid]').forEach(e => { const v = e.getAttribute('data-quiz-id') || e.getAttribute('data-quizid'); if (HEX.test(v || '')) ids.add(v); });
    try { const el = document.querySelector('[data-v-app], #app, #__nuxt'); const pinia = el && el.__vue_app__ && el.__vue_app__.config.globalProperties.$pinia; if (pinia) sniff(pinia.state.value); } catch (e) { /* fără Vue */ }
    try { if (window.__NUXT__) sniff(window.__NUXT__); } catch (e) { /* fără Nuxt */ }
  };
  const scrollers = () => [document.scrollingElement || document.documentElement, ...[...document.querySelectorAll('main, section, div, ul')].filter(e => e.scrollHeight > e.clientHeight + 40 && /(auto|scroll)/.test(getComputedStyle(e).overflowY))];
  const trim = (qz, qs) => ({ _id: qz._id, createdBy: qz.createdBy, info: { name: qz.info && qz.info.name },
    questions: qs.map(x => ({ _id: x._id, type: x.type, time: x.time, structure: x.structure, comprehensionQuestionId: x.comprehensionQuestionId })) });

  (async () => {
    const one = location.pathname.match(/quiz\/([0-9a-f]{24})/);
    if (one && !/librar/i.test(location.pathname)) ids.add(one[1]); // pe pagina unui test: doar acel test
    else {
      say('Caut testele din bibliotecă… (pagina se derulează singură)', 0);
      let same = 0, last = -1, sc = scrollers();
      for (let k = 0; k < 500 && same < 6 && !stop; k++) {
        scan();
        if (k % 5 === 0) sc = scrollers();
        sc.forEach(e => { try { e.scrollTop = e.scrollHeight; } catch (x) { /* ignorat */ } });
        document.querySelectorAll('button').forEach(b => { if (/^(load|show|view|see) more|^(încarcă|arată|vezi) mai|^mai multe/i.test((b.textContent || '').trim())) b.click(); });
        await sleep(900);
        say('Caut testele din bibliotecă… ' + ids.size + ' găsite');
        same = ids.size === last ? same + 1 : 0; last = ids.size;
      }
      scan();
    }
    restore();
    if (stop) return;
    if (!ids.size) { say('Nu am găsit niciun test pe această pagină. Deschide „Biblioteca mea → Create de mine” și apasă din nou marcajul.'); q('data-x').textContent = 'Închide'; return; }
    const list = [...ids], quizzes = [];
    let done = 0, failed = 0, i = 0;
    await Promise.all([0, 1, 2, 3].map(async () => {
      while (i < list.length && !stop) {
        const id = list[i++];
        try {
          const j = await (await oFetch('/_api/main/quiz/' + id, { credentials: 'include', headers: { accept: 'application/json' } })).json();
          const qz = j && j.data && j.data.quiz;
          const qs = qz && (Array.isArray(qz.questions) && qz.questions.length ? qz.questions : qz.info && qz.info.questions);
          if (qz && Array.isArray(qs) && qs.length && typeof qs[0] === 'object') quizzes.push(trim(qz, qs)); else failed++;
        } catch (e) { failed++; }
        say('Descarc testele… ' + (++done) + ' din ' + list.length, done / list.length);
      }
    }));
    if (stop) return;
    if (!quizzes.length) { say('Testele găsite nu au putut fi citite. Verifică dacă ești autentificat în Wayground.'); q('data-x').textContent = 'Închide'; return; }
    const blob = new Blob([JSON.stringify({ format: 'quizmaster-wayground', version: 1, exported_at: new Date().toISOString(), quizzes })], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'wayground-teste-' + new Date().toISOString().slice(0, 10) + '.json';
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 5000);
    say('Gata: ' + quizzes.length + (quizzes.length === 1 ? ' test salvat' : ' teste salvate') + ' în fișierul descărcat' + (failed ? ' (' + failed + (failed === 1 ? ' nu a putut fi citit' : ' nu au putut fi citite') + ')' : '') + '. În QuizMaster: „Importă din fișier” → alege fișierul.', 1);
    q('data-x').textContent = 'Închide';
  })();
})();
