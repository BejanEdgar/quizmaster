/* QuizMaster – imagini în întrebări + zoom (folosit de pagina elevului și a profesorului)
   - window.qmImgsHTML(content): HTML cu imaginile unei întrebări (content.images)
   - click pe orice imagine .qm-zoomable → fereastră de zoom (roata mouse, +/−, pinch pe telefon, tragere pentru deplasare)
   - se poate mări până la 8× și micșora până la 20% din „potrivește în ecran” */
(function () {
  if (window.qmImgsHTML) return;

  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  window.qmImgsHTML = function (content) {
    const a = content && Array.isArray(content.images) ? content.images.filter(u => typeof u === 'string' && u.indexOf('/uploads/') === 0) : [];
    if (!a.length) return '';
    return '<div class="q-images" data-qm-gallery>' + a.map(u =>
      '<div class="qm-img-wrap" title="Click pentru a mări" data-tt="Click pentru a mări"><img class="qm-zoomable" src="' + esc(u) + '" alt="Imagine la întrebare" draggable="false">' +
      '<span class="qm-zoom-hint" aria-hidden="true"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" style="vertical-align:-2px;margin-right:4px"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3M11 8v6M8 11h6"/></svg><span data-t="Mărește">Mărește</span></span></div>').join('') + '</div>';
  };

  // ---------- stiluri ----------
  const css = document.createElement('style');
  css.textContent = `
.q-images{display:flex;flex-wrap:wrap;gap:10px;margin:10px 0 14px}
.qm-img-wrap{position:relative;display:inline-block;max-width:100%;line-height:0;border-radius:10px;overflow:hidden;border:1px solid var(--border,#E2E8F0);background:#fff;cursor:zoom-in;box-shadow:0 2px 10px -3px rgba(30,40,100,.25);transition:box-shadow .2s,border-color .2s}
.qm-img-wrap:hover{border-color:var(--accent,#6366F1);box-shadow:0 6px 20px -4px var(--glow,rgba(99,102,241,.45))}
.qm-img-wrap img{display:block;max-width:100%;max-height:320px;width:auto;height:auto;object-fit:contain;-webkit-user-select:none;user-select:none}
.qm-zoom-hint{position:absolute;right:8px;bottom:8px;font:600 12px/1 system-ui,sans-serif;background:rgba(15,23,42,.78);color:#fff;padding:6px 10px;border-radius:999px;pointer-events:none}
.qm-lb{position:fixed;inset:0;z-index:100000;display:flex;flex-direction:column;background:rgba(6,9,25,.94);backdrop-filter:blur(3px);-webkit-user-select:none;user-select:none}
.qm-lb[hidden]{display:none}
.qm-lb-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:10px 14px;background:linear-gradient(90deg,rgba(30,27,75,.92),rgba(15,23,42,.92));border-bottom:1px solid rgba(165,180,252,.25);color:#E0E7FF;font:600 14px system-ui,sans-serif}
.qm-lb-bar button{min-width:38px;height:36px;padding:0 12px;border-radius:9px;border:1px solid rgba(165,180,252,.4);background:rgba(99,102,241,.18);color:#fff;font:700 16px system-ui,sans-serif;cursor:pointer;transition:background .15s,box-shadow .15s}
.qm-lb-bar button:disabled{opacity:.35;cursor:default;box-shadow:none}
.qm-lb-bar button:hover:not(:disabled){background:rgba(99,102,241,.45);box-shadow:0 0 14px -2px rgba(129,140,248,.7)}
.qm-lb-bar .qm-lb-sp{flex:1}
.qm-lb-bar .qm-lb-close{background:rgba(225,29,72,.3);border-color:rgba(253,164,175,.6)}
.qm-lb-bar .qm-lb-close:hover{background:rgba(225,29,72,.6)}
.qm-lb-pct{min-width:52px;text-align:center}
.qm-lb-stage{position:relative;flex:1;overflow:hidden;touch-action:none;cursor:grab}
.qm-lb-stage.drag{cursor:grabbing}
.qm-lb-img{position:absolute;left:0;top:0;transform-origin:0 0;max-width:none;will-change:transform;background:#fff;box-shadow:0 10px 50px rgba(0,0,0,.6)}
.qm-lb-nav{position:absolute;top:50%;transform:translateY(-50%);z-index:2;width:46px;height:60px;border:1px solid rgba(165,180,252,.4);border-radius:12px;background:rgba(30,27,75,.75);color:#fff;font:700 28px system-ui,sans-serif;cursor:pointer}
.qm-lb-nav:hover{background:rgba(99,102,241,.6)}
.qm-lb-nav.prev{left:12px}.qm-lb-nav.next{right:12px}
.qm-lb-nav[hidden]{display:none}
.qm-lb-tip{position:absolute;left:50%;bottom:14px;transform:translateX(-50%);padding:7px 14px;border-radius:999px;background:rgba(15,23,42,.8);color:#C7D2FE;font:500 12px system-ui,sans-serif;pointer-events:none;transition:opacity .6s}
`;
  document.head.appendChild(css);

  // ---------- fereastra de zoom ----------
  let lb = null, st, im, pctEl, cntEl, prevB, nextB, tip, outB, inB;
  let list = [], idx = 0, nw = 1, nh = 1, fit = 1, s = 1, tx = 0, ty = 0;
  const pointers = new Map();
  let pinch = null, lastTap = 0;

  function build() {
    lb = document.createElement('div');
    lb.className = 'qm-lb'; lb.hidden = true;
    lb.setAttribute('role', 'dialog'); lb.setAttribute('aria-modal', 'true'); lb.setAttribute('aria-label', 'Imagine mărită');
    lb.innerHTML =
      '<div class="qm-lb-bar"><span class="qm-lb-count"></span><span class="qm-lb-sp"></span>' +
      '<button type="button" data-zm="out" title="Micșorează (−)" data-tt="Micșorează (−)" aria-label="Micșorează" data-ta="Micșorează">−</button><span class="qm-lb-pct">100%</span>' +
      '<button type="button" data-zm="in" title="Mărește (+)" data-tt="Mărește (+)" aria-label="Mărește" data-ta="Mărește">+</button>' +
      '<button type="button" data-zm="fit" title="Potrivește în ecran (0)" data-tt="Potrivește în ecran (0)" data-t="⤢ Potrivește">⤢ Potrivește</button>' +
      '<button type="button" data-zm="one" title="Mărime reală" data-tt="Mărime reală">1:1</button>' +
      '<button type="button" class="qm-lb-close" data-zm="close" title="Închide (Esc)" data-tt="Închide (Esc)" aria-label="Închide" data-ta="Închide">✕</button></div>' +
      '<div class="qm-lb-stage"><img class="qm-lb-img" alt="" draggable="false">' +
      '<button type="button" class="qm-lb-nav prev" data-zm="prev" aria-label="Imaginea anterioară" data-ta="Imaginea anterioară">‹</button>' +
      '<button type="button" class="qm-lb-nav next" data-zm="next" aria-label="Imaginea următoare" data-ta="Imaginea următoare">›</button>' +
      '<div class="qm-lb-tip" data-t="Rotița mouse-ului sau două degete = zoom · trage pentru a deplasa · dublu click = mărește">Rotița mouse-ului sau două degete = zoom · trage pentru a deplasa · dublu click = mărește</div></div>';
    document.body.appendChild(lb);
    st = lb.querySelector('.qm-lb-stage'); im = lb.querySelector('.qm-lb-img');
    pctEl = lb.querySelector('.qm-lb-pct'); cntEl = lb.querySelector('.qm-lb-count');
    outB = lb.querySelector('[data-zm="out"]'); inB = lb.querySelector('[data-zm="in"]');
    prevB = lb.querySelector('.prev'); nextB = lb.querySelector('.next'); tip = lb.querySelector('.qm-lb-tip');

    lb.addEventListener('click', e => {
      const b = e.target.closest('[data-zm]'); if (!b) return;
      const a = b.dataset.zm, r = st.getBoundingClientRect(), cx = r.width / 2, cy = r.height / 2;
      if (a === 'close') close();
      else if (a === 'in') zoomAt(cx, cy, 1.4);
      else if (a === 'out') zoomAt(cx, cy, 1 / 1.4);
      else if (a === 'fit') resetFit();
      else if (a === 'one') setScale(1, cx, cy);
      else if (a === 'prev') go(-1);
      else if (a === 'next') go(1);
    });
    st.addEventListener('wheel', e => {
      e.preventDefault();
      const r = st.getBoundingClientRect();
      zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018)));
    }, { passive: false });
    st.addEventListener('pointerdown', e => {
      if (e.target.closest('.qm-lb-nav')) return;
      st.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), s }; }
      st.classList.add('drag');
      const now = Date.now();
      if (pointers.size === 1 && now - lastTap < 320) { // dublu tap / dublu click
        const r = st.getBoundingClientRect();
        if (Math.abs(s / fit - 1) > 0.05) resetFit(); else setScale(Math.min(fit * 2.5, maxScale()), e.clientX - r.left, e.clientY - r.top);
        lastTap = 0;
      } else lastTap = now;
    });
    st.addEventListener('pointermove', e => {
      const p = pointers.get(e.pointerId); if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY;
      if (pointers.size === 2 && pinch) {
        const [a, b] = [...pointers.values()], d = Math.hypot(a.x - b.x, a.y - b.y), r = st.getBoundingClientRect();
        if (pinch.d > 0) setScale(pinch.s * d / pinch.d, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top);
      } else if (pointers.size === 1) { tx += dx; ty += dy; clampPan(); apply(); }
    });
    const up = e => { pointers.delete(e.pointerId); if (pointers.size < 2) pinch = null; if (!pointers.size) st.classList.remove('drag'); };
    st.addEventListener('pointerup', up); st.addEventListener('pointercancel', up);
    window.addEventListener('resize', () => { if (!lb.hidden) { const was = Math.abs(s / fit - 1) < 0.001; computeFit(); if (was) resetFit(); else { clampPan(); apply(); } } });
  }

  const maxScale = () => Math.max(fit * 8, 4);
  const minScale = () => fit * 0.2; // se poate micșora și sub „potrivește în ecran”
  function computeFit() {
    const r = st.getBoundingClientRect();
    fit = Math.min(r.width / nw, r.height / nh, 2) * 0.96;
    if (!isFinite(fit) || fit <= 0) fit = 1;
  }
  function clampPan() {
    const r = st.getBoundingClientRect(), iw = nw * s, ih = nh * s;
    tx = iw <= r.width ? (r.width - iw) / 2 : Math.min(0, Math.max(r.width - iw, tx));
    ty = ih <= r.height ? (r.height - ih) / 2 : Math.min(0, Math.max(r.height - ih, ty));
  }
  function apply() {
    im.style.transform = 'translate(' + tx + 'px,' + ty + 'px) scale(' + s + ')';
    pctEl.textContent = Math.round(s * 100) + '%';
    outB.disabled = s <= minScale() * 1.001; inB.disabled = s >= maxScale() * 0.999;
  }
  function setScale(ns, px, py) {
    ns = Math.min(maxScale(), Math.max(minScale(), ns));
    tx = px - (px - tx) * (ns / s); ty = py - (py - ty) * (ns / s); s = ns;
    clampPan(); apply();
  }
  const zoomAt = (px, py, f) => setScale(s * f, px, py);
  function resetFit() { computeFit(); s = fit; tx = ty = 0; clampPan(); apply(); }

  function show() {
    const i18n = window.QMI18n; // prezent doar la elev; limba se poate schimba între două deschideri
    if (i18n) i18n.apply(lb);
    cntEl.textContent = list.length > 1
      ? (i18n ? i18n.t('Imaginea {0} din {1}', idx + 1, list.length) : 'Imaginea ' + (idx + 1) + ' din ' + list.length)
      : (i18n ? i18n.t('Imagine') : 'Imagine');
    prevB.hidden = nextB.hidden = list.length < 2;
    im.onload = () => { nw = im.naturalWidth || 1; nh = im.naturalHeight || 1; im.style.width = nw + 'px'; im.style.height = nh + 'px'; resetFit(); };
    im.src = list[idx];
    if (im.complete && im.naturalWidth) im.onload();
  }
  function go(d) { if (list.length < 2) return; idx = (idx + d + list.length) % list.length; show(); }

  let prevOverflow = '';
  function open(urls, i) {
    if (!lb) build();
    list = urls; idx = i; pointers.clear(); pinch = null;
    lb.hidden = false;
    prevOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    tip.style.opacity = '1'; setTimeout(() => { if (tip) tip.style.opacity = '0'; }, 4500);
    show();
    lb.querySelector('.qm-lb-close').focus({ preventScroll: true });
  }
  function close() {
    if (!lb || lb.hidden) return;
    lb.hidden = true; im.removeAttribute('src');
    document.documentElement.style.overflow = prevOverflow;
  }
  window.qmCloseZoom = close;

  document.addEventListener('keydown', e => {
    if (!lb || lb.hidden) return;
    const r = st.getBoundingClientRect(), cx = r.width / 2, cy = r.height / 2;
    if (e.key === 'Escape') close();
    else if (e.key === '+' || e.key === '=') zoomAt(cx, cy, 1.3);
    else if (e.key === '-' || e.key === '_') zoomAt(cx, cy, 1 / 1.3);
    else if (e.key === '0') resetFit();
    else if (e.key === 'ArrowLeft' && s <= fit * 1.001) go(-1);
    else if (e.key === 'ArrowRight' && s <= fit * 1.001) go(1);
    else return;
    e.preventDefault(); e.stopPropagation();
  }, true);

  document.addEventListener('click', e => {
    if (e.target.closest && e.target.closest('button')) return; // butoanele (ex. ștergere) nu deschid zoom-ul
    const wrap = e.target.closest && e.target.closest('.qm-img-wrap');
    const img = wrap ? wrap.querySelector('img.qm-zoomable') : (e.target.matches && e.target.matches('img.qm-zoomable') ? e.target : null);
    if (!img) return;
    const gal = img.closest('[data-qm-gallery]');
    const imgs = gal ? [...gal.querySelectorAll('img.qm-zoomable')] : [img];
    open(imgs.map(x => x.getAttribute('src')), Math.max(0, imgs.indexOf(img)));
  }, true); // faza de captură: funcționează și în ferestrele profesorului care opresc propagarea click-ului
})();
