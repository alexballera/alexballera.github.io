// Chequeo único del loop SDD + TDD: un solo veredicto para la vuelta (`task`) y
// para el cierre del cambio (`full`).
//
// Es código local porque compone las herramientas de verificación del monolito
// (Prettier, ESLint, TypeScript, Jest y el build); no contiene lógica de dominio.

import { spawnSync } from 'node:child_process';
import console from 'node:console';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { parseArgs, stripVTControlCharacters } from 'node:util';

import { loadConfig } from './config.mjs';
import { baseRefProblem, git, gitList } from './exec.mjs';

// Las rutas se interpolan en comandos de shell (yarn es un .cmd en Windows): solo
// se aceptan caracteres sin significado para el shell, más `[` y `]` (rutas
// dinámicas como `[tag].astro`), que `sh` expandiría como comodín y por eso
// `shellArgs` entrecomilla. Entre comillas dobles no hay nada que interpretar: el
// conjunto excluye `$`, comillas, acento grave, `\`, `%`, `!` y `^`.
const SAFE_PATH = /^[\w@./[\]-]+$/;
const GLOB_CHARS = /[[\]]/;
const SAFE_REF = /^[\w./-]+$/;
const LINTABLE = /\.[cm]?[jt]sx?$/;
// El tooling del proyecto (`scripts/`) se prueba con `node --test`, en JavaScript
// de módulos o CommonJS; cada archivo con su prueba de la misma extensión.
const TOOLING = /^scripts\/.*\.[cm]?js$/;
export const TOOLING_TEST = /^scripts\/.*\.test\.[cm]?js$/;
const TOOLING_ALL = 'node --test "scripts/**/*.test.{js,mjs,cjs}"';
const OUTPUT_LIMIT = 6000;
const MAX_BUFFER = 64 * 1024 * 1024;
// Copias de la versión base de los archivos, para saber si ya incumplían el
// formato. Queda en una carpeta ignorada por git y se elimina al terminar.
const SNAPSHOT_DIR = '.cache/agent-loop/base';

export function isSafePath(file) {
  return SAFE_PATH.test(file);
}

// Une rutas ya validadas para un comando de shell; solo entrecomilla las que
// llevan corchetes, para no cambiar los comandos existentes.
export function shellArgs(files) {
  return files
    .map(file => (GLOB_CHARS.test(file) ? `"${file}"` : file))
    .join(' ');
}

// Completa los marcadores de una plantilla de comando de la configuración.
function fill(template, values) {
  return Object.entries(values).reduce(
    (command, [key, value]) => command.replaceAll(`{${key}}`, value),
    template,
  );
}

// La salida del comando de paquetes del proyecto: una línea JSON por paquete con
// `name` y `location`. Sin paquetes fuera de la raíz, el proyecto es un paquete
// único: la raíz (con su nombre si el comando lo informa) contiene todo.
export function parseWorkspaces(output) {
  const all = output
    .split(/\r?\n/)
    .filter(Boolean)
    .map(line => JSON.parse(line))
    .map(({ name, location }) => ({ name: name ?? null, location }));
  const packages = all.filter(workspace => workspace.location !== '.');
  if (packages.length) return packages;
  return [
    { name: all.find(w => w.location === '.')?.name ?? null, location: '.' },
  ];
}

function inWorkspace(file, workspace) {
  return (
    workspace.location === '.' || file.startsWith(`${workspace.location}/`)
  );
}

function relativeTo(file, workspace) {
  return workspace.location === '.'
    ? file
    : file.slice(workspace.location.length + 1);
}

