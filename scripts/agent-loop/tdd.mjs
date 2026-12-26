// Evidencia de rojo y de verde, y guardas del loop SDD + TDD.
//
// Es código local porque integra el flujo de trabajo del repositorio (OpenSpec y git)
// con el loop de agentes; no contiene lógica de dominio de ningún proyecto.

import { spawnSync } from 'node:child_process';
import console from 'node:console';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

import {
  formatAndLintSteps,
  isSafePath,
  readWorkspaces,
  runSteps,
  shellArgs,
  shellRun,
  TOOLING_TEST,
} from './check.mjs';
import { loadConfig } from './config.mjs';
import { safeDiagnostic, sanitizeText } from './runlog.mjs';

export const EVIDENCE_FILE = 'loop/evidence.json';

const OUTPUT_LIMIT = 8000;
const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;

// Rutas que el loop no confirma sin aprobación de la persona: dependencias,
// entornos y secretos, metodología, el propio tooling del loop y la configuración
// de verificación (cambiarla permitiría aprobar sin cumplir). El proyecto suma las
// suyas con `restrictedPaths` en `.sdd/config.json`. La comparación no distingue
// mayúsculas: en Windows y macOS `Package.json` es el mismo archivo.
const RESTRICTED = [
  /(^|\/)package\.json$/i,
  /^(yarn\.lock|package-lock\.json|pnpm-lock\.yaml|npm-shrinkwrap\.json|bun\.lockb?)$/i,
  /(^|\/)\.env/i,
  /^openspec\//i,
  /^specs\//i,
  /^\.github\//i,
  /^\.sdd\//i,
  /^scripts\/agent-loop\//i,
  /(^|\/)tsconfig[^/]*\.json$/i,
  /(^|\/)\.eslint(rc|ignore)/i,
  /(^|\/)\.prettier(rc|ignore)/i,
  /(^|\/)(jest|playwright|vitest|vite)\.config\./i,
  // Escáner de secretos, sus hooks y su configuración: cambiarlos permitiría
  // confirmar o publicar un secreto sin que el hook lo detecte.
  /^\.gitleaks\.toml$/i,
  /^\.husky\//i,
  /^\.githooks\//i,
  /^scripts\/commit-guard\//i,
  // La release de Yarn versionada es código que ejecuta cada comando `yarn`.
  /^\.yarn\//i,
];

