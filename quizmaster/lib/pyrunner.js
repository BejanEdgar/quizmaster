// Grup de procese Python pregătite dinainte. Fiecare rulare primește un proces curat (nu se amestecă elevii între ei).
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

// numărul de procese se alege după calculator (un proces ocupă circa 170 MB); se poate forța cu QM_PY_WORKERS
const CORES = os.availableParallelism ? os.availableParallelism() : os.cpus().length;
const MAX = Number(process.env.QM_PY_WORKERS) > 0 ? Math.floor(Number(process.env.QM_PY_WORKERS))
  : Math.max(4, Math.min(12, CORES, Math.floor(os.totalmem() / 4 / 200e6)));
const WARM = Math.max(1, Math.min(MAX, 4, Math.max(2, Math.floor(MAX / 2)))); // procese ținute pregătite
const RUN_MS = 5000;     // timp maxim de execuție pentru codul elevului
const LOAD_MS = 30000;   // timp maxim de pornire a interpretorului

const worker = path.join(__dirname, 'pyworker.mjs');
const idle = [];   // procese gata
const queue = [];  // rulări în așteptare
let alive = 0, starting = 0, warm = false, lastLoadError = null;
let snapshot = null, snapshotState = 'none'; // none → building → ready | failed

const spawnWorker = () => spawn(process.execPath, args(), {
  stdio: ['ignore', 'ignore', 'pipe', 'ipc'], serialization: 'advanced', windowsHide: true,
  // mediu gol: codul elevului nu poate vedea parole sau chei din variabilele serverului
  env: process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {}
});

function buildSnapshot() {
  pyodideDir(); // dacă pachetul lipsește, eroarea apare aici și starea nu rămâne blocată pe „building”
  snapshotState = 'building';
  const child = spawnWorker();
  const timer = setTimeout(() => child.kill('SIGKILL'), LOAD_MS);
  child.stderr.resume();
  child.on('message', m => {
    if (m.hello) child.send({ make: true, dir: pyodideDir() + path.sep });
    else if (m.snapshot) snapshot = m.snapshot;
  });
  child.on('error', () => {});
  child.on('close', () => { clearTimeout(timer); snapshotState = snapshot ? 'ready' : 'failed'; pump(); });
}

const pyodideDir = () => path.dirname(require.resolve('pyodide/package.json'));

function args() {
  const dir = pyodideDir();
  const modern = process.allowedNodeEnvironmentFlags.has('--permission');
  // Node 20 cere „folder/*” (și se oprește dacă primește ambele forme)
  return [modern ? '--permission' : '--experimental-permission', `--allow-fs-read=${worker}`, `--allow-fs-read=${modern ? dir : dir + path.sep + '*'}`,
    '--disallow-code-generation-from-strings', '--no-warnings', '--max-old-space-size=256', worker];
}

function start() {
  alive++; starting++;
  const child = spawnWorker();
  const w = { child, ready: false, job: null, timer: null, log: '' };
  child.stderr.on('data', d => { w.log = (w.log + d).slice(-2000); });
  w.timer = setTimeout(() => child.kill('SIGKILL'), LOAD_MS);
  child.on('message', m => {
    if (m.hello) child.send({ snapshot, dir: pyodideDir() + path.sep });
    else if (m.ready) {
      clearTimeout(w.timer);
      w.ready = true; starting--; lastLoadError = null;
      idle.push(w); pump();
    } else if (m.result) finish(w, m.result);
  });
  child.on('error', e => { w.log += e.message; });
  child.on('close', () => {
    alive--;
    clearTimeout(w.timer);
    const i = idle.indexOf(w); if (i >= 0) idle.splice(i, 1);
    if (w.job) finish(w, { display: '', out: '', error: 'Programul a fost oprit (operație nepermisă sau prea multă memorie).' });
    if (!w.ready) { // interpretorul nu a pornit: nu reîncercăm în buclă
      starting--;
      lastLoadError = (w.log.match(/^.*Error.*$/m) || [])[0]?.trim() || 'proces oprit';
      console.error('[python]', w.log || lastLoadError);
      queue.splice(0).forEach(j => j.reject(new Error('Interpretorul Python nu a pornit: ' + lastLoadError)));
    } else pump();
  });
}

function finish(w, result) {
  clearTimeout(w.timer);
  const job = w.job; w.job = null;
  if (job) job.resolve(result);
}

function pump() {
  if (snapshotState === 'none') buildSnapshot();
  if (snapshotState === 'building') return;
  while (queue.length && idle.length) {
    const w = idle.shift(), job = queue.shift();
    w.job = job;
    w.timer = setTimeout(() => {
      finish(w, { display: '', out: '', error: `Programul a depășit ${RUN_MS / 1000} secunde (ciclu infinit?).` });
      w.child.kill('SIGKILL');
    }, RUN_MS);
    w.child.send({ code: job.code, stdin: job.stdin });
  }
  const wanted = Math.max(warm ? WARM - idle.length : 0, queue.length);
  while (starting < wanted && alive < MAX) start();
}

module.exports = {
  run(code, stdin) {
    return new Promise((resolve, reject) => { warm = true; queue.push({ code, stdin, resolve, reject }); pump(); });
  },
  prepare() { if (!warm && !lastLoadError) { warm = true; try { pump(); } catch (e) { console.error('[python]', e.message); } } }
};
