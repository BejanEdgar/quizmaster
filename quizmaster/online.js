#!/usr/bin/env node
// QuizMaster ONLINE: pornește serverul + un tunel Cloudflare gratuit și afișează linkul pentru elevi.
// Nu cere cont, IP sau deschiderea de porturi. Se pornește cu start-online.bat / start-online.sh.
// Dacă tunelul nu se poate conecta (rețea/firewall care blochează Cloudflare), scriptul trece pe
// modul „rețea locală” și afișează linkul cu IP, cât timp serverul rămâne pornit.
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const http = require('http');
const https = require('https');
const dns = require('dns');

const ROOT = __dirname;
let PORT = String(process.env.PORT || 3000); // dacă e blocat, serverul alege altul și ni-l spune
const TOOLS = path.join(ROOT, 'tools');
const LOG = path.join(ROOT, 'online-server.log');
const CF_LOG = path.join(ROOT, 'online-tunnel.log');
const PASS_FILE = path.join(ROOT, 'teacher-password.txt');
const isWin = process.platform === 'win32';

const children = [];
function cleanup() {
  zrokStopping = true;
  for (const c of children) { try { c.kill(); } catch {} }
  // zrok: eliberăm linkul imediat, ca următoarea pornire (de aici sau de pe alt calculator) să-l primească pe loc
  if (zrokActive) { try { spawnSync(zrokActive.bin, ['delete', 'share', `public:${zrokActive.name}`], { stdio: 'ignore', timeout: 6000, env: ZROK_ENV, windowsHide: true }); } catch {} }
}
process.on('exit', cleanup);
process.on('SIGINT', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));
process.on('SIGHUP', () => process.exit(0)); // Windows: închiderea ferestrei
function fail(msg) { console.error('\n❌ ' + msg + '\n'); process.exit(1); }
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- parola profesorului ----------
function teacherPassword() {
  if (process.env.TEACHER_PASSWORD) return process.env.TEACHER_PASSWORD;
  try {
    const p = fs.readFileSync(PASS_FILE, 'utf8').trim();
    if (p) return p;
  } catch {}
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  const p = Array.from(crypto.randomBytes(10), b => chars[b % chars.length]).join('');
  fs.writeFileSync(PASS_FILE, p + '\n');
  return p;
}

// ---------- cloudflared ----------
function cloudflaredAsset() {
  const a = process.arch;
  if (process.platform === 'win32') return a === 'ia32' ? 'cloudflared-windows-386.exe' : 'cloudflared-windows-amd64.exe';
  if (process.platform === 'darwin') return a === 'arm64' ? 'cloudflared-darwin-arm64.tgz' : 'cloudflared-darwin-amd64.tgz';
  if (process.platform === 'linux') return a === 'arm64' ? 'cloudflared-linux-arm64' : a === 'arm' ? 'cloudflared-linux-arm' : 'cloudflared-linux-amd64';
  return null;
}

async function findCloudflared() {
  if (spawnSync('cloudflared', ['--version'], { stdio: 'ignore' }).status === 0) return 'cloudflared';
  const local = path.join(TOOLS, isWin ? 'cloudflared.exe' : 'cloudflared');
  if (fs.existsSync(local)) return local;

  const asset = cloudflaredAsset();
  if (!asset) return null;
  console.log('⬇️  Descarc „cloudflared” (o singură dată, ~30 MB)...');
  fs.mkdirSync(TOOLS, { recursive: true });
  const url = `https://github.com/cloudflare/cloudflared/releases/latest/download/${asset}`;
  let buf;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    buf = Buffer.from(await res.arrayBuffer());
  } catch (e) {
    console.log('⚠️  Nu am putut descărca cloudflared (' + e.message + ').');
    return null;
  }
  if (asset.endsWith('.tgz')) {
    const tgz = path.join(TOOLS, 'cloudflared.tgz');
    fs.writeFileSync(tgz, buf);
    const r = spawnSync('tar', ['-xzf', tgz, '-C', TOOLS], { stdio: 'ignore' });
    fs.rmSync(tgz, { force: true });
    if (r.status !== 0) return null;
  } else {
    fs.writeFileSync(local, buf);
  }
  if (!isWin) fs.chmodSync(local, 0o755);
  return local;
}