// ESLint se lanza por paquete si `checks.lint` lleva `{workspace}` (la raíz de un
// monorepo no tiene configuración para `scripts/`); sin ese marcador, una vez desde
// la raíz con todos los archivos. El formato pasa por `check.mjs format`, que no
// exige a un archivo heredado lo que ya incumplía en la base. Un chequeo que el
// proyecto no declara se informa como omitido (`skip`) y no se ejecuta.
export function formatAndLintSteps(files, workspaces, base, checks) {
  if (!files.length) return [];
  const steps = [
    checks.format
      ? {
          name: 'formato',
          command:
            `node scripts/agent-loop/check.mjs format --base ${base} ` +
            shellArgs(files),
        }
      : {
          name: 'formato',
          skip: 'el proyecto no declara checks.format',
        },
  ];
  if (!checks.lint.includes('{workspace}')) {
    const lintable = files.filter(file => LINTABLE.test(file));
    if (lintable.length) {
      steps.push({
        name: 'lint',
        command: fill(checks.lint, { files: shellArgs(lintable) }),
      });
    }
    return steps;
  }
  for (const workspace of workspaces) {
    const lintable = files
      .filter(file => inWorkspace(file, workspace) && LINTABLE.test(file))
      .map(file => relativeTo(file, workspace));
    if (!lintable.length) continue;
    if (!workspace.name) {
      steps.push({
        name: 'lint',
        skip:
          'checks.lint usa {workspace} y el paquete raíz no tiene nombre; ' +
          'declara un lint sin {workspace} (por ejemplo `npm run lint -- {files}`)',
      });
      continue;
    }
    steps.push({
      name: `lint:${workspace.name}`,
      command: fill(checks.lint, {
        workspace: workspace.name,
        files: shellArgs(lintable),
      }),
    });
  }
  return steps;
}

function relatedToolingTests(files, exists) {
  const tests = files
    .filter(file => TOOLING.test(file))
    .map(file =>
      TOOLING_TEST.test(file) ? file : file.replace(/\.([cm]?js)$/, '.test.$1'),
    )
    .filter(exists);
  return [...new Set(tests)];
}

const FAILURE_BLOCK = /^\s*● (.+)$/;
const JEST_TIMEOUT = /Exceeded timeout of \d+ ?ms/;
const VITEST_TIMEOUT = /Test timed out in \d+ ?ms/;
const FAIL_LINE = /^\s*FAIL\s+(.+)$/;
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;

// Resuelve la ruta de un archivo de prueba informado por el runner (relativa a la
// raíz o a su paquete). null si no es segura o no existe.
function resolveTestFile(text, { exists, workspaces }) {
  const token = text
    .trim()
    .split(/\s+/)
    .map(part => part.replaceAll('\\', '/'))
    .find(part => TEST_FILE.test(part));
  if (!token || !isSafePath(token)) return null;
  const candidates = [
    token,
    ...workspaces
      .filter(workspace => workspace.location !== '.')
      .map(workspace => `${workspace.location}/${token}`),
  ];
  return candidates.find(candidate => exists(candidate)) ?? null;
}

// Jest: un bloque «● <suite> › <prueba>» por fallo y una línea «FAIL <archivo>»
// por archivo.
function jestTimeoutFiles(lines, blocks, options) {
  const failures = blocks.filter(block => block.title !== 'Console');
  if (!failures.length) return null;
  if (
    failures.some(
      block =>
        block.title === 'Test suite failed to run' ||
        !JEST_TIMEOUT.test(block.body),
    )
  ) {
    return null;
  }
  const files = [];
  for (const line of lines) {
    const fail = line.match(FAIL_LINE);
    if (!fail) continue;
    const parts = fail[1].trim().split(/\s+/);
    // Jest antepone el nombre del proyecto: la ruta es el último archivo de prueba.
    const file = resolveTestFile(
      parts.findLast(part => TEST_FILE.test(part.replaceAll('\\', '/'))) ?? '',
      options,
    );
    if (!file) return null;
    files.push(file);
  }
  return files.length ? [...new Set(files)] : null;
}

// Vitest: un bloque «FAIL <archivo> > <prueba>» por prueba fallida y
// «FAIL <archivo> [ <archivo> ]» por suite que no arrancó.
function vitestTimeoutFiles(lines, options) {
  if (lines.some(line => /Unhandled Errors?/.test(line))) return null;
  const blocks = [];
  for (const line of lines) {
    const fail = line.match(FAIL_LINE);
    if (fail) blocks.push({ title: fail[1].trim(), body: '' });
    else if (blocks.length) blocks.at(-1).body += `${line}\n`;
  }
  if (!blocks.length) return null;
  const files = [];
  for (const block of blocks) {
    if (/\[\s*\S+\s*\]$/.test(block.title)) return null;
    if (!VITEST_TIMEOUT.test(block.body)) return null;
    const file = resolveTestFile(block.title.split(/\s+>\s+/)[0], options);
    if (!file) return null;
    files.push(file);
  }
  return [...new Set(files)];
}

