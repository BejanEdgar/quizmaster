// Butonul „Rulează codul” și afișarea rezultatului (folosit de elev și de profesor).
(function () {
  const css = document.createElement('style');
  css.textContent = `
.run-box{margin-top:10px;text-align:left}
.btn-run{padding:10px 20px;border:none;border-radius:10px;background:#0E7490;color:#fff;font-weight:800;font-size:14px;cursor:pointer}
.btn-run:hover:not(:disabled){filter:brightness(1.12)}
.btn-run:disabled{opacity:.5;cursor:wait}
.run-result{margin-top:10px}
.run-result:empty{display:none}
.run-result.stale{opacity:.5}
.run-verdict{padding:10px 14px;border-radius:10px;font-weight:800;margin-bottom:8px;border:2px solid}
.run-verdict.ok{background:#D1FAE5;color:#065F46;border-color:#10B981}
.run-verdict.bad{background:#FEE2E2;color:#991B1B;border-color:#EF4444}
.run-verdict.info{background:#FEF3C7;color:#92400E;border-color:#F59E0B}
.run-out{background:#1e1e1e;color:#d4d4d4;border-radius:8px;padding:10px 14px;font:13px/1.5 Consolas,Menlo,monospace;white-space:pre-wrap;max-height:260px;overflow:auto;margin:0 0 8px}
.run-out.err{color:#fca5a5}
.run-title{font-size:12px;font-weight:700;opacity:.7;margin:6px 0 4px}
.run-scroll{overflow:auto;max-height:280px;margin-bottom:8px}
.run-table{border-collapse:collapse;font-size:13px;background:#fff;color:#111}
.run-table th,.run-table td{border:1px solid #CBD5E1;padding:4px 10px;white-space:pre}
.run-table th{background:#F1F5F9}
.run-setup{margin:4px 0 8px}.run-setup summary{cursor:pointer;font-weight:700;font-size:13px;margin-bottom:6px}`;
  document.head.appendChild(css);

  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  // text al interfeței: la elev se traduce (i18n.js), la profesor rămâne în română
  const say = (tag, cls, ro, key = ro, ...args) => {
    const e = el(tag, cls);
    if (window.QMI18n) window.QMI18n.set(e, key, ...args); else e.textContent = ro;
    return e;
  };
  const VERDICTS = {
    correct: ['ok', '✓ Rezultat corect!'],
    wrong: ['bad', '✗ Rezultat greșit. Corectează codul și rulează din nou.'],
    manual: ['info', 'Rezultatul nu poate fi verificat automat; îl va nota profesorul.']
  };

  // tot textul se pune cu textContent: codul elevului nu poate injecta HTML
  function render(box, res) {
    box.textContent = ''; box.classList.remove('stale');
    if (res.error && !res.view) { box.appendChild(say('div', 'run-verdict info', res.error)); return; }
    const v = VERDICTS[res.status];
    if (v) box.appendChild(say('div', 'run-verdict ' + v[0], v[1]));
    const view = res.view || {};
    if (view.output) box.appendChild(el('pre', 'run-out', view.output));
    if (view.error) box.appendChild(say('pre', 'run-out err', view.error));
    (view.tables || []).forEach(t => {
      if (t.title) box.appendChild(say('div', 'run-title', t.title));
      const wrap = el('div', 'run-scroll'), table = el('table', 'run-table'), head = el('tr');
      t.columns.forEach(c => head.appendChild(c ? el('th', '', c) : say('th', '', '(fără nume)')));
      table.appendChild(head);
      t.rows.forEach(r => { const tr = el('tr'); r.forEach(c => tr.appendChild(el('td', '', c === null ? 'NULL' : String(c)))); table.appendChild(tr); });
      wrap.appendChild(table); box.appendChild(wrap);
      const more = t.total > t.rows.length;
      box.appendChild(say('div', 'run-title', `${t.total} ${t.total === 1 ? 'rând' : 'rânduri'}${more ? ` (se afișează ${t.rows.length})` : ''}`,
        more ? '{0} {0:row} (se afișează {1})' : '{0} {0:row}', t.total, ...(more ? [t.rows.length] : [])));
    });
    if (!view.error && !view.output && !(view.tables || []).length) {
      box.appendChild(view.affected ? say('pre', 'run-out', `Rânduri afectate: ${view.affected}`, 'Rânduri afectate: {0}', view.affected)
        : say('pre', 'run-out', '(programul nu a afișat nimic)'));
    }
  }

  window.QMRun = { render };
})();