// ---------- zrok (modul „Online zrok”: același link la fiecare pornire) ----------
// Versiune fixă, verificată prin amprenta SHA-256: o versiune nouă nu poate schimba comenzile pe neașteptate.
const ZROK_VERSION = '2.0.13';
const ZROK_SHA256 = {
  windows_amd64: '971f64a1d55f99a18883a53f0c98ae071993739efdeca4b22d8548b1542d7a6d',
  linux_amd64: '3f31fd1546bff0c9a8e00665f059bcefb9fe764fcce72f0f1e10ca0aa52dc96b',
  linux_arm64: 'ea2406a7e770ce3781a38fc880e6cd0f4f611364012fa40b00d8a82c46188dea',
  linux_armv7: '0d592604ab54616268edc145fd91fab0611bb60c6c382026847726f34b920abc',
  darwin_amd64: 'cffcf5247d133948ae3cdf2cfd5e24187f6a89f8d794ce373e8fa0095a0aac4a',
  darwin_arm64: '23c508d5b8f48051ce2eb5538d0132611afbe53a08e32725fd2c265221ccdef1'
};
// numele linkului stă în data\, deci ajunge (prin sincronizare) pe toate calculatoarele: același link peste tot
const ZROK_NAME_FILE = path.join(ROOT, 'data', 'zrok-name.txt');
const ZROK_NAME_RE = /^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/;
const ZROK_ENV = { ...process.env, ZROK2_HEADLESS: 'true' };
const noAnsi = s => String(s || '').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
// zrok scrie jurnalul ca JSON când nu rulează într-un terminal: păstrăm doar mesajul, ca să fie lizibil
const zrokText = s => noAnsi(s).split(/\r?\n/).map(l => { try { const j = JSON.parse(l); return typeof j.msg === 'string' ? j.msg : l; } catch { return l; } }).join('\n');

function zrokPlatform() {
  const a = process.arch;
  if (process.platform === 'win32') return a === 'ia32' ? null : 'windows_amd64'; // Windows pe ARM rulează și amd64
  if (process.platform === 'darwin') return a === 'arm64' ? 'darwin_arm64' : 'darwin_amd64';
  if (process.platform === 'linux') return a === 'arm64' ? 'linux_arm64' : a === 'arm' ? 'linux_armv7' : a === 'x64' ? 'linux_amd64' : null;
  return null;
}

async function findZrok() {
  if (spawnSync('zrok2', ['version'], { stdio: 'ignore' }).status === 0) return 'zrok2';
  const local = path.join(TOOLS, isWin ? 'zrok2.exe' : 'zrok2');
  if (fs.existsSync(local)) return local;
  const plat = zrokPlatform();
  if (!plat) return null;
  console.log('⬇️  Descarc „zrok” (o singură dată, ~35 MB)...');
  fs.mkdirSync(TOOLS, { recursive: true });
  const url = `https://github.com/openziti/zrok/releases/download/v${ZROK_VERSION}/zrok_${ZROK_VERSION}_${plat}.tar.gz`;
  let buf;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    buf = Buffer.from(await res.arrayBuffer());
  } catch (e) {
    console.log('⚠️  Nu am putut descărca zrok (' + e.message + ').');
    return null;
  }
  if (crypto.createHash('sha256').update(buf).digest('hex') !== ZROK_SHA256[plat]) {
    console.log('⚠️  Fișierul zrok descărcat nu are amprenta așteptată; nu îl folosesc.');
    return null;
  }
  const tgz = path.join(TOOLS, 'zrok.tar.gz');
  fs.writeFileSync(tgz, buf);
  const r = spawnSync('tar', ['-xzf', tgz, '-C', TOOLS, path.basename(local)], { stdio: 'ignore' }); // Windows 10+ are tar
  fs.rmSync(tgz, { force: true });
  if (r.status !== 0 || !fs.existsSync(local)) { console.log('⚠️  Nu am putut dezarhiva zrok.'); return null; }
  if (!isWin) fs.chmodSync(local, 0o755);
  return local;
}

function zrokRun(bin, args, timeout = 60000) {
  const r = spawnSync(bin, args, { encoding: 'utf8', timeout, env: ZROK_ENV, windowsHide: true });
  return { status: r.status, out: zrokText((r.stdout || '') + (r.stderr || '')) };
}
const zrokEnabled = bin => { const { out } = zrokRun(bin, ['status'], 20000); return /EnvZId/.test(out) && !/<<UNSET>>/.test(out); };

function ask(question) {
  if (!process.stdin.isTTY) return Promise.resolve(null); // fără fereastră (pornit în fundal): nu avem pe cine întreba
  return new Promise(resolve => {
    const rl = require('readline').createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, a => { rl.close(); resolve(String(a || '').trim()); });
    rl.on('SIGINT', () => { rl.close(); process.exit(0); });
  });
}