// Bajo carga, Jest y Vitest cortan pruebas lentas por su tope de tiempo (5 s por
// omisión) aunque el código sea correcto. Se reintentan una sola vez, y solo si
// todos los fallos son de ese tipo: una aserción fallida o una suite que no arranca
// nunca se reintenta. Devuelve los archivos a reintentar, o null si no corresponde.
export function timeoutRetryFiles(output, options) {
  const lines = stripVTControlCharacters(String(output ?? '')).split(/\r?\n/);
  const blocks = [];
  for (const line of lines) {
    const header = line.match(FAILURE_BLOCK);
    if (header) blocks.push({ title: header[1].trim(), body: '' });
    else if (blocks.length) blocks.at(-1).body += `${line}\n`;
  }
  return blocks.length
    ? jestTimeoutFiles(lines, blocks, options)
    : vitestTimeoutFiles(lines, options);
}

export function planSteps({
  mode,
  files,
  workspaces,
  exists,
  base = 'HEAD',
  checks,
}) {
  const unsafe = files.filter(file => !isSafePath(file));
  if (unsafe.length) return { steps: [], unsafe };

  const full = mode === 'full';
  const inPackages = files.filter(file =>
    workspaces.some(workspace => inWorkspace(file, workspace)),
  );
  const steps = formatAndLintSteps(files, workspaces, base, checks);

  const types = full ? checks.typesFull : checks.types;
  if (full || files.length) {
    // El type-check incremental corre en cada vuelta con cambios, también si no
    // pertenecen a los paquetes: un cambio de configuración o de tooling puede
    // romper los tipos.
    steps.push(
      types
        ? { name: 'tipos', command: types }
        : {
            name: 'tipos',
            skip: `el proyecto no declara checks.${
              full ? 'typesFull' : 'types'
            }`,
          },
    );
  }

  const tooling = relatedToolingTests(files, exists);
  if (full) {
    steps.push({ name: 'pruebas-tooling', command: TOOLING_ALL });
  } else if (tooling.length) {
    steps.push({
      name: 'pruebas-tooling',
      command: `node --test ${shellArgs(tooling)}`,
    });
  }

  // El tooling de `scripts/` ya lo prueba `node --test`: en un paquete único no se
  // entrega al runner del proyecto.
  const code = inPackages.filter(
    file => LINTABLE.test(file) && !TOOLING.test(file),
  );
  if (code.length) {
    steps.push({
      name: 'pruebas',
      command: fill(checks.testRelated, { files: shellArgs(code) }),
      retry: output => {
        const retryFiles = timeoutRetryFiles(output, { exists, workspaces });
        return retryFiles && `${checks.test} ${shellArgs(retryFiles)}`;
      },
    });
  }

  if (full) steps.push({ name: 'build', command: checks.build });
  if (full && checks.audit) {
    steps.push({ name: 'auditoria', command: checks.audit });
  }
  return { steps, unsafe: [] };
}

// En secuencia y con detención en el primer fallo: la máquina no soporta los
// procesos pesados en paralelo.
export function runSteps(steps, run) {
  const results = [];
  const execute = (name, command) => {
    const started = Date.now();
    const { code, output } = run(command);
    const seconds = Math.round((Date.now() - started) / 1000);
    results.push({ name, command, code, seconds, output });
    return { code, output };
  };
  for (const { name, command, retry, skip } of steps) {
    if (skip) {
      results.push({
        name,
        command: null,
        code: 0,
        seconds: 0,
        output: '',
        skipped: skip,
      });
      continue;
    }
    let { code, output } = execute(name, command);
    const retryCommand = code !== 0 && retry ? retry(output) : null;
    if (retryCommand) {
      ({ code } = execute(`${name}:reintento`, retryCommand));
    }
    if (code !== 0) return { ok: false, failed: name, results };
  }
  return { ok: true, failed: null, results };
}

