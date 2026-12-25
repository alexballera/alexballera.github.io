// Escanea secretos antes de commitear o subir. Lo invocan los hooks pre-commit y pre-push
// (los de .githooks/ que instala el arnés, o los del proyecto); no depende de que la
// persona tenga nada instalado:
//
//   node scripts/commit-guard/commit-scan.mjs staged        (lo que se va a commitear)
//   node scripts/commit-guard/commit-scan.mjs push <remoto> (los commits nuevos; lee de stdin
//                                                las referencias que git pasa a pre-push)
//
// Solo se escanean las líneas agregadas (así un commit que quita una credencial pasa),
// incluidas las que introduce un merge al resolver conflictos. Usa `gitleaks` local si
// existe y, si no, Docker con una imagen fija. Sin ninguna de las dos, o si la
// herramienta no responde a tiempo, avisa y deja continuar. Si git no puede leer el
// diff, se rechaza: no se deja pasar sin escanear.
import { spawnSync } from 'node:child_process';
import console from 'node:console';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

import { scannerStatus } from './find-gitleaks.mjs';

const IMAGE = 'zricethezav/gitleaks:v8.30.1';
const CONFIG = '.gitleaks.toml';
const LEAKS_EXIT_CODE = '2';
const MAX_BUFFER = 512 * 1024 * 1024;
const LOCAL_TIMEOUT_MS = 60_000;
// Incluye la descarga de la imagen la primera vez.
const DOCKER_TIMEOUT_MS = 180_000;
const ZERO_SHA = /^0+$/;

// Sin escáner el commit sigue (se avisa); el aviso trae las opciones concretas de la máquina.
function missingScannerHelp() {
  return [
    'No se escaneó: no hay gitleaks ni Docker disponible.',
    ...scannerStatus().advice.map(line => `- ${line}`),
    'Vuelve a intentarlo antes de subir.',
  ].join('\n');
}

function run(command, args, options = {}) {
  return spawnSync(command, args, {
    encoding: 'utf8',
    maxBuffer: MAX_BUFFER,
    ...options,
  });
}

// Un fallo de git no es "nada que escanear": se rechaza en lugar de dejar pasar.
function git(args) {
  const result = run('git', args);
  if (result.status !== 0) {
    throw new Error(
      `git ${args[0]} falló (${result.status ?? result.error?.code})`,
    );
  }
  return result.stdout;
}

// Marca de inicio de cada commit en la salida de `git log`; lleva sus padres.
const COMMIT_MARK = '\u0001';

// Líneas agregadas de un diff, sin el marcador. Un diff normal marca con una columna
// ("+"); uno combinado (`--cc`, merges) con una por padre, y una línea es del propio
// merge solo si lleva "+" en todas (las demás ya estaban en un padre y se escanean con
// su propio commit). Se quita exactamente ese marcador: el resto de la línea, incluido
// un "+" inicial que sea parte del valor, no se toca. Las cabeceras de archivo ("+++ ")
// se saltan por posición y no por su contenido.
function addedLines(output) {
  const added = [];
  let columns = 1;
  let inHeader = false;
  for (const line of output.split('\n')) {
    if (line.startsWith(COMMIT_MARK)) {
      columns = Math.max(
        1,
        line.slice(1).trim().split(/\s+/).filter(Boolean).length,
      );
      inHeader = false;
    } else if (line.startsWith('diff ')) {
      inHeader = true;
    } else if (inHeader) {
      if (line.startsWith('@@')) inHeader = false;
    } else if (line.slice(0, columns) === '+'.repeat(columns)) {
      added.push(line.slice(columns));
    }
  }
  return added.join('\n');
}