// Se buscan encabezados de error al inicio de línea para no confundirlos con el
// código de la prueba que Jest cita junto al fallo.
const FOREIGN_FAILURE = [
  /^\s*(?:Error: )?(?:SyntaxError|ReferenceError|TypeError)\b/m,
  /Cannot find module/,
  /ERR_MODULE_NOT_FOUND/,
  /Test suite failed to run/,
  /No tests found/,
];
const ASSERTION_FAILURE = [
  /^\s*(?:Error: )?(?:AssertionError|TestingLibraryElementError)\b/m,
  /code: 'ERR_ASSERTION'/,
  /^\s*expect\(/m,
];

const normalize = file => file.replaceAll('\\', '/');

export function isTestFile(file) {
  return TEST_FILE.test(normalize(file));
}

export function isRestricted(file, projectPaths = []) {
  const normalized = normalize(file);
  const lower = normalized.toLowerCase();
  return (
    RESTRICTED.some(pattern => pattern.test(normalized)) ||
    projectPaths.some(prefix => lower.startsWith(prefix.toLowerCase()))
  );
}

export function classifyRun({ code, output }) {
  if (code === 0) return 'pasa';
  if (FOREIGN_FAILURE.some(pattern => pattern.test(output))) return 'ajeno';
  return ASSERTION_FAILURE.some(pattern => pattern.test(output))
    ? 'asercion'
    : 'ajeno';
}

export function findTask(tasksText, id) {
  const lines = tasksText.split(/\r?\n/);
  const start = lines.findIndex(line => {
    const [, text] = /^- \[[ xX]\] (.*)$/.exec(line) ?? [];
    return text?.startsWith(`${id} `);
  });
  if (start === -1) return null;
  const task = [lines[start]];
  for (const line of lines.slice(start + 1)) {
    if (!line.trim() || /^(- \[|#)/.test(line)) break;
    task.push(line.trim());
  }
  return task.join(' ');
}

export function readExemption(taskText) {
  const match = /\(exento TDD:\s*([^)]+)\)/.exec(taskText ?? '');
  return match ? match[1].replace(/\s+/g, ' ').trim() : null;
}

// Una tarea que solo refuerza pruebas de algo que ya funciona no tiene estado rojo: su
// evidencia sustituta son las mutaciones (`tdd.mjs mutation`).
const MUTATION_REASON = /^refuerzo de pruebas/i;

export function requiresMutations(motivo) {
  return MUTATION_REASON.test(motivo ?? '');
}

export function parseStatus(output) {
  const entries = output.split('\0');
  const changed = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (!entry) continue;
    const status = entry.slice(0, 2);
    changed.push({ path: entry.slice(3), deleted: status.includes('D') });
    // En renombres y copias la entrada siguiente es la ruta de origen.
    if (status[0] === 'R') changed.push({ path: entries[++i], deleted: true });
    else if (status[0] === 'C') i++;
  }
  return changed;
}

export function testCommands(files, testCommand) {
  const tooling = files.filter(file => TOOLING_TEST.test(file));
  const other = files.filter(file => !TOOLING_TEST.test(file));
  return [
    ...(tooling.length ? [`node --test ${shellArgs(tooling)}`] : []),
    ...(other.length ? [`${testCommand} ${shellArgs(other)}`] : []),
  ];
}

function gitChanged(cwd) {
  const { status, stdout } = spawnSync(
    'git',
    ['status', '--porcelain=v1', '-z', '--untracked-files=all'],
    { cwd, encoding: 'utf8' },
  );
  if (status !== 0) throw new Error('No se pudo leer el estado de git.');
  return parseStatus(stdout);
}

function defaultRunTests(files, { cwd }) {
  const run = shellRun(cwd);
  const { checks } = loadConfig(cwd);
  return testCommands(files, checks.test).map(command => ({
    command,
    ...run(command),
  }));
}

// Las pruebas quedan protegidas tras el rojo: si no pasan formato o lint, quien
// implementa no podría corregirlas y la tarea quedaría trabada.
function checkTestFiles(files, { cwd }) {
  const { checks } = loadConfig(cwd);
  return runSteps(
    formatAndLintSteps(files, readWorkspaces(cwd, checks), 'HEAD', checks),
    shellRun(cwd),
  );
}

function hashFile(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function loadEvidence(changeDir) {
  const file = path.join(changeDir, EVIDENCE_FILE);
  return fs.existsSync(file)
    ? JSON.parse(fs.readFileSync(file, 'utf8'))
    : { tareas: {} };
}

function saveEvidence(changeDir, task, entry) {
  const file = path.join(changeDir, EVIDENCE_FILE);
  const data = loadEvidence(changeDir);
  data.tareas[task] = entry;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
}

// Último chequeo completo de cierre (`check.mjs full`) con el árbol de git al que
// corresponde: con él se sabe si la evidencia de cierre sigue vigente.
export function saveClosingCheck(changeDir, entry) {
  const file = path.join(changeDir, EVIDENCE_FILE);
  const data = loadEvidence(changeDir);
  data.cierre = entry;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
}

export function readClosingCheck(changeDir) {
  return loadEvidence(changeDir).cierre ?? null;
}

// Informe completo en `loop/` (ignorado con la planificación): la evidencia y el
// registro llevan solo un resumen con su ruta, relativa a la carpeta del cambio.
const REPORT_LIMIT = 100_000;
function writeReport(changeDir, relative, text) {
  const clean = sanitizeText(text, { length: REPORT_LIMIT });
  const file = path.join(changeDir, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${clean.texto}\n`);
  return clean;
}

const stamp = date => date.toISOString().replace(/[-:.]/g, '');

function restrictedReason(changed, projectPaths) {
  const paths = changed
    .map(file => normalize(file.path))
    .filter(file => isRestricted(file, projectPaths));
  return paths.length
    ? [`Rutas restringidas modificadas: ${paths.join(', ')}.`]
    : [];
}

const rejected = (...motivos) => ({ ok: false, motivos });

export function runRed({
  cwd = process.cwd(),
  changeDir,
  task,
  changed = gitChanged(cwd),
  runTests = defaultRunTests,
  checkTests = () => ({ ok: true }),
  restrictedPaths = [],
  now = () => new Date(),
}) {
  const tasksText = fs.readFileSync(path.join(changeDir, 'tasks.md'), 'utf8');
  const taskText = findTask(tasksText, task);
  if (!taskText) return rejected(`La tarea ${task} no existe en el plan.`);

  const fecha = now().toISOString();
  const motivo = readExemption(taskText);
  if (motivo) {
    const clean = sanitizeText(motivo, { length: 500 });
    saveEvidence(changeDir, task, {
      estado: 'exenta',
      fecha,
      motivo: clean.texto,
      ...carriedReview(changeDir, task),
    });
    return {
      ok: true,
      estado: 'exenta',
      motivos: clean.omitido
        ? ['Motivo de exención omitido por seguridad.']
        : [],
    };
  }

  const restricted = restrictedReason(changed, restrictedPaths);
  if (restricted.length) return rejected(...restricted);

  const present = changed
    .filter(file => !file.deleted)
    .map(file => normalize(file.path));
  if (
    present.some(
      file => sanitizeText(file, { length: file.length }).texto !== file,
    )
  ) {
    return rejected(
      'Ruta omitida por posible contenido sensible; revisa los nombres de archivo.',
    );
  }
  const tests = present.filter(isTestFile);
  if (!tests.length) return rejected('El diff no contiene archivos de prueba.');
  const unsafe = tests.filter(file => !isSafePath(file));
  if (unsafe.length) {
    return rejected(`Rutas de prueba no admitidas: ${unsafe.join(', ')}.`);
  }

  const runs = runTests(tests, { cwd });
  if (!runs.length) return rejected('No se ejecutó ninguna prueba.');
  for (const run of runs) {
    const verdict = classifyRun(run);
    if (verdict === 'pasa') {
      return rejected(`La prueba pasa sin implementación: ${run.command}`);
    }
    if (verdict === 'ajeno') {
      return rejected(
        `El fallo no es de aserción (sintaxis, importación o entorno): ${run.command}`,
      );
    }
  }

  const checked = checkTests(tests, { cwd });
  if (!checked.ok) {
    const last = checked.results?.at(-1)?.output ?? checked.output ?? '';
    return rejected(
      `Las pruebas no pasan ${checked.failed}; corrígelas antes de registrar el rojo.`,
      last.slice(-OUTPUT_LIMIT).trim(),
    );
  }

  const omissions = [];
  saveEvidence(changeDir, task, {
    estado: 'rojo',
    fecha,
    ...carriedReview(changeDir, task),
    pruebas: tests.map(archivo => ({
      archivo,
      sha256: hashFile(path.join(cwd, archivo)),
    })),
    esqueleto: present.filter(file => !isTestFile(file)),
    ejecuciones: runs.map(run => {
      const { extracto, omitido } = safeDiagnostic(run.output, {
        limit: OUTPUT_LIMIT,
      });
      const command = sanitizeText(run.command, { length: 1000 });
      if (omitido || command.omitido)
        omissions.push('Contenido de evidencia omitido por seguridad.');
      return {
        comando: command.texto,
        codigo: run.code,
        salida: extracto,
        ...(omitido ? { salidaOmitida: omitido } : {}),
      };
    }),
  });
  return { ok: true, estado: 'rojo', motivos: omissions };
}

// Verde: las pruebas registradas en el rojo pasan. No guarda la salida; si alguna
// falla, la devuelve acotada para quien implementa.
export function runGreen({
  cwd = process.cwd(),
  changeDir,
  task,
  runTests = defaultRunTests,
  now = () => new Date(),
}) {
  const saved = readEvidence(changeDir, task);
  if (saved?.estado === 'exenta') {
    return { ok: true, estado: 'exenta', motivos: [] };
  }
  const tests = (saved?.pruebas ?? []).map(({ archivo }) => archivo);
  if (saved?.estado !== 'rojo' || !tests.length) {
    return rejected(`La tarea ${task} no tiene evidencia de rojo registrada.`);
  }
  // La evidencia es un archivo editable y sus rutas se interpolan en un comando.
  if (!tests.every(isSafePath)) {
    return rejected('La evidencia contiene rutas de prueba no admitidas.');
  }

  const runs = runTests(tests, { cwd });
  if (!runs.length) return rejected('No se ejecutó ninguna prueba.');
  const failed = runs.find(run => run.code !== 0);
  if (failed) {
    return rejected(
      `Las pruebas no pasan: ${failed.command}`,
      String(failed.output ?? '')
        .slice(-OUTPUT_LIMIT)
        .trim(),
    );
  }

  const omissions = [];
  const verde = {
    fecha: now().toISOString(),
    ejecuciones: runs.map(run => {
      const command = sanitizeText(run.command, { length: 1000 });
      if (command.omitido)
        omissions.push('Contenido de evidencia omitido por seguridad.');
      return { comando: command.texto, codigo: run.code };
    }),
  };
  saveEvidence(changeDir, task, { ...saved, verde });
  return { ok: true, estado: 'verde', motivos: omissions };
}

export function runGuard({
  cwd = process.cwd(),
  changeDir,
  task,
  changed = gitChanged(cwd),
  restrictedPaths = [],
}) {
  const saved = loadEvidence(changeDir).tareas[task];
  const motivos = saved
    ? []
    : [`La tarea ${task} no tiene evidencia de rojo ni exención registrada.`];

  for (const { archivo, sha256 } of saved?.pruebas ?? []) {
    const file = path.join(cwd, archivo);
    if (!fs.existsSync(file)) {
      motivos.push(`Prueba eliminada tras el rojo: ${archivo}.`);
    } else if (hashFile(file) !== sha256) {
      motivos.push(`Prueba modificada tras el rojo: ${archivo}.`);
    }
  }
  motivos.push(...restrictedReason(changed, restrictedPaths));
  if (saved?.estado === 'exenta' && requiresMutations(saved.motivo)) {
    motivos.push(...mutationReasons({ saved, task, cwd, changed }));
  }
  return { ok: motivos.length === 0, motivos };
}

// Un refuerzo de pruebas exento de TDD se acepta con al menos una mutación detectada, con
// las pruebas tal como estaban al registrarla y sin cambios fuera de las pruebas.
function mutationReasons({ saved, task, cwd, changed }) {
  const motivos = [];
  const mutations = saved.mutaciones ?? [];
  if (!mutations.length) {
    motivos.push(
      `La tarea ${task} es un refuerzo de pruebas exento de TDD y no tiene mutaciones ` +
        'registradas: registra al menos una con tdd.mjs mutation.',
    );
  }
  for (const { archivo, sha256 } of mutations.at(-1)?.pruebas ?? []) {
    const file = path.join(cwd, archivo);
    if (!fs.existsSync(file) || hashFile(file) !== sha256) {
      motivos.push(
        `Prueba modificada después de la última mutación: ${archivo}; ` +
          'vuelve a registrar la mutación con las pruebas actuales.',
      );
    }
  }
  const implementation = changed
    .map(file => normalize(file.path))
    .filter(file => !isTestFile(file));
  if (implementation.length) {
    motivos.push(
      `Un refuerzo de pruebas no puede cambiar la implementación: ${implementation.join(
        ', ',
      )}.`,
    );
  }
  return motivos;
}

const DESCRIPTION_LIMIT = 300;

// Mutación: rompe a propósito la implementación para comprobar que las pruebas nuevas lo
// notan. La aplica, ejecuta las pruebas cambiadas y restaura el archivo ella misma (lo
// verifica el programa, no quien implementa); solo se registra si falla por aserción.
export function runMutation({
  cwd = process.cwd(),
  changeDir,
  task,
  file,
  find,
  replace,
  description,
  changed = gitChanged(cwd),
  runTests = defaultRunTests,
  restrictedPaths = [],
  now = () => new Date(),
}) {
  const saved = loadEvidence(changeDir).tareas[task];
  if (saved?.estado !== 'exenta' || !requiresMutations(saved.motivo)) {
    return rejected(
      `La tarea ${task} no está exenta por refuerzo de pruebas: solo ese caso registra mutaciones.`,
    );
  }
  const text = sanitizeText(description ?? '', { length: DESCRIPTION_LIMIT });
  if (text.omitido) return rejected('Descripción omitida por seguridad.');
  if (!text.texto.trim()) {
    return rejected('Falta la descripción de la mutación (--description).');
  }
  if (typeof find !== 'string' || !find || typeof replace !== 'string') {
    return rejected(
      'Indica --find (texto a mutar, no vacío) y --replace (texto que lo reemplaza).',
    );
  }
  if (find === replace) {
    return rejected('--find y --replace son iguales: no hay mutación.');
  }

  const target = normalize(file ?? '');
  const absolute = path.resolve(cwd, target);
  const relative = path.relative(cwd, absolute);
  if (!target || !isSafePath(target)) {
    return rejected(`Ruta no admitida: ${file}.`);
  }
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    return rejected(`La ruta está fuera del proyecto: ${file}.`);
  }
  if (isTestFile(target)) {
    return rejected(
      `La mutación debe aplicarse a la implementación, no a una prueba: ${target}.`,
    );
  }
  if (isRestricted(target, restrictedPaths)) {
    return rejected(`Ruta restringida: ${target}.`);
  }
  if (!fs.existsSync(absolute)) {
    return rejected(`El archivo no existe: ${target}.`);
  }

  const outside = changed
    .map(item => normalize(item.path))
    .filter(item => !isTestFile(item));
  if (outside.length) {
    return rejected(
      `Hay cambios que no son pruebas (${outside.join(', ')}): restaura la ` +
        'implementación antes de registrar una mutación.',
    );
  }
  const tests = changed
    .filter(item => !item.deleted)
    .map(item => normalize(item.path));
  if (!tests.length) {
    return rejected(
      'No hay pruebas nuevas o modificadas que ejercitar con la mutación.',
    );
  }
  const unsafe = tests.filter(item => !isSafePath(item));
  if (unsafe.length) {
    return rejected(`Rutas de prueba no admitidas: ${unsafe.join(', ')}.`);
  }

  const original = fs.readFileSync(absolute);
  const source = original.toString('utf8');
  const occurrences = source.split(find).length - 1;
  if (occurrences === 0) {
    return rejected(`El texto a mutar no aparece en ${target}.`);
  }
  if (occurrences > 1) {
    return rejected(
      `El texto a mutar aparece ${occurrences} veces en ${target}; indica uno único.`,
    );
  }

  let runs;
  try {
    fs.writeFileSync(
      absolute,
      source.replace(find, () => replace),
    );
    runs = runTests(tests, { cwd });
  } finally {
    fs.writeFileSync(absolute, original);
  }

  if (!runs.length) return rejected('No se ejecutó ninguna prueba.');
  const detected = runs.find(run => classifyRun(run) === 'asercion');
  if (!detected) {
    return runs.some(run => classifyRun(run) === 'ajeno')
      ? rejected(
          'El fallo no es de aserción (sintaxis, importación o entorno): la mutación ' +
            'debe producir un fallo de aserción.',
        )
      : rejected(
          `La mutación sobrevive: las pruebas pasan con ella (${runs[0].command}). ` +
            'Refuerza la prueba para que la detecte.',
        );
  }

  const command = sanitizeText(detected.command, { length: 1000 });
  const mutaciones = [
    ...(saved.mutaciones ?? []),
    {
      descripcion: text.texto,
      archivo: target,
      fecha: now().toISOString(),
      comando: command.texto,
      pruebas: tests.map(archivo => ({
        archivo,
        sha256: hashFile(path.join(cwd, archivo)),
      })),
    },
  ];
  saveEvidence(changeDir, task, { ...saved, mutaciones });
  return {
    ok: true,
    estado: 'mutacion',
    motivos: command.omitido
      ? ['Contenido de evidencia omitido por seguridad.']
      : [],
    total: mutaciones.length,
  };
}

const VERDICTS = ['aprobado', 'observaciones'];
const NOTES_LIMIT = 2000;
const FINDING_LIMIT = 600;
// Pasadas de revisión seguidas sin decisión de la persona: la siguiente exige un
// bloqueo único con todo lo pendiente (un bloqueo reinicia la cuenta).
export const MAX_REVIEW_PASSES = 2;
// Pasadas totales de una tarea (los bloqueos no las reinician). No se impone: cada
// bloqueo ya exige una decisión de la persona. Por encima de este número la
// auditoría avisa que la revisión no converge (cada pasada encuentra algo nuevo).
export const MAX_TOTAL_REVIEW_PASSES = 4;
const BLOCK_SUMMARY_LIMIT = 300;
// Cada incumplimiento cita lo que viola; lo que no cite nada es una nota. La cita
// lleva contenido: `[Tarea:  ]` no identifica nada.
const CITATION =
  /^\[(?:Requisito|Escenario|Regla|Tarea):[ \t]*[^\]\s][^\]]*\]\s*\S/;
const DECISIONS_HEADING = /^##\s+Decisiones de revisión\s*$/;

// Decisiones de revisión ya tomadas por la persona (sección de `tasks.md`): se
// entregan al revisor para que no las vuelva a plantear.
function readDecisions(changeDir) {
  let text;
  try {
    text = fs.readFileSync(path.join(changeDir, 'tasks.md'), 'utf8');
  } catch {
    return [];
  }
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex(line => DECISIONS_HEADING.test(line));
  if (start === -1) return [];
  const decisions = [];
  for (const line of lines.slice(start + 1)) {
    if (/^##\s/.test(line)) break;
    const item = /^-\s+(.+)$/.exec(line);
    if (item) decisions.push(item[1].trim());
  }
  return decisions;
}

// Contexto de la próxima pasada del revisor: lo que dijo la anterior, desde qué
// árbol revisar el delta, las decisiones aceptadas y, desde la segunda pasada, el
// modelo más barato de la configuración (si lo hay). Si la evidencia se volvió a
// registrar (retomar una vuelta), la pasada anterior sigue en `revisionPrevia`.
export function reviewContext({
  changeDir,
  task,
  modeloDelta = null,
  arbolActual = null,
}) {
  const saved = readEvidence(changeDir, task);
  if (!saved) {
    return rejected(
      `La tarea ${task} no tiene evidencia de rojo ni exención registrada.`,
    );
  }
  const revision = saved.revision ?? saved.revisionPrevia;
  const ultima = revision
    ? {
        veredicto: revision.veredicto,
        fecha: revision.fecha,
        arbol: revision.arbol ?? null,
        incumplimientos: revision.incumplimientos ?? [],
        notas: revision.notas ?? null,
        informe: revision.informe ?? null,
      }
    : null;
  const cierre = readClosingCheck(changeDir);
  return {
    ok: true,
    motivos: [],
    context: {
      pasadas: revision?.pasadas ?? 0,
      maxPasadas: MAX_REVIEW_PASSES,
      pasadasTotales: totalPasses(revision),
      maxPasadasTotales: MAX_TOTAL_REVIEW_PASSES,
      ultima,
      deltaBase: ultima?.arbol ?? null,
      decisiones: readDecisions(changeDir),
      modelo: ultima ? modeloDelta : null,
      chequeoCierre: cierre
        ? {
            resultado: cierre.resultado,
            fecha: cierre.fecha,
            fase: cierre.fase,
            arbol: cierre.arbol ?? null,
            vigente: Boolean(arbolActual) && cierre.arbol === arbolActual,
          }
        : null,
    },
  };
}

const totalPasses = revision =>
  revision?.pasadasTotales ?? revision?.pasadas ?? 0;

export function readEvidence(changeDir, task) {
  return loadEvidence(changeDir).tareas[task] ?? null;
}

// Al volver a registrar el rojo o la exención (retomar una vuelta) la evidencia se
// reemplaza y el veredicto anterior deja de valer: hace falta una revisión nueva.
// La pasada anterior se conserva aparte como contexto de la revisión del delta y
// para que el tope de pasadas no se reinicie sin una decisión de la persona.
function carriedReview(changeDir, task) {
  const previous = readEvidence(changeDir, task);
  const review = previous?.revision ?? previous?.revisionPrevia;
  return review ? { revisionPrevia: review } : {};
}

// Las notas son los riesgos que el revisor reporta fuera de los requisitos: no
// cambian el veredicto y quedan para la persona.
export function recordReview({
  changeDir,
  task,
  veredicto,
  rondas = 1,
  notas,
  incumplimientos = [],
  arbol = null,
  requireArbol = false,
  now = () => new Date(),
}) {
  if (!VERDICTS.includes(veredicto)) {
    return rejected(`El veredicto debe ser ${VERDICTS.join(' u ')}.`);
  }
  const saved = readEvidence(changeDir, task);
  if (!saved) {
    return rejected(
      `La tarea ${task} no tiene evidencia de rojo ni exención registrada.`,
    );
  }
  if (requireArbol && !arbol) {
    return rejected(
      'No se pudo obtener el árbol de trabajo revisado (git): sin él la ' +
        'siguiente pasada no tendría base para revisar solo el delta.',
    );
  }
  if (veredicto === 'aprobado' && incumplimientos.length) {
    return rejected(
      'Un veredicto aprobado no lleva incumplimientos: los riesgos fuera de los ' +
        'requisitos van en --notes.',
    );
  }
  if (veredicto === 'observaciones') {
    if (!incumplimientos.length) {
      return rejected(
        'Un veredicto con observaciones necesita al menos un incumplimiento ' +
          '(--finding "[Requisito|Escenario|Regla: …] <texto>").',
      );
    }
    const uncited = incumplimientos.filter(item => !CITATION.test(item));
    if (uncited.length) {
      return rejected(
        `Cada incumplimiento debe empezar con su cita ([Requisito: …], ` +
          `[Escenario: …], [Regla: …] o [Tarea: …]); sin cita es una nota y va ` +
          `en --notes. Sin cita: ${uncited.length}.`,
      );
    }
  }
  const prior = saved.revision ?? saved.revisionPrevia;
  const pasadas = prior?.pasadas ?? 0;
  if (pasadas >= MAX_REVIEW_PASSES) {
    return rejected(
      `Se alcanzó el tope de ${MAX_REVIEW_PASSES} pasadas de revisión sin ` +
        'decisión de la persona: registra un único bloqueo (tdd.mjs block) con ' +
        'todos los incumplimientos pendientes y termina.',
    );
  }
  const revision = {
    veredicto,
    rondas,
    fecha: now().toISOString(),
    pasadas: pasadas + 1,
    pasadasTotales: totalPasses(prior) + 1,
  };
  const motivos = [];
  if (arbol) revision.arbol = arbol;
  revision.informe = `loop/revisiones/${task}-pasada-${revision.pasadasTotales}.md`;
  const report = writeReport(
    changeDir,
    revision.informe,
    [
      `# Revisión de la tarea ${task}, pasada ${revision.pasadasTotales}`,
      '',
      `Veredicto: ${veredicto}. Fecha: ${revision.fecha}.`,
      ...(arbol ? [`Árbol revisado: ${arbol}.`] : []),
      '',
      '## Incumplimientos',
      '',
      ...(incumplimientos.length
        ? incumplimientos.map(item => `- ${item}`)
        : ['Ninguno.']),
      '',
      '## Riesgos fuera de los requisitos',
      '',
      notas?.trim() || 'Ninguno.',
    ].join('\n'),
  );
  if (report.omitido) {
    motivos.push('Informe de revisión omitido por seguridad.');
  }
  if (incumplimientos.length) {
    revision.incumplimientos = incumplimientos.map(item => {
      const clean = sanitizeText(item, { length: FINDING_LIMIT });
      if (clean.omitido) {
        motivos.push('Incumplimiento omitido del registro por seguridad.');
      }
      return clean.texto;
    });
  }
  if (notas?.trim()) {
    const clean = sanitizeText(notas.trim(), { length: NOTES_LIMIT });
    revision.notas = clean.texto;
    if (clean.omitido)
      motivos.push('Notas de revisión omitidas por seguridad.');
  }
  const current = { ...saved };
  delete current.revisionPrevia;
  saveEvidence(changeDir, task, { ...current, revision });
  return { ok: true, motivos };
}

// Escalamiento a la persona: la tarea no puede resolverse por programa. El
// bloqueo reinicia la cuenta de pasadas de revisión: lo que sigue lo decide ella.
export function recordBlock({
  changeDir,
  task,
  motivo,
  now = () => new Date(),
}) {
  if (!motivo?.trim()) return rejected('El bloqueo necesita un motivo.');
  const saved = readEvidence(changeDir, task) ?? { estado: 'bloqueada' };
  const fecha = now();
  const informe = `loop/bloqueos/${task}-${stamp(fecha)}.md`;
  writeReport(changeDir, informe, motivo.trim());
  const clean = sanitizeText(motivo.trim(), { length: BLOCK_SUMMARY_LIMIT });
  const truncated = !clean.omitido && motivo.trim().length > clean.texto.length;
  const bloqueo = {
    motivo: `${clean.texto}${truncated ? '…' : ''} (informe: ${informe})`,
    informe,
    fecha: fecha.toISOString(),
  };
  const reset = field =>
    saved[field] ? { [field]: { ...saved[field], pasadas: 0 } } : {};
  saveEvidence(changeDir, task, {
    ...saved,
    ...reset('revision'),
    ...reset('revisionPrevia'),
    bloqueo,
  });
  return {
    ok: true,
    motivos: clean.omitido ? ['Motivo de bloqueo omitido por seguridad.'] : [],
  };
}

// Árbol de trabajo tal como lo vio el revisor (lo confirmado, lo que no y los
// archivos nuevos no ignorados), sin tocar el índice real: la siguiente pasada pide
// `tdd.mjs review-diff` y recibe solo lo que cambió después.
function reviewedTree() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-review-index-'));
  const env = { ...process.env, GIT_INDEX_FILE: path.join(dir, 'index') };
  const git = (...args) =>
    spawnSync('git', args, { cwd: process.cwd(), env, encoding: 'utf8' });
  try {
    if (git('read-tree', 'HEAD').status !== 0) return null;
    if (git('add', '-A').status !== 0) return null;
    const written = git('write-tree');
    return written.status === 0 ? written.stdout.trim() : null;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// Lo que instala el arnés (según su manifiesto) y los skills que genera OpenSpec no son
// parte del cambio: llenarían el prompt del revisor de ruido (en una corrida real,
// 4.800 de 7.700 líneas del diff).
function installedPathspecs() {
  const excluded = [
    ':(exclude,glob)**/skills/openspec-*/**',
    ':(exclude,literal).sdd/setup-manifest.json',
  ];
  try {
    const manifest = JSON.parse(
      fs.readFileSync(path.join('.sdd', 'setup-manifest.json'), 'utf8'),
    );
    for (const file of Object.keys(manifest.files ?? {})) {
      excluded.push(`:(exclude,literal)${file}`);
    }
  } catch {
    // Sin manifiesto (proyecto sin instalación con el setup): solo el patrón de OpenSpec.
  }
  return excluded;
}

// El delta de la revisión: la diferencia entre el árbol de la pasada anterior y el
// de ahora, ambos con archivos nuevos; no incluye lo que no cambió desde entonces.
// Con `full`, la primera pasada de un cierre: de la base del cambio (`baseRef`) al
// árbol de trabajo, sin que el orquestador arme `git merge-base` y `git diff` a mano.
function reviewDiff({ changeDir, task, full = false, baseRef }) {
  const { ok, motivos, context } = reviewContext({ changeDir, task });
  if (!ok) return { ok, motivos };
  let from = context.deltaBase;
  if (full) {
    const base = spawnSync('git', ['merge-base', 'HEAD', baseRef], {
      cwd: process.cwd(),
      encoding: 'utf8',
    });
    from = base.status === 0 ? base.stdout.trim() : null;
    if (!from) {
      return rejected(
        `No se pudo calcular la base del cambio (git merge-base HEAD ${baseRef}): ` +
          `${String(base.stderr).trim() || 'sin salida'}.`,
      );
    }
  } else if (!from) {
    return rejected(
      'No hay una pasada anterior con su árbol: la revisión es completa, no un delta ' +
        '(usa --full para el diff completo desde la base).',
    );
  }
  const current = reviewedTree();
  if (!current)
    return rejected('No se pudo obtener el árbol de trabajo (git).');
  const run = spawnSync(
    'git',
    [
      'diff',
      '--no-color',
      '--no-ext-diff',
      from,
      current,
      '--',
      '.',
      ...installedPathspecs(),
    ],
    { cwd: process.cwd(), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  if (run.status !== 0) {
    return rejected(`git diff falló: ${String(run.stderr).trim()}`);
  }
  return { ok: true, motivos: [], text: run.stdout };
}

const PHASES = {
  red: ({ changeDir, task, restrictedPaths }) =>
    runRed({ changeDir, task, checkTests: checkTestFiles, restrictedPaths }),
  green: ({ changeDir, task }) => runGreen({ changeDir, task }),
  guard: ({ changeDir, task, restrictedPaths }) =>
    runGuard({ changeDir, task, restrictedPaths }),
  review: ({ changeDir, task, values }) =>
    recordReview({
      changeDir,
      task,
      veredicto: values.verdict,
      rondas: Number(values.rounds ?? 1),
      notas: values.notes,
      incumplimientos: values.finding ?? [],
      arbol: reviewedTree(),
      requireArbol: true,
    }),
  'review-context': ({ changeDir, task, modeloDelta }) =>
    reviewContext({
      changeDir,
      task,
      modeloDelta,
      arbolActual: reviewedTree(),
    }),
  'review-diff': ({ changeDir, task, values, baseRef }) =>
    reviewDiff({ changeDir, task, full: values.full === true, baseRef }),
  mutation: ({ changeDir, task, values, restrictedPaths }) =>
    runMutation({
      changeDir,
      task,
      file: values.file,
      find: values.find,
      replace: values.replace,
      description: values.description,
      restrictedPaths,
    }),
  block: ({ changeDir, task, values }) =>
    recordBlock({ changeDir, task, motivo: values.reason }),
};

function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      'change-dir': { type: 'string' },
      task: { type: 'string' },
      verdict: { type: 'string' },
      rounds: { type: 'string' },
      notes: { type: 'string' },
      finding: { type: 'string', multiple: true },
      reason: { type: 'string' },
      file: { type: 'string' },
      find: { type: 'string' },
      replace: { type: 'string' },
      description: { type: 'string' },
      full: { type: 'boolean' },
    },
  });
  const [phase] = positionals;
  const run = PHASES[phase];
  if (!run || !values['change-dir'] || !values.task) {
    console.error(
      'Uso: node scripts/agent-loop/tdd.mjs ' +
        '<red|green|guard|review|review-context|review-diff|mutation|block> ' +
        '--change-dir <ruta> --task <id> ' +
        '[--verdict <aprobado|observaciones> --rounds <n> --notes <texto> ' +
        '--finding "[Requisito|Escenario|Regla: …] <texto>" (repetible)] ' +
        '[--reason <texto>] [--full] ' +
        '[--file <ruta> --find <texto> --replace <texto> --description <texto>]',
    );
    return 1;
  }
  const result = (() => {
    try {
      const config = loadConfig(process.cwd());
      return run({
        changeDir: values['change-dir'],
        task: values.task,
        values,
        restrictedPaths: config.restrictedPaths,
        baseRef: config.baseRef,
        modeloDelta: config.deltaReviewModel ?? null,
      });
    } catch (error) {
      return { ok: false, motivos: [error.message] };
    }
  })();
  if (result.ok && result.context) {
    console.log(JSON.stringify(result.context));
    return 0;
  }
  if (result.ok && typeof result.text === 'string') {
    process.stdout.write(result.text);
    return 0;
  }
  const verdict = result.ok ? 'ACEPTADO' : 'RECHAZADO';
  const detail = result.estado ? ` (${result.estado})` : '';
  console.log(`TDD ${phase} ${values.task}: ${verdict}${detail}`);
  for (const motivo of result.motivos) console.log(`- ${motivo}`);
  return result.ok ? 0 : 1;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  process.exitCode = main();
}