export function formatVerdict(mode, { ok, failed, results, unsafe = [] }) {
  const lines = results.map(({ name, code, seconds, skipped }) => {
    if (skipped) return `– ${name} omitido: ${skipped}`;
    const line = `${code === 0 ? '✔' : '✖'} ${name} (${seconds} s)`;
    return name.endsWith(':reintento')
      ? `${line} — reintento único de las pruebas cortadas por timeout`
      : line;
  });
  if (!results.length && ok) lines.push('Sin archivos que comprobar.');
  if (unsafe.length) lines.push(`Rutas no admitidas: ${unsafe.join(', ')}`);
  const last = results.at(-1);
  if (failed && last) lines.push(last.output.slice(-OUTPUT_LIMIT).trimEnd());
  const reason = failed ? ` (falló: ${failed})` : '';
  lines.push(`CHEQUEO ${mode}: ${ok ? 'APROBADO' : `RECHAZADO${reason}`}`);
  return lines.join('\n');
}

export function runCheck({
  mode,
  files,
  workspaces,
  exists,
  base,
  checks,
  run,
  log,
}) {
  const { steps, unsafe } = planSteps({
    mode,
    files,
    workspaces,
    exists,
    base,
    checks,
  });
  const result = unsafe.length
    ? { ok: false, failed: 'rutas', results: [], unsafe }
    : runSteps(steps, run);
  log(formatVerdict(mode, result));
  return result;
}

// Regla "no empeorar": un archivo nuevo debe cumplir el formato; uno que ya
// existía solo se exige si su versión base lo cumplía. El repositorio arrastra
// archivos sin formato (fines de línea CRLF) que no corresponde sanear en cada
// cambio que los toca.
export function checkFormat({ files, listDifferent, snapshotBase }) {
  const failing = listDifferent(files);
  if (!failing.length) return { ok: true, failing: [], legacy: [] };

  const snapshots = new Map();
  for (const file of failing) {
    const snapshot = snapshotBase(file);
    if (snapshot) snapshots.set(snapshot, file);
  }
  const legacy = snapshots.size
    ? listDifferent([...snapshots.keys()]).map(snapshot =>
        snapshots.get(snapshot),
      )
    : [];
  const remaining = failing.filter(file => !legacy.includes(file));
  return { ok: remaining.length === 0, failing: remaining, legacy };
}

// Archivos existentes que difieren de la base, más los nuevos sin rastrear.
function changedSince(cwd, base) {
  const tracked = gitList(cwd, [
    'diff',
    '--name-only',
    '-z',
    '--diff-filter=d',
    base,
  ]);
  const untracked = gitList(cwd, [
    'ls-files',
    '--others',
    '--exclude-standard',
    '-z',
  ]);
  return [...new Set([...tracked, ...untracked])].sort();
}

export function shellRun(cwd) {
  return command => {
    const run = spawnSync(command, {
      cwd,
      shell: true,
      encoding: 'utf8',
      maxBuffer: MAX_BUFFER,
    });
    return {
      code: run.status ?? 1,
      output: `${run.stdout ?? ''}${run.stderr ?? ''}`,
    };
  };
}

// El chequeo en un proceso aparte, para quien solo necesita su veredicto. El
// controlador le pasa un entorno sin secretos; sin `env` hereda el del proceso.
export function spawnCheck(cwd, args, env) {
  const run = spawnSync(
    process.execPath,
    ['scripts/agent-loop/check.mjs', ...args],
    { cwd, env, encoding: 'utf8', maxBuffer: MAX_BUFFER },
  );
  return {
    ok: run.status === 0,
    output: `${run.stdout ?? ''}${run.stderr ?? ''}`,
  };
}

export function readWorkspaces(cwd, checks, run = shellRun(cwd)) {
  const { code, output } = run(checks.workspaces);
  if (code !== 0)
    throw new Error(`No se pudieron leer los paquetes: ${output}`);
  return parseWorkspaces(output);
}