function scan(content) {
  const common = ['stdin', '--redact', '--no-banner'];
  const exit = ['--exit-code', LEAKS_EXIT_CODE];
  const hasConfig = fs.existsSync(CONFIG);

  // Un gitleaks recién instalado puede no estar en el PATH de esta terminal: se usa su ruta.
  const tool = scannerStatus();
  if (tool.tool === 'gitleaks') {
    const config = hasConfig ? ['-c', CONFIG] : [];
    return run(tool.gitleaks.path, [...common, ...exit, ...config], {
      input: content,
      timeout: LOCAL_TIMEOUT_MS,
    });
  }
  if (tool.tool !== 'docker') return null;

  const mount = hasConfig
    ? ['-v', `${path.resolve(CONFIG)}:/config/${CONFIG}:ro`]
    : [];
  const config = hasConfig ? ['-c', `/config/${CONFIG}`] : [];
  return run(
    'docker',
    ['run', '-i', '--rm', ...mount, IMAGE, ...common, ...exit, ...config],
    { input: content, timeout: DOCKER_TIMEOUT_MS },
  );
}

function report(result, what) {
  if (result === null) {
    console.warn(missingScannerHelp());
    return 0;
  }
  if (result.status === 0) return 0;

  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim();
  if (String(result.status) === LEAKS_EXIT_CODE) {
    console.error(output);
    console.error(
      `\nSe detectaron posibles secretos en ${what}. No se continúa.\n` +
        'Quita el valor y léelo de una variable de entorno o de un gestor de secretos.\n' +
        'Si ya lo subiste a algún lado, rota la credencial.',
    );
    return 1;
  }
  const reason = result.status ?? result.error?.code ?? 'sin respuesta';
  console.warn(
    `El escaneo de secretos no pudo ejecutarse (${reason}); se continúa.`,
  );
  if (output) console.warn(output.split('\n').slice(-3).join('\n'));
  return 0;
}

function scanStaged() {
  const diff = git([
    'diff',
    '--cached',
    '-U0',
    '--no-color',
    '--diff-filter=d',
  ]);
  const content = addedLines(diff);
  if (!content.trim()) return 0;
  return report(scan(content), 'lo que vas a commitear');
}

// Los commits nuevos de cada referencia que se sube: los que el remoto aún no tiene.
// Si el remoto no tiene referencias locales (por ejemplo, uno recién agregado) se usan
// las de todos los remotos, para no escanear todo el historial.
function pushRanges(lines, remote) {
  const tracked =
    remote &&
    git(['for-each-ref', '--count=1', `refs/remotes/${remote}/`]).trim() !== '';
  const remotes = tracked ? `--remotes=${remote}` : '--remotes';
  const ranges = [];
  for (const line of lines) {
    const [, localSha, , remoteSha] = line.trim().split(/\s+/);
    if (!localSha || ZERO_SHA.test(localSha)) continue;
    const known =
      remoteSha &&
      !ZERO_SHA.test(remoteSha) &&
      run('git', ['cat-file', '-e', remoteSha]).status === 0;
    ranges.push([localSha, '--not', ...(known ? [remoteSha] : []), remotes]);
  }
  return ranges;
}

function scanPush(remote) {
  const lines = fs.readFileSync(0, 'utf8').split('\n').filter(Boolean);
  let status = 0;
  for (const range of pushRanges(lines, remote)) {
    if (!git(['rev-list', '--max-count=1', ...range]).trim()) continue;
    const diff = git([
      'log',
      '-p',
      '--cc',
      '-U0',
      '--no-color',
      `--format=${COMMIT_MARK}%P`,
      ...range,
    ]);
    const content = addedLines(diff);
    if (!content.trim()) continue;
    status = Math.max(
      status,
      report(scan(content), 'los commits que vas a subir'),
    );
  }
  return status;
}

try {
  const mode = process.argv[2]?.trim();
  if (mode === 'staged') process.exitCode = scanStaged();
  else if (mode === 'push') {
    process.exitCode = scanPush(process.argv[3]?.trim());
  } else {
    console.error(
      'Uso: node scripts/commit-guard/commit-scan.mjs <staged|push [remoto]>',
    );
    process.exitCode = 2;
  }
} catch (error) {
  console.error(
    `No se pudo leer lo que se va a escanear: ${error.message}. No se continúa.`,
  );
  process.exitCode = 1;
}