// o singură dată pe fiecare calculator: contul zrok (gratuit) se leagă de acest calculator
async function zrokSetup(bin) {
  if (zrokEnabled(bin)) return true;
  if (!process.stdin.isTTY) return false;
  const line = '-'.repeat(62);
  console.log(`\n${line}\n  🔑  Prima pornire cu zrok pe acest calculator (o singură dată)\n${line}`);
  console.log('  1) Deschide https://myzrok.io și creează un cont gratuit (îl deschid acum).');
  console.log('  2) După ce intri: iconița zrok din stânga → butonul verde');
  console.log('     „CLICK HERE TO GET STARTED!” → copiază „account token”.');
  console.log('  3) Lipește-l mai jos și apasă Enter. E secret, ca o parolă: nu-l da nimănui.');
  console.log('  (Enter fără nimic = renunț și pornesc doar pentru rețeaua locală.)\n');
  openBrowser('https://myzrok.io');
  for (let i = 0; i < 3; i++) {
    const token = await ask('  Token zrok: ');
    if (!token) return false;
    if (!/^[A-Za-z0-9]{6,64}$/.test(token)) { console.log('  ✗ Tokenul are doar litere și cifre (de ex. 7g3K6gVKikWb). Încearcă din nou.'); continue; }
    console.log('  ⏳ Leg contul de acest calculator...');
    const r = zrokRun(bin, ['enable', token, '--headless', '-d', `QuizMaster ${os.hostname()}`.slice(0, 60)]);
    if (zrokEnabled(bin)) { console.log('  ✓ Gata, contul zrok e legat de acest calculator.\n'); return true; }
    console.log('  ✗ Nu a mers: ' + (lastLines(r.out.split(token).join('***'), 2) || 'fără răspuns de la zrok.io'));
  }
  return false;
}

