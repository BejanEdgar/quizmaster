// Proces izolat care execută UN SINGUR program Python (Pyodide / WebAssembly), apoi este oprit.
// Pornit de lib/pyrunner.js cu modelul de permisiuni Node: fără acces la fișiere, fără procese noi.
import fs from 'node:fs';
// Pyodide citește constantele fs prin process.binding, blocat de modelul de permisiuni
process.binding = name => (name === 'constants' ? { fs: fs.constants, os: {} } : {});

const HARNESS = `
def _qm_run(src, stdin_text):
    import sys, io, builtins, random, json, traceback
    random.seed(0)
    lines = stdin_text.split('\\n') if stdin_text else []
    shown, plain, size = [], [], [0]

    def add(text, compared=True):
        size[0] += len(text)
        if size[0] > 20000:
            raise RuntimeError('Programul afiseaza prea mult text (posibil ciclu infinit).')
        shown.append(text)
        if compared:
            plain.append(text)

    class Out(io.TextIOBase):
        def write(self, text):
            add(str(text))
            return len(text)

    def qm_input(prompt=''):
        add(str(prompt), False)
        if not lines:
            raise EOFError('input(): nu mai exista date de intrare pentru aceasta intrebare')
        value = lines.pop(0)
        add(value + '\\n', False)
        return value

    error = None
    old_out, old_err = sys.stdout, sys.stderr
    sys.stdout = sys.stderr = Out()
    builtins.input = qm_input
    try:
        exec(compile(src, 'main.py', 'exec'), {'__name__': '__main__'})
    except SystemExit:
        pass
    except SyntaxError as e:
        error = 'Linia %s: %s: %s' % (e.lineno, type(e).__name__, e.msg)
    except BaseException as e:
        frames = [f for f in traceback.extract_tb(e.__traceback__) if f.filename == 'main.py']
        where = 'Linia %s: ' % frames[-1].lineno if frames else ''
        error = where + '%s: %s' % (type(e).__name__, str(e)[:500])
    finally:
        sys.stdout, sys.stderr = old_out, old_err
    return json.dumps({'display': ''.join(shown), 'out': ''.join(plain), 'error': error})
`;

const { loadPyodide } = await import('pyodide');
const send = process.send.bind(process);
// indexURL explicit: altfel Pyodide ghicește greșit calea când folderul conține paranteze
const options = () => ({ indexURL: boot.dir, jsglobals: Object.create(null), env: { PYTHONHASHSEED: '0', HOME: '/home/pyodide' } });
process.on('disconnect', () => process.exit(0));

// prima comandă: fie construiește o „fotografie” a interpretorului (pornire de ~10 ori mai rapidă), fie pornește
const boot = await new Promise(resolve => { process.once('message', resolve); send({ hello: true }); });

if (boot.make) {
  const base = await loadPyodide({ ...options(), _makeSnapshot: true });
  base.runPython('import sys, io, builtins, random, json, traceback');
  send({ snapshot: base.makeMemorySnapshot() }, () => process.exit(0));
} else {
  const py = await loadPyodide(boot.snapshot ? { ...options(), _loadSnapshot: boot.snapshot } : options());
  py.setStdout({ batched: () => {} });
  py.setStderr({ batched: () => {} });
  py.runPython(HARNESS);
  const run = py.globals.get('_qm_run');

  process.once('message', ({ code, stdin }) => {
    let result;
    try { result = JSON.parse(run(String(code), String(stdin || ''))); }
    catch { result = { display: '', out: '', error: 'Codul folosește o operație care nu este permisă.' }; }
    send({ result }, () => process.exit(0));
  });
  send({ ready: true });
}