function listDifferentWith(cwd, checks) {
  return files => {
    const run = spawnSync(fill(checks.format, { files: shellArgs(files) }), {
      cwd,
      shell: true,
      encoding: 'utf8',
      maxBuffer: MAX_BUFFER,
    });
    const listed = (run.stdout ?? '')
      .split(/\r?\n/)
      .map(line => line.trim().replaceAll('\\', '/'))
      .filter(Boolean);
    // Prettier sale con 1 cuando lista archivos; cualquier otra salida es un
    // fallo de la herramienta y no debe pasar por formato correcto.
    const unexpected = listed.filter(file => !files.includes(file));
    if (![0, 1].includes(run.status) || unexpected.length) {
      throw new Error(`Prettier falló: ${run.stdout ?? ''}${run.stderr ?? ''}`);
    }
    return listed;
  };
}

function snapshotBaseWith(cwd, base) {
  return file => {
    const run = spawnSync('git', ['show', `${base}:${file}`], { cwd });
    if (run.status !== 0) return null;
    const snapshot = `${SNAPSHOT_DIR}/${file}`;
    fs.mkdirSync(path.dirname(path.join(cwd, snapshot)), { recursive: true });
    fs.writeFileSync(path.join(cwd, snapshot), run.stdout);
    return snapshot;
  };
}

function runFormat(cwd, base, files, checks) {
  const unsafe = files.filter(file => !isSafePath(file));
  if (unsafe.length) {
    console.log(`Rutas no admitidas: ${unsafe.join(', ')}`);
    return 1;
  }
  if (!files.length) return 0;
  let result;
  try {
    result = checkFormat({
      files,
      listDifferent: listDifferentWith(cwd, checks),
      snapshotBase: snapshotBaseWith(cwd, base),
    });
  } finally {
    fs.rmSync(path.join(cwd, SNAPSHOT_DIR), { recursive: true, force: true });
  }
  for (const file of result.failing) console.log(`[sin formato] ${file}`);
  if (result.legacy.length) {
    console.log(
      `Ya incumplían el formato en la base y no se exigen: ${result.legacy.join(
        ', ',
      )}`,
    );
  }
  if (!result.ok) {
    console.log(
      `Corrige con: ${fill(checks.formatFix, {
        files: shellArgs(result.failing),
      })}`,
    );
  }
  return result.ok ? 0 : 1;
}

function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { base: { type: 'string' } },
  });
  const [mode, ...files] = positionals;
  if (!['task', 'full', 'format'].includes(mode)) {
    console.error(
      'Uso: node scripts/agent-loop/check.mjs <task|full> [--base <ref>]\n' +
        '     node scripts/agent-loop/check.mjs format [--base <ref>] <archivos>',
    );
    return 1;
  }
  if (values.base && !SAFE_REF.test(values.base)) {
    console.error('--base debe ser una referencia de git sin espacios.');
    return 1;
  }
  const cwd = process.cwd();
  const config = loadConfig(cwd);
  const { checks } = config;
  if (mode === 'format') {
    if (!checks.format) {
      console.log('Formato omitido: el proyecto no declara checks.format.');
      return 0;
    }
    return runFormat(cwd, values.base ?? 'HEAD', files, checks);
  }

  // La vuelta compara con el último commit; el cierre, con el punto en que la
  // rama se separó de su rama de entorno.
  let base = values.base ?? 'HEAD';
  if (mode === 'full') {
    const ref = values.base ?? config.baseRef;
    const problem = baseRefProblem(cwd, ref);
    if (problem) throw new Error(problem);
    base = git(cwd, ['merge-base', 'HEAD', ref]).trim();
  }
  const { ok } = runCheck({
    mode,
    files: changedSince(cwd, base),
    workspaces: readWorkspaces(cwd, checks),
    exists: file => fs.existsSync(file),
    base,
    checks,
    run: shellRun(cwd),
    log: console.log,
  });
  return ok ? 0 : 1;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(error.message);
    console.log('CHEQUEO: RECHAZADO (falló: entorno)');
    process.exitCode = 1;
  }
}