// numele linkului (https://NUME.shares.zrok.io): se alege o singură dată și rămâne același
async function zrokName(bin) {
  try {
    const saved = fs.readFileSync(ZROK_NAME_FILE, 'utf8').trim().toLowerCase();
    if (ZROK_NAME_RE.test(saved)) return saved;
  } catch {}
  const suggest = 'quizmaster-' + Array.from(crypto.randomBytes(5), b => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');
  if (process.stdin.isTTY) {
    console.log('\n  🔗 Alege numele linkului pentru elevi: https://NUME.shares.zrok.io');
    console.log('     Litere mici, cifre și „-” (3–63). Rămâne același la fiecare pornire.');
  }
  for (let i = 0; i < 4; i++) {
    const a = (await ask(`  Nume (Enter = ${suggest}): `)) || suggest;
    const name = a.toLowerCase();
    if (!ZROK_NAME_RE.test(name)) { console.log('  ✗ Doar litere mici, cifre și „-” (nu la început sau la sfârșit), 3–63 de caractere.'); continue; }
    const r = zrokRun(bin, ['create', 'name', name]);
    if (r.status === 0 || zrokOwnsName(bin, name)) {
      fs.mkdirSync(path.dirname(ZROK_NAME_FILE), { recursive: true });
      fs.writeFileSync(ZROK_NAME_FILE, name + '\n');
      return name;
    }
    console.log('  ✗ ' + (/already exists|conflict|409/i.test(r.out) ? `Numele „${name}” e deja luat. Alege altul.` : 'Nu am putut rezerva numele: ' + lastLines(r.out, 1)));
    if (!process.stdin.isTTY && r.status === 1) break; // zrok.io indisponibil: nu insistăm
  }
  return null;
}
function zrokOwnsName(bin, name) {
  const { status, out } = zrokRun(bin, ['list', 'names', '--json'], 30000);
  if (status !== 0) return false;
  try { return JSON.stringify(JSON.parse(out.slice(out.indexOf('[')))).includes(`"name":"${name}"`); } catch { return false; }
}

// pornește partajarea; reușește când zrok tipărește adresa publică
function zrokShareOnce(bin, name) {
  return new Promise((resolve, reject) => {
    const t = spawn(bin, ['share', 'public', `http://127.0.0.1:${PORT}`, '--headless', '--force-local', '-n', `public:${name}`],
      { stdio: ['ignore', 'pipe', 'pipe'], env: ZROK_ENV, windowsHide: true });
    children.push(t);
    const logStream = fs.createWriteStream(CF_LOG, { flags: 'a' });
    logStream.write(`\n===== ${new Date().toISOString()} zrok ${name} =====\n`);
    let done = false, tail = '';
    const finish = (err, val) => { if (done) return; done = true; clearTimeout(timer); if (err) { t.retired = true; try { t.kill(); } catch {} reject(err); } else resolve(val); };
    const timer = setTimeout(() => finish(Object.assign(new Error('zrok nu a pornit linkul în 45 de secunde.'), { code: 1, tail })), 45000);
    const onData = d => {
      const s = noAnsi(d);
      // fiecare cerere a elevilor apare ca „ip -> GET /cale”: nu umplem jurnalul cu ele
      const keep = s.split('\n').filter(l => l && !/ -> [A-Z]+ \//.test(l)).join('\n');
      if (keep) logStream.write(keep + '\n');
      if (done) return;
      tail = (tail + s).slice(-4000);
      // zrok scrie „...following endpoints:\n NUME.shares.zrok.io” ca text simplu sau ca JSON (cu \n scris ca text), cu sau fără https://
      const m = tail.match(/following endpoints:(?:\\n|\s)+(https?:\/\/)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)/i);
      if (m) finish(null, { url: 'https://' + m[2].toLowerCase(), t });
    };
    t.stdout.on('data', onData);
    t.stderr.on('data', onData);
    t.on('error', e => finish(Object.assign(e, { code: 1, tail })));
    t.on('exit', code => { logStream.end(); if (!done) finish(Object.assign(new Error('zrok s-a oprit (cod ' + code + ').'), { code, tail })); });
  });
}

// cu reparațiile obișnuite: numele încă ținut de o pornire veche (fereastră închisă brusc) sau nerezervat încă
async function zrokShare(bin, name) {
  for (let i = 0; ; i++) {
    try { return await zrokShareOnce(bin, name); } catch (e) {
      const tail = noAnsi(e.tail);
      if (i < 2 && /is in use by share/i.test(tail)) {
        const tok = (tail.match(/in use by share '([^']+)'/) || [])[1];
        console.log('   ↻ linkul era încă ținut de o pornire anterioară; îl eliberez...');
        zrokRun(bin, ['delete', 'share', tok || `public:${name}`], 30000);
        continue;
      }
      if (i < 2 && /not found in namespace/i.test(tail)) { zrokRun(bin, ['create', 'name', name]); continue; }
      e.reason = /does not own/i.test(tail) ? `numele „${name}” aparține altui cont zrok (șterge data${path.sep}zrok-name.txt ca să alegi altul)`
        : (lastLines(zrokText(tail).replace(/^.*-> [A-Z]+ \/.*$/gm, ''), 2) || e.message);
      throw e;
    }
  }
}

// dacă legătura cade (internet întrerupt, zrok.io repornit), o refacem cu ACELAȘI link; elevii se reconectează singuri
let zrokStopping = false, zrokActive = null;
function zrokKeepAlive(bin, name, t) {
  t.on('exit', async () => {
    if (zrokStopping || t.retired) return;
    console.log('\n⚠️  Legătura zrok s-a întrerupt. O refac (linkul rămâne același)...');
    const waits = [2, 5, 10, 20, 30];
    for (let i = 0; !zrokStopping; i++) {
      await sleep(waits[Math.min(i, waits.length - 1)] * 1000);
      if (zrokStopping) return;
      try {
        const res = await zrokShare(bin, name);
        console.log('✅ Linkul funcționează din nou.');
        return zrokKeepAlive(bin, name, res.t);
      } catch (e) {
        if (e.code === 2) { console.log(`❌ zrok refuză linkul: ${e.reason}\n   Elevii din aceeași rețea pot folosi în continuare linkul de rezervă.`); return; }
        if (i === 0 || i % 10 === 9) console.log('   … încă încerc (verifică internetul).');
      }
    }
  });
}

// ---------- server ----------
function ping(port) {
  return new Promise(resolve => {
    const req = http.get({ host: '127.0.0.1', port, path: '/student.html', timeout: 1500 }, res => { res.resume(); resolve(true); });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}

async function startServer(password) {
  if (await ping(PORT)) fail(`Pe portul ${PORT} rulează deja un server (probabil QuizMaster pornit în altă fereastră).\nÎnchide-l și rulează din nou.`);
  const out = fs.openSync(LOG, 'w');
  const srv = spawn(process.execPath, ['server.js'], {
    cwd: ROOT, stdio: ['ignore', out, out, 'ipc'], // prin „ipc” serverul ne spune portul pe care a pornit
    env: { ...process.env, TEACHER_PASSWORD: password, PORT }
  });
  children.push(srv);
  let exited = false, listening = false;
  srv.on('message', m => {
    if (m?.type !== 'listening') return;
    if (String(m.port) !== PORT) console.log(`⚠️  Portul ${PORT} nu era disponibil (blocat de Windows sau ocupat). Am pornit pe portul ${m.port}.`);
    PORT = String(m.port); listening = true;
  });
  srv.on('exit', code => {
    exited = true;
    if (code) { let why = ''; try { why = lastLines(fs.readFileSync(LOG, 'utf8'), 3); } catch {} console.error(`\n❌ Serverul s-a oprit (cod ${code}).${why ? '\n' + why : ''}\nDetalii în ${LOG}`); }
    process.exit(code || 0);
  });
  for (let i = 0; i < 60; i++) {
    if (exited) return;
    if (listening && await ping(PORT)) return;
    await sleep(500);
  }
  fail('Serverul nu a pornit în 30 de secunde. Vezi ' + LOG);
}

// ---------- tunel ----------
// Reușește doar când avem și adresa, și confirmarea că tunelul s-a înregistrat la Cloudflare.
function startTunnel(bin, protocol) {
  return new Promise((resolve, reject) => {
    const t = spawn(bin, ['tunnel', '--url', `http://127.0.0.1:${PORT}`, '--protocol', protocol, '--no-autoupdate'], { stdio: ['ignore', 'pipe', 'pipe'] });
    children.push(t);
    const logStream = fs.createWriteStream(CF_LOG, { flags: 'a' });
    logStream.write(`\n===== ${new Date().toISOString()} protocol=${protocol} =====\n`);
    let done = false, url = null, tail = '';
    const finish = (err, val) => {
      if (done) return;
      done = true; clearTimeout(timer);
      if (err) { t.retired = true; try { t.kill(); } catch {} reject(err); } else resolve(val);
    };
    const timer = setTimeout(() => finish(new Error('Tunelul nu s-a conectat la Cloudflare în 40 de secunde.')), 40000);
    const onData = d => {
      const s = d.toString();
      logStream.write(s);
      tail = (tail + s).slice(-4000);
      if (done) return;
      if (!url) {
        for (const m of tail.matchAll(/https:\/\/([a-z0-9-]+)\.trycloudflare\.com/g)) {
          if (m[1] !== 'api') { url = m[0]; break; }
        }
      }
      if (url && /Registered tunnel connection|Connection [0-9a-f-]+ registered/i.test(tail)) finish(null, { url, t });
    };
    t.stdout.on('data', onData);
    t.stderr.on('data', onData);
    t.on('error', e => finish(e));
    t.on('exit', code => {
      if (!done) finish(new Error('cloudflared s-a oprit (cod ' + code + ').'));
      else if (!t.retired) { console.error('\n⚠️  Tunelul s-a oprit. Linkul public nu mai funcționează. Rulează din nou scriptul.'); process.exit(1); }
    });
    t.tail = () => tail;
  });
}

function lastLines(text, n) { return text.split(/\r?\n/).filter(Boolean).slice(-n).join('\n'); }
const retire = t => { t.retired = true; try { t.kill(); } catch {} };

// ---------- mai multe tuneluri în paralel ----------
// Serviciul gratuit trycloudflare publică uneori adresa unui link după minute întregi (sau deloc). De aceea pornim
// deodată două tuneluri (http2 și quic, deci merge și dacă rețeaua blochează unul dintre ele) și îl păstrăm pe primul
// a cărui adresă apare în DNS; celelalte se închid. Dacă niciunul nu e gata în 30 s, mai pornim unul (cel mult 4).
function raceTunnels(bin) {
  const MAX = 4, EXTRA_AFTER = 30000, PUBLISH_MS = 75000;
  return new Promise(resolve => {
    let started = 0, pending = 0, winner = null, okProto = null;
    const live = new Set(), extra = [];
    const finish = r => {
      if (winner) return;
      winner = r || { res: null, connected: !!okProto };
      extra.forEach(clearTimeout);
      for (const x of live) if (!r || x !== r.res) retire(x.t);
      resolve(winner);
    };
    const settle = () => { if (!winner && pending === 0 && started >= MAX) finish(null); };
    const launch = proto => {
      if (winner || started >= MAX) return;
      const n = ++started; pending++;
      console.log(`🌐 Creez linkul public #${n} (protocol ${proto})...`);
      startTunnel(bin, proto).then(async res => {
        if (winner) { pending--; return retire(res.t); }
        okProto = okProto || proto;
        res.host = new URL(res.url).hostname; live.add(res);
        console.log(`   ✓ tunelul #${n} s-a conectat; aștept ca adresa lui să apară în DNS...`);
        const pub = await waitPublished(res.host, PUBLISH_MS);
        pending--; live.delete(res);
        if (winner) return retire(res.t);
        if (pub.ok || pub.unknown) return finish({ res, pub, n }); // „unknown” = rețeaua nu ne lasă să verificăm: îl folosim
        console.log(`   ✗ Cloudflare nu a publicat adresa linkului #${n}.`);
        retire(res.t);
        launch(okProto);
        settle();
      }).catch(e => {
        pending--;
        console.log(`   ✗ tunelul #${n} (${proto}) nu s-a conectat: ${e.message}`);
        if (!winner && !okProto && pending === 0) { // ambele protocoale au eșuat la conectare: rețeaua blochează Cloudflare
          if (started >= 2) return finish(null);
        }
        settle();
      });
    };
    launch('http2'); launch('quic');
    extra.push(setTimeout(() => { if (!winner && okProto) launch(okProto); }, EXTRA_AFTER)); // Cloudflare întârzie: încă un link
    extra.push(setTimeout(() => { if (!winner && okProto) launch(okProto); }, EXTRA_AFTER * 2));
  });
}

// ---------- verificarea linkului public ----------
// Numele nou apare în DNS după câteva secunde. Un DNS obișnuit (al rețelei, al furnizorului) întrebat prea
// devreme ține minte „nu există” chiar și 30 de minute, iar linkul pare stricat. De aceea:
//  1) întrebăm serverele DNS ale Cloudflare care răspund de trycloudflare.com – ele nu țin minte răspunsuri vechi;
//     dacă rețeaua le blochează, întrebăm rar un DNS public prin HTTPS (port 443);
//  2) abia când adresa există sigur, întrebăm DNS-ul calculatorului (care primește deci direct răspunsul bun);
//  3) dacă Cloudflare nu publică adresa deloc, cerem un link nou (problemă temporară a serviciului gratuit).
let authRes; // undefined = necunoscut, null = indisponibil
async function authResolver() {
  if (authRes !== undefined) return authRes;
  authRes = null;
  try {
    const ns = await dns.promises.resolveNs('trycloudflare.com');
    const ips = (await Promise.all(ns.slice(0, 3).map(n => dns.promises.resolve4(n).catch(() => [])))).flat();
    if (ips.length) { const r = new dns.promises.Resolver({ timeout: 2500, tries: 1 }); r.setServers(ips.slice(0, 4)); authRes = r; }
  } catch {}
  return authRes;
}
async function dohA(host, google) { // DNS prin HTTPS; null = nu am putut întreba
  const url = google ? `https://dns.google/resolve?name=${host}&type=A` : `https://cloudflare-dns.com/dns-query?name=${host}&type=A`;
  try {
    const j = await (await fetch(url, { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(5000) })).json();
    return (j.Answer || []).filter(a => a.type === 1).map(a => a.data);
  } catch { return null; }
}
const NOT_YET = new Set(['ENOTFOUND', 'ENODATA', 'NXDOMAIN']);
async function waitPublished(host, maxMs = 60000) {
  const t0 = Date.now(), dohAt = [20000, 38000, 56000];
  let di = 0, asked = false;
  await sleep(3000);
  while (Date.now() - t0 < maxMs) {
    const auth = await authResolver();
    if (auth) {
      try { const ips = await auth.resolve4(host); asked = true; if (ips.length) return { ok: true, ips }; }
      catch (e) { if (NOT_YET.has(e.code)) asked = true; else authRes = null; } // blocat de rețea → trecem pe HTTPS
    } else if (di < dohAt.length && Date.now() - t0 >= dohAt[di]) {
      const ips = await dohA(host, di++ % 2 === 1);
      if (ips) { asked = true; if (ips.length) return { ok: true, ips }; }
    }
    await sleep(auth ? 2500 : 1000);
  }
  return { ok: false, unknown: !asked };
}
// linkul chiar răspunde? (prin Cloudflare, fără DNS-ul calculatorului)
function edgeOk(host, ip) {
  return new Promise(res => {
    const req = https.request({ host: ip, servername: host, path: '/student.html', headers: { Host: host }, timeout: 8000 }, r => { r.resume(); res(r.statusCode < 500); });
    req.on('error', () => res(false));
    req.on('timeout', () => { req.destroy(); res(false); });
    req.end();
  });
}
// DNS-ul calculatorului; pe Windows golim o dată memoria DNS (ipconfig /flushdns nu cere drepturi de administrator)
async function waitLocal(host, ms) {
  const t0 = Date.now();
  let flushed = false;
  while (Date.now() - t0 < ms) {
    try { await dns.promises.lookup(host); return true; } catch {}
    if (isWin && !flushed) { flushed = true; try { spawnSync('ipconfig', ['/flushdns'], { stdio: 'ignore', timeout: 5000 }); } catch {} }
    await sleep(3000);
  }
  return false;
}

function lanIps() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) for (const i of list || []) if (i.family === 'IPv4' && !i.internal) out.push(i.address);
  return out.sort((a, b) => (b.startsWith('192.168.') - a.startsWith('192.168.')) || (b.startsWith('10.') - a.startsWith('10.')));
}

function openBrowser(url) {
  try {
    if (isWin) spawn('cmd', ['/c', 'start', '', url], { stdio: 'ignore', detached: true }).unref();
    else spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  } catch {}
}

function lanMode(password, why) {
  const ips = lanIps();
  const line = '='.repeat(62);
  console.log(`\n${line}`);
  console.log('  🎓  QuizMaster pornit pentru REȚEAUA LOCALĂ (clasă)');
  console.log(line);
  if (why) console.log(`\n  ℹ️  ${why}`);
  if (ips.length) {
    console.log('\n  👨‍🎓 Link pentru ELEVI (același Wi-Fi / aceeași rețea):');
    ips.forEach(ip => console.log(`      http://${ip}:${PORT}/student.html`));
    console.log(`\n  📚 Pagina PROFESORULUI:\n      http://${ips[0]}:${PORT}/teacher.html`);
  } else {
    console.log('\n  Nu am găsit o adresă de rețea. Verifică conexiunea Wi-Fi / cablul.');
    console.log(`\n  📚 Pagina PROFESORULUI:\n      http://localhost:${PORT}/teacher.html`);
  }
  console.log(`      Parola: ${password}   (salvată în teacher-password.txt)`);
  console.log('\n  Dacă elevii nu pot deschide linkul: permite „Node.js” în Windows Firewall');
  console.log('  (rețele private) și verifică ca toți să fie în aceeași rețea.');
  console.log('  Ține fereastra deschisă cât ține testul. Oprire: CTRL+C.');
  console.log(`\n${line}\n`);
  // se deschide prin adresa de rețea, ca „Copiază URL” să dea linkul care merge pentru elevi
  openBrowser(ips.length ? `http://${ips[0]}:${PORT}/teacher.html` : `http://localhost:${PORT}/teacher.html`);
}

async function zrokMode(password) {
  const bin = await findZrok();
  const ready = bin && await zrokSetup(bin);
  const name = ready && await zrokName(bin);

  console.log('🚀 Pornesc QuizMaster...');
  await startServer(password);
  if (!bin) return lanMode(password, 'Nu am putut obține „zrok”, deci nu există link public.');
  if (!ready) return lanMode(password, 'zrok nu este încă legat de un cont pe acest calculator. Pornește din nou „Online zrok” într-o fereastră și lipește tokenul de pe myzrok.io.');
  if (!name) return lanMode(password, 'Nu am putut rezerva numele linkului zrok (verifică internetul și încearcă din nou).');

  try { fs.writeFileSync(CF_LOG, ''); } catch {}
  console.log(`🌐 Pornesc linkul zrok „${name}”...`);
  let res;
  try { res = await zrokShare(bin, name); } catch (e) {
    return lanMode(password, `Linkul zrok nu a pornit: ${e.reason || e.message}\n      Detalii în ${CF_LOG}. Până atunci poți folosi rețeaua locală.`);
  }
  zrokActive = { bin, name };
  zrokKeepAlive(bin, name, res.t);
  const base = res.url, ips = lanIps();

  const line = '='.repeat(62);
  console.log(`\n${line}`);
  console.log('  🎓  QuizMaster este ONLINE (zrok)');
  console.log(line);
  console.log(`\n  👨‍🎓 Link pentru ELEVI:\n      ${base}/student.html`);
  console.log(`\n  📚 Pagina PROFESORULUI:\n      ${base}/teacher.html`);
  console.log(`      Parola: ${password}   (salvată în teacher-password.txt)`);
  console.log(`\n  ℹ️  Creează sesiunea din pagina profesorului și apasă „Copiază URL”:`);
  console.log(`      linkul copiat conține deja codul sesiunii.`);
  if (ips.length) console.log(`\n  🏫 Rezervă, în aceeași rețea (merge și fără internet):\n      http://${ips[0]}:${PORT}/student.html`);
  console.log(`\n  ✅ Linkul rămâne ACELAȘI la fiecare pornire. Dacă internetul cade, se reface singur.`);
  console.log(`  ℹ️  La prima intrare (o dată pe săptămână) zrok arată o pagină de avertizare:`);
  console.log(`      elevii apasă butonul de continuare. Dispare dacă adaugi un card în contul`);
  console.log(`      myzrok.io (planul rămâne gratuit).`);
  console.log(`  Ține fereastra deschisă cât ține testul. Oprire: butonul „Oprește aplicația”, CTRL+C sau închide fereastra.`);
  console.log(`\n${line}\n`);
  // pagina profesorului se deschide prin linkul public, ca „Copiază URL” să dea linkul bun
  openBrowser(`${base}/teacher.html`);
}

(async () => {
  const major = parseInt(process.versions.node, 10);
  if (major < 22) fail('Ai nevoie de Node.js 22 sau mai nou (https://nodejs.org).');
  if (!fs.existsSync(path.join(ROOT, 'node_modules', 'express'))) {
    console.log('📦 Instalez dependențele (o singură dată)...');
    const r = spawnSync('npm install', { cwd: ROOT, stdio: 'inherit', shell: true });
    if (r.status !== 0) fail('npm install a eșuat.');
  }

  const password = teacherPassword();
  const localOnly = process.argv.includes('--local');   // doar rețeaua locală, fără tunel
  if (!localOnly && process.argv.includes('--zrok')) return zrokMode(password);
  const bin = localOnly ? null : await findCloudflared();

  console.log('🚀 Pornesc QuizMaster...');
  await startServer(password);

  if (localOnly) return lanMode(password, null);

  if (!bin) return lanMode(password, 'Nu am putut obține „cloudflared”, deci nu există link public.');

  try { fs.writeFileSync(CF_LOG, ''); } catch {}
  console.log('⏳ Pornesc mai multe linkuri deodată și îl păstrez pe primul gata (de obicei 5–30 de secunde, nu închide fereastra)...');
  const race = await raceTunnels(bin);
  const { res, pub } = race;

  if (!res && !race.connected) {
    let lastTail = ''; try { lastTail = lastLines(fs.readFileSync(CF_LOG, 'utf8'), 8); } catch {}
    console.log('\n⚠️  Tunelul nu s-a putut conecta la Cloudflare. Rețeaua, firewallul sau antivirusul blochează probabil');
    console.log('   conexiunea (port 7844). Ultimele mesaje (complet în online-tunnel.log):\n');
    console.log(lastTail.split('\n').map(l => '   | ' + l).join('\n'));
    return lanMode(password, 'Linkul public nu este disponibil; poți folosi rețeaua locală.');
  }
  if (!res) return lanMode(password, 'Cloudflare nu publică acum linkuri noi (problemă temporară a serviciului gratuit trycloudflare). Încearcă din nou peste câteva minute; până atunci poți folosi rețeaua locală.');
  console.log(`✅ Linkul #${race.n} e gata${pub.ok ? '' : ' (rețeaua nu m-a lăsat să-l verific în DNS)'}; celelalte s-au închis.`);
  const host = res.host;

  const base = res.url;
  const edge = pub.ok ? await edgeOk(host, pub.ips[0]) : null;
  const local = await waitLocal(host, pub.ok ? 40000 : 30000);
  const ips = lanIps();

  const line = '='.repeat(62);
  console.log(`\n${line}`);
  console.log('  🎓  QuizMaster este ONLINE');
  console.log(line);
  console.log(`\n  👨‍🎓 Link pentru ELEVI:\n      ${base}/student.html`);
  console.log(`\n  📚 Pagina PROFESORULUI:\n      ${base}/teacher.html`);
  console.log(`      Parola: ${password}   (salvată în teacher-password.txt)`);
  console.log(`\n  ℹ️  Creează sesiunea din pagina profesorului și apasă „Copiază URL”:`);
  console.log(`      linkul copiat conține deja codul sesiunii.`);
  if (ips.length) console.log(`\n  🏫 Rezervă, în aceeași rețea (merge și fără internet):\n      http://${ips[0]}:${PORT}/student.html`);
  console.log(`\n  ⚠️  Linkul se schimbă la fiecare pornire. Ține fereastra deschisă`);
  console.log(`      cât ține testul. Oprire: butonul „Oprește aplicația”, CTRL+C sau închide fereastra.`);
  console.log(`\n${line}\n`);

  if (local) {
    if (edge === false) console.log('⚠️  Adresa există, dar Cloudflare nu a răspuns încă prin ea. Dacă pagina nu se deschide, reîncarc-o peste un minut.\n');
    // pagina profesorului se deschide prin linkul public, ca „Copiază URL” să dea linkul bun
    openBrowser(`${base}/teacher.html`);
  } else if (pub.ok) {
    console.log(edge ? '✅ Linkul funcționează (verificat prin Cloudflare), dar DNS-ul acestui calculator sau al rețelei nu îl găsește încă.'
      : '⚠️  Adresa e publicată, dar DNS-ul acestui calculator sau al rețelei nu o găsește încă.');
    console.log('    1) Așteaptă un minut și reîncarcă pagina (CTRL+F5).');
    console.log('    2) Dacă tot nu merge: setează DNS-ul calculatorului pe 1.1.1.1 și 8.8.8.8.');
    console.log('    Elevii pot încerca de pe telefon cu date mobile sau linkul de rezervă din aceeași rețea.\n');
  } else {
    console.log('⚠️  Tunelul e conectat, dar rețeaua nu m-a lăsat să verific adresa în DNS.');
    console.log('    Încearcă linkul într-un minut (CTRL+F5) sau de pe telefon cu date mobile; altfel folosește linkul de rezervă.\n');
  }
})().catch(e => fail(e.stack || String(e)));
