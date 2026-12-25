// Controlador del loop SDD + TDD: relanza una sesión de agente por tarea y audita
// cada vuelta por programa.
//
// Es código local porque integra el flujo de trabajo del repositorio (OpenSpec, git
// y Copilot CLI); no contiene lógica de dominio de ningún proyecto.

import { spawn, spawnSync } from 'node:child_process';
import console from 'node:console';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { clearTimeout, setTimeout } from 'node:timers';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

import { spawnCheck } from './check.mjs';
import { loadConfig } from './config.mjs';
import { baseRefProblem, git, gitList } from './exec.mjs';
import { samePath } from './paths.mjs';
import { findPlanningRoot } from './planning.mjs';
import { diagnose, safeDiagnostic, sanitizeList } from './runlog.mjs';
import { runAudit } from './audit.mjs';
import {
  isTestFile,
  readClosingCheck,
  readEvidence,
  runGuard,
  saveClosingCheck,
} from './tdd.mjs';
import { buildTrace, tracedPaths } from './trace.mjs';

export const DEFAULTS = {
  maxTurns: 10,
  noProgress: 2,
  turnTimeoutMin: 30,
  maxCredits: 300,
  maxTotalCredits: 1000,
};

// Mínimo que acepta `copilot --max-ai-credits`; un crédito es un centavo de dólar.
const MIN_CREDITS = 30;
const LIMITS = {
  'max-turns': ['maxTurns', 1],
  'no-progress': ['noProgress', 1],
  'turn-timeout-min': ['turnTimeoutMin', 1],
  'max-credits': ['maxCredits', MIN_CREDITS],
  'max-total-credits': ['maxTotalCredits', MIN_CREDITS],
};
const EXIT_CODES = {
  completado: 0,
  sin_trabajo: 0,
  simulacion: 0,
  iniciada: 0,
  registrada: 0,
  error: 1,
  bloqueado: 2,
  estancado: 3,
  agotado: 4,
  creditos_agotados: 5,
};
const COMMIT_TYPES = [
  'build',
  'chore',
  'ci',
  'docs',
  'feat',
  'fix',
  'perf',
  'refactor',
  'revert',
  'style',
  'test',
];
const SUBJECT_LIMIT = 100;
// Permisos por lista: lo no permitido se deniega sin detener la sesión. Cubren lo
// que una vuelta necesita (escribir, leer, git local, pruebas y chequeo); una
// lista más estrecha bloqueó la primera vuelta real. No son una barrera de
// seguridad (node puede ejecutar cualquier cosa): evitan acciones por descuido.
// La garantía es la auditoría de la vuelta.
const COMMON_TOOLS = [
  'write',
  'shell(node:*)',
  'shell(git:*)',
  'shell(openspec:*)',
];
// Comandos de lectura de la terminal del sistema.
const READ_COMMANDS = {
  // PowerShell y sus alias habituales.
  powershell: [
    'Get-Content',
    'Get-ChildItem',
    'Get-Item',
    'Get-Location',
    'Select-String',
    'Select-Object',
    'Where-Object',
    'Sort-Object',
    'Measure-Object',
    'Test-Path',
    'Write-Output',
    'Out-Null',
    'Out-String',
    'ForEach-Object',
    'Join-Path',
    'Resolve-Path',
    'Split-Path',
    'New-Item',
    'mkdir',
    'cat',
    'ls',
    'dir',
    'type',
    'echo',
    'pwd',
  ],
  // bash. Quedan fuera find, sed, awk, xargs, rm, mv y cp: pueden modificar,
  // borrar o ejecutar otros comandos, y la sesión ya tiene herramientas de
  // lectura y búsqueda. Esta lista aún no se ajustó con vueltas reales: las
  // denegaciones quedan en el registro de corridas para corregirla con datos.
  bash: [
    'cat',
    'ls',
    'echo',
    'pwd',
    'mkdir',
    'head',
    'tail',
    'wc',
    'grep',
    'sort',
    'uniq',
    'cut',
    'test',
    'which',
    'dirname',
    'basename',
    'realpath',
    'stat',
    'date',
  ],
};

// PowerShell en Windows; bash en Linux, macOS y cualquier otro sistema. Los
// comandos propios del proyecto (`allowedShell`) van por prefijo, nunca el gestor
// de paquetes completo: permitiría instalar o publicar.
function allowedTools(platform, allowedShell = []) {
  const terminal = platform === 'win32' ? 'powershell' : 'bash';
  return [
    ...COMMON_TOOLS,
    ...allowedShell.map(command => `shell(${command})`),
    ...READ_COMMANDS[terminal].map(command => `shell(${command})`),
  ];
}
// Las denegaciones prevalecen sobre cualquier permiso: nada que publique,
// reescriba historia, cambie de rama o descarte trabajo.
const DENIED_TOOLS = [
  'push',
  'pull',
  'fetch',
  'reset',
  'tag',
  'merge',
  'rebase',
  'cherry-pick',
  'revert',
  'checkout',
  'switch',
  'restore',
  'clean',
  'stash',
  'remote',
  'config',
  'worktree',
].map(command => `shell(git ${command})`);
const OUTPUT_LIMIT = 4000;
const LOG_FILE = 'loop/run-log.jsonl';
const MANUAL_FILE = 'loop/manual-turn.json';
// Las sesiones que lanza el controlador llevan la variable de entorno que declara
// el proyecto (`loopEnvVar`); la lee también el hook de cierre.
export function loopEnv(loopEnvVar, base = process.env) {
  return { ...base, [loopEnvVar]: '1' };
}

// Variables con secretos: la sesión puede ejecutar `node` y leer su entorno, y lo que lee
// llega al proveedor del modelo. Se reconocen por un tramo del nombre (TOKEN, SECRET…)
// o por un par conocido (API_KEY, ACCESS_KEY); `KEY` suelto no, porque git lo usa en
// GIT_CONFIG_KEY_n junto a su valor y quitarlo rompería git.
const SENSITIVE_SEGMENT =
  /(?:^|_)(?:TOKEN|AUTHTOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS?|APIKEY|AUTH)(?:_|$)/i;
const SENSITIVE_PAIR = /(?:API|ACCESS|PRIVATE|SECRET|SIGNING)_KEY/i;
// La sesión de Copilot se autentica con estas; sin ellas no arranca.
const SESSION_AUTH = new Set([
  'GITHUB_TOKEN',
  'GH_TOKEN',
  'COPILOT_GITHUB_TOKEN',
]);

export function sessionEnv(base, { loopEnvVar, allow = [] }) {
  return loopEnv(loopEnvVar, checkEnv(base, [...SESSION_AUTH, ...allow]));
}

// Entorno de los chequeos que lanza el controlador (comando del entorno, chequeo de
// tarea y completo): ejecutan código que escribió la vuelta, así que no reciben
// secretos, tampoco la autenticación de Copilot. El filtro es por nombre: reduce la
// exposición, no la garantiza.
export function checkEnv(base, allow = []) {
  const allowed = new Set(allow);
  return Object.fromEntries(
    Object.entries(base).filter(
      ([name]) =>
        allowed.has(name) ||
        !(SENSITIVE_SEGMENT.test(name) || SENSITIVE_PAIR.test(name)),
    ),
  );
}

export function insideLoop(loopEnvVar, env = process.env) {
  return env[loopEnvVar] === '1';
}

// Dentro de una vuelta el orquestador sigue un guion fijo (PROMPT.md): no necesita
// el modelo de frontera que declara para la planificación interactiva.
export const DEFAULT_MODEL = 'claude-haiku-5.5';

// Una sola línea: el controlador elige la tarea y la sesión no necesita ejecutar
// comandos fuera del directorio de trabajo para saber cuál es.
export function buildPrompt({ change, changeDir, planningRoot, branch, task }) {
  return (
    'Ejecuta una vuelta del loop siguiendo scripts/agent-loop/PROMPT.md ' +
    '(si tu perfil ya contiene esas instrucciones, no vuelvas a leer el archivo). ' +
    `Cambio: ${change}. Tarea de esta vuelta: ${task}. ` +
    `Carpeta del cambio: ${changeDir}. ` +
    `Raíz de planificación: ${planningRoot}. Rama: ${branch}.`
  );
}

const toCredits = nano => Math.round((nano ?? 0) / 1e7) / 100;

export function parseUsage(json) {
  let data;
  try {
    data = JSON.parse(json);
  } catch {
    return null;
  }
  return {
    creditos: toCredits(data.totalNanoAiu),
    porAgente: Object.fromEntries(
      Object.entries(data.agentMetrics ?? {}).map(([agent, metrics]) => [
        agent,
        toCredits(metrics.totalNanoAiu),
      ]),
    ),
  };
}

export function parseOptions(argv) {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        change: { type: 'string' },
        'max-turns': { type: 'string' },
        'no-progress': { type: 'string' },
        'turn-timeout-min': { type: 'string' },
        'max-credits': { type: 'string' },
        'max-total-credits': { type: 'string' },
        model: { type: 'string' },
        'planning-root': { type: 'string' },
        'dry-run': { type: 'boolean' },
        'manual-start': { type: 'boolean' },
        'manual-record': { type: 'boolean' },
      },
    }));
  } catch (error) {
    return { error: error.message };
  }
  if (!values.change) {
    return { error: 'Falta --change <nombre>: el cambio se indica siempre.' };
  }
  if (values['manual-start'] && values['manual-record']) {
    return { error: '--manual-start y --manual-record no se combinan.' };
  }
  // El nombre se interpola en un comando de shell (openspec es un .cmd en Windows).
  if (!/^[a-z0-9][a-z0-9-]*$/.test(values.change)) {
    return { error: '--change debe ser un nombre en kebab-case.' };
  }
  if (values.model !== undefined && !/^[\w.-]+$/.test(values.model)) {
    return { error: '--model debe ser un identificador de modelo.' };
  }
  const options = {
    change: values.change,
    ...DEFAULTS,
    dryRun: Boolean(values['dry-run']),
  };
  if (values.model) options.model = values.model;
  if (values['manual-start']) options.manual = 'start';
  if (values['manual-record']) options.manual = 'record';
  if (values['planning-root']) options.planningRoot = values['planning-root'];
  for (const [flag, [key, min]] of Object.entries(LIMITS)) {
    if (values[flag] === undefined) continue;
    const value = Number(values[flag]);
    if (!Number.isInteger(value) || value < min) {
      return {
        error: `--${flag} debe ser un entero mayor o igual que ${min}.`,
      };
    }
    options[key] = value;
  }
  // Un tope de corrida menor que el de una vuelta nunca permitiría lanzar ninguna.
  if (options.maxTotalCredits < options.maxCredits) {
    return {
      error:
        `--max-total-credits (${options.maxTotalCredits}) debe ser mayor o igual ` +
        `que --max-credits (${options.maxCredits}): con un tope menor no se ` +
        'podría lanzar ninguna vuelta.',
    };
  }
  return { options };
}

export function exitCode(state) {
  return EXIT_CODES[state] ?? 1;
}

const ENVIRONMENT_TIMEOUT_MS = 120_000;

function runEnvironmentCheck(cwd, env) {
  return command => {
    const run = spawnSync(command, {
      cwd,
      env,
      shell: true,
      encoding: 'utf8',
      timeout: ENVIRONMENT_TIMEOUT_MS,
    });
    return {
      code: run.status,
      output: `${run.stdout ?? ''}${run.stderr ?? ''}`,
      timedOut: run.error?.code === 'ETIMEDOUT',
    };
  };
}

// El entorno del proyecto (dependencias instaladas, servicios locales) lo decide un
// comando de su configuración: sale con 0 si está listo y, si no, imprime el motivo.
// Sin comando, el loop no comprueba el entorno; un comando que no termina a tiempo
// cuenta como entorno no listo.
export function environmentProblem(
  command,
  { cwd, env, run = runEnvironmentCheck(cwd, env) },
) {
  if (!command) return null;
  const { code, output, timedOut } = run(command);
  if (code === 0) return null;
  if (timedOut) {
    return {
      reason: `El comando del entorno (${command}) superó el tiempo máximo de ${
        ENVIRONMENT_TIMEOUT_MS / 1000
      } s.`,
    };
  }
  const reason = String(output ?? '').trim();
  return {
    reason: reason || `El entorno del proyecto no está listo (${command}).`,
  };
}

// En el esquema reducido que declara el proyecto la revisión independiente se
// exige solo en las tareas que llevan la marca `(revisión independiente: <motivo>)`;
// la última lleva `cierre`. Con otros esquemas se mantiene la revisión en cada tarea.
export const REVIEW_CLOSING = 'cierre';

// Las vueltas de la tarea de cierre incluyen el chequeo completo (~16 min) y la
// revisión independiente: el tope por defecto de una vuelta no alcanza.
export const CLOSING_TURN_TIMEOUT_MIN = 90;

export function turnTimeoutMin(minutes, review = null) {
  return review?.toLowerCase() === REVIEW_CLOSING
    ? Math.max(minutes, CLOSING_TURN_TIMEOUT_MIN)
    : minutes;
}

export function reviewMark(description) {
  const match = /\(revisi[oó]n independiente:\s*([^)]+)\)/i.exec(
    description ?? '',
  );
  return match ? match[1].trim() : null;
}

// Un cambio reducido sin revisión de cierre dejaría el diff completo sin revisar.
function closingReviewMissing(tasks) {
  return (
    Boolean(tasks?.length) &&
    tasks.at(-1).review?.toLowerCase() !== REVIEW_CLOSING
  );
}

// El loop reutiliza la instalación existente y nunca instala por su cuenta: si el
// entorno no corresponde, se detiene e indica la preparación necesaria. El entorno
// (`environment`, valor o función) se comprueba al final de lo que no ejecuta
// nada: un comando del proyecto no corre en una rama de entorno ni con cambios
// sin confirmar. `baseRef` (valor o función) informa si la referencia base de la
// configuración no existe: sin ella el chequeo de cierre no puede calcular el diff.
export function precondition({
  branch,
  dirty,
  apply,
  environment,
  baseRef,
  config,
}) {
  if (config.environmentBranches.includes(branch)) {
    return {
      state: 'error',
      reason: `El loop no corre en la rama de entorno ${branch}.`,
    };
  }
  if (dirty) {
    return {
      state: 'error',
      reason: 'El árbol de trabajo tiene cambios sin confirmar.',
    };
  }
  const missingBase = typeof baseRef === 'function' ? baseRef() : baseRef;
  if (missingBase?.reason) {
    return { state: 'error', reason: missingBase.reason };
  }
  const problem =
    typeof environment === 'function' ? environment() : environment;
  if (problem?.reason) {
    return { state: 'error', reason: problem.reason };
  }
  if (apply.error) return { state: 'error', reason: apply.error };
  if (apply.state === 'blocked') {
    return {
      state: 'bloqueado',
      reason: apply.message ?? 'OpenSpec reporta el cambio como bloqueado.',
    };
  }
  if (apply.schema === config.schema && closingReviewMissing(apply.tasks)) {
    return {
      state: 'error',
      reason:
        `La última tarea de un cambio ${config.schema} debe llevar la marca ` +
        `(revisión independiente: ${REVIEW_CLOSING}).`,
    };
  }
  return null;
}

export function sessionArgs({
  prompt,
  agent,
  allowedShell,
  planningRoot,
  maxCredits,
  mcpServers,
  model,
  usageFile,
  platform = process.platform,
}) {
  return [
    '-p',
    prompt,
    '--agent',
    agent,
    ...(model ? ['--model', model] : []),
    '--no-ask-user',
    '--trust-folder',
    '--output-format',
    'json',
    ...(usageFile ? ['--usage-output-file', usageFile] : []),
    '--add-dir',
    planningRoot,
    '--max-ai-credits',
    String(maxCredits),
    '--disable-builtin-mcps',
    ...mcpServers.flatMap(name => ['--disable-mcp-server', name]),
    '--allow-tool',
    ...allowedTools(platform, allowedShell),
    '--deny-tool',
    ...DENIED_TOOLS,
  ];
}

// Comandos que la sesión no pudo ejecutar por falta de permiso: sirven para
// ajustar la lista con datos en lugar de ampliarla a ciegas.
export function parseDenials(jsonl) {
  const commands = new Map();
  const denied = [];
  for (const line of jsonl.split(/\r?\n/)) {
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    const { toolCallId, toolName, success, result } = record.data ?? {};
    if (record.type === 'tool.execution_start') {
      commands.set(toolCallId, record.data.arguments?.command ?? toolName);
    } else if (
      record.type === 'tool.execution_complete' &&
      success === false &&
      /Permission .*denied/i.test(result?.content ?? '')
    ) {
      denied.push(commands.get(toolCallId) ?? '(desconocido)');
    }
  }
  return denied;
}

// La salida del comando puede traer credenciales: solo se usan los nombres y los
// errores no reproducen su contenido.
export function listMcpServers({ status, stdout }) {
  const fail = detail => ({
    ok: false,
    motivo: `No se pudo verificar la lista de servidores MCP (${detail}); no se inicia la sesión.`,
  });
  if (status !== 0) return fail('la consulta de copilot mcp list falló');
  let servers;
  try {
    servers = JSON.parse(stdout)?.mcpServers;
  } catch {
    servers = undefined;
  }
  if (!servers || typeof servers !== 'object' || Array.isArray(servers)) {
    return fail('la respuesta no se pudo interpretar');
  }
  return { ok: true, names: Object.keys(servers) };
}

// Causa probable de una sesión que terminó con error, a partir de su stderr y de los
// eventos de error de la salida JSON. Distingue lo que no es un fallo del código: sin
// cuota o sin sesión iniciada, relanzar vueltas solo repite el mismo error.
const SESSION_CAUSES = [
  [
    'cuota',
    /exceeded your (?:monthly )?quota|quota (?:exceeded|exhausted)|monthly quota|out of (?:premium )?requests/i,
  ],
  ['limite_tasa', /rate.?limit|too many requests|\b429\b/i],
  [
    'autenticacion',
    /not (?:logged in|authenticated)|authentication (?:failed|required)|unauthori[sz]ed|\b401\b|copilot login/i,
  ],
];
// Causas que no se resuelven con otra vuelta: la corrida se detiene.
export const FATAL_SESSION_CAUSES = ['cuota', 'autenticacion'];
const STDERR_TAIL = 20_000;

function sessionErrorEvents(stdout) {
  const messages = [];
  for (const line of String(stdout ?? '').split(/\r?\n/)) {
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    if (!/error/i.test(record?.type ?? '')) continue;
    const message =
      record.data?.message ?? record.data?.error ?? record.message ?? '';
    if (message) messages.push(String(message));
  }
  return messages;
}

export function diagnoseSession({ exitCode, stderr, stdout }) {
  if (exitCode === 0 || exitCode === null || exitCode === undefined) {
    return null;
  }
  const text = [...sessionErrorEvents(stdout), String(stderr ?? '')]
    .filter(Boolean)
    .join('\n');
  const causa =
    SESSION_CAUSES.find(([, pattern]) => pattern.test(text))?.[0] ??
    'desconocido';
  const { extracto, omitido } = safeDiagnostic(text, { limit: 500 });
  return { causa, extracto, ...(omitido ? { omitido } : {}) };
}

export function parseSessionResult(jsonl) {
  for (const line of jsonl.split(/\r?\n/).reverse()) {
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    if (record?.type !== 'result') continue;
    return {
      exitCode: record.exitCode ?? null,
      premiumRequests: record.usage?.premiumRequests ?? null,
      durationMs: record.usage?.sessionDurationMs ?? null,
      filesModified: record.usage?.codeChanges?.filesModified ?? null,
    };
  }
  return null;
}

export function validSubject(subject, branch) {
  if (subject.length > SUBJECT_LIMIT) return false;
  return COMMIT_TYPES.some(type => {
    const prefix = `${type}: [${branch}] `;
    return subject.startsWith(prefix) && subject.length > prefix.length;
  });
}

// Un rojo nuevo reemplaza la evidencia; la fecha cubre además una edición a mano.
function greenAfterRed(evidence) {
  return new Date(evidence.verde?.fecha) >= new Date(evidence.fecha);
}

// Auditoría determinista de la vuelta: no confía en lo que declare el orquestador.
export function auditTurn({
  branch,
  before,
  after,
  dirty,
  sessionOk,
  planningChanged,
  commits,
  evidence,
  block,
  guard,
  check,
  lite = false,
}) {
  const motivos = [];
  const pending = before.filter(task => !task.done);
  const first = pending[0]?.id ?? null;
  const doneAfter = new Set(
    after.filter(task => task.done).map(task => task.id),
  );
  const completed = pending
    .filter(task => doneAfter.has(task.id))
    .map(task => task.id);
  const unmarked = before
    .filter(task => task.done && !doneAfter.has(task.id))
    .map(task => task.id);
  const advanced = completed.length > 0;
  const task = advanced ? completed[0] : first;

  // Una sesión que no terminó bien no aporta avance aceptado. Si dejó cambios,
  // confirmaciones o casillas, se conservan para que la persona los reconcilie; si
  // no dejó nada, la vuelta simplemente cuenta sin avance.
  if (!sessionOk && (advanced || commits.length > 0 || dirty)) {
    motivos.push(
      'La sesión terminó sin éxito (tiempo agotado, tope de gasto o error) y dejó ' +
        'trabajo parcial: se conserva sin descartar para que la persona lo reconcilie.',
    );
  }
  if (planningChanged) {
    motivos.push('La vuelta modificó artefactos de planificación del cambio.');
  }
  // `tasks.md` queda fuera del hash de planificación: sin esta comprobación una
  // vuelta podría quitarse la revisión borrando la marca o agregando una tarea
  // después de la de cierre.
  const remarked = lite
    ? before
        .filter(
          old =>
            (old.review ?? null) !==
            (after.find(task => task.id === old.id)?.review ?? null),
        )
        .map(task => task.id)
    : [];
  if (remarked.length) {
    motivos.push(
      `La vuelta modificó la marca de revisión independiente de: ${remarked.join(
        ', ',
      )}.`,
    );
  }
  if (lite && closingReviewMissing(after)) {
    motivos.push(
      `La última tarea ya no lleva la marca (revisión independiente: ${REVIEW_CLOSING}).`,
    );
  }
  if (unmarked.length) {
    motivos.push(
      `La vuelta desmarcó tareas completadas: ${unmarked.join(', ')}.`,
    );
  }
  if (completed.length > 1) {
    motivos.push(
      `La vuelta completó más de una tarea: ${completed.join(', ')}.`,
    );
  } else if (advanced && task !== first) {
    motivos.push(
      `La tarea completada (${task}) no es la primera pendiente (${first}).`,
    );
  }
  if (block) motivos.push(`Tarea ${first} bloqueada: ${block}`);

  if (!advanced) {
    if (commits.length) {
      motivos.push('Hay una confirmación sin tarea completada.');
    }
    if (dirty) {
      motivos.push('Quedaron cambios sin confirmar sin tarea completada.');
    }
  } else {
    if (!evidence) {
      motivos.push(`La tarea ${task} no tiene evidencia de rojo ni exención.`);
    }
    const reviewRequired =
      !lite || Boolean(before.find(old => old.id === task)?.review);
    if (reviewRequired && evidence?.revision?.veredicto !== 'aprobado') {
      motivos.push('Falta el veredicto aprobatorio de la revisión.');
    }
    if (evidence && evidence.estado !== 'exenta' && !greenAfterRed(evidence)) {
      motivos.push(
        `La tarea ${task} no tiene evidencia del verde posterior al rojo ` +
          '(node scripts/agent-loop/tdd.mjs green).',
      );
    }
    if (!guard.ok) motivos.push(...guard.motivos);
    if (!check.ok) motivos.push('El chequeo de la vuelta no aprueba.');
    // Una tarea exenta que solo verifica (sin cambios) no tiene qué confirmar.
    const verifyOnly =
      evidence?.estado === 'exenta' && commits.length === 0 && !dirty;
    if (commits.length !== 1 && !verifyOnly) {
      motivos.push(`Se esperaba una confirmación y hay ${commits.length}.`);
    }
    for (const { subject } of commits) {
      if (!validSubject(subject, branch)) {
        motivos.push(`El asunto no cumple el formato: ${subject}`);
      }
    }
    if (dirty) {
      motivos.push('Quedaron cambios sin confirmar tras completar la tarea.');
    }
  }
  return { ok: motivos.length === 0, advanced, task, motivos };
}

export function decide({ pending, turn, maxTurns, stale, noProgress }) {
  if (pending === 0) return 'cerrar';
  if (stale >= noProgress) return 'estancado';
  if (turn >= maxTurns) return 'agotado';
  return 'seguir';
}

const roundCredits = value => Math.round(value * 100) / 100;

export function summarize({
  state,
  turns,
  completed,
  blocked,
  pending,
  credits,
}) {
  const list = ids => (ids.length ? ids.join(', ') : 'ninguna');
  return [
    `Estado: ${state}`,
    `Vueltas: ${turns}`,
    ...(credits ? [`Créditos: ${credits.spent} de ${credits.max}`] : []),
    `Completadas: ${list(completed)}`,
    `Bloqueadas: ${list(blocked)}`,
    `Pendientes: ${list(pending)}`,
  ].join('\n');
}

// Escribe en el registro sin lanzar: si no se puede escribir, la corrida se detiene y
// conserva todo el trabajo hecho.
function writeLog(deps, entry) {
  try {
    deps.appendLog(entry);
    return null;
  } catch (error) {
    return (
      `No se pudo escribir el registro de corridas (${error.message}). ` +
      'Se conserva el trabajo y no se continúa.'
    );
  }
}

function reportOmitted(deps, diagnostico, command) {
  if (diagnostico?.omitido) {
    deps.log(
      `Diagnóstico omitido del registro (${diagnostico.omitido}): ` +
        `reprodúcelo con ${command}.`,
    );
  }
}

// Auditoría y registro de una vuelta, compartidos por el loop y la vuelta manual:
// ambos escriben la misma entrada en el mismo registro.
// La planificación del cambio no es código de la vuelta.
const CHANGE_PLANNING = /(?:^|\/)openspec\//;

function settleTurn(
  deps,
  { branch, before, head, planning, startedAt, session, turn, origen },
) {
  const pending = before.filter(task => !task.done);
  const first = pending[0].id;
  const afterApply = deps.readApply();
  const after = afterApply.tasks ?? before;
  const completedNow = pending.find(
    task => after.find(other => other.id === task.id)?.done,
  );
  const task = completedNow?.id ?? first;
  const evidence = deps.readEvidence(task);
  const guard = completedNow
    ? deps.runGuard(task, head)
    : { ok: true, motivos: [] };
  // Si la guarda rechaza la vuelta o quedan cambios sin confirmar no se ejecuta el
  // chequeo: sus comandos salen de archivos del árbol (`.sdd/config.json`,
  // `package.json`) que la vuelta pudo cambiar. La auditoría rechaza la vuelta igual.
  const checkSkipped = completedNow && (!guard.ok || deps.isDirty());
  // La vuelta automática de cierre no ejecuta el chequeo de tarea: al terminarla, el
  // controlador ejecuta el completo (que lo incluye) y es la autoridad. La vuelta manual
  // no pasa por ese cierre y conserva el de tarea.
  const closingTurn =
    origen === 'automatica' &&
    before.find(item => item.id === completedNow?.id)?.review?.toLowerCase() ===
      REVIEW_CLOSING;
  const check =
    completedNow && !checkSkipped && !closingTurn
      ? deps.runCheck(head)
      : { ok: true };
  const audit = auditTurn({
    branch,
    before,
    after,
    dirty: deps.isDirty(),
    sessionOk: !session.timedOut && session.exitCode === 0,
    planningChanged: deps.planningHash() !== planning,
    commits: deps.commitsSince(head),
    evidence,
    block: deps.readBlock(first, startedAt),
    guard,
    check,
    lite: afterApply.schema === deps.config.schema,
  });
  const advanced = audit.ok && audit.advanced;
  let estado = 'rechazada';
  if (audit.ok) estado = advanced ? 'completada' : 'sin_avance';

  const diagnostico = check.ok ? null : diagnose(check.output);
  reportOmitted(deps, diagnostico, 'node scripts/agent-loop/check.mjs task');
  const onOmit = reason =>
    deps.log(
      `Texto omitido del registro (${reason}): posible contenido sensible.`,
    );
  (session.trazaOmitidos ?? []).forEach(onOmit);

  // Archivos que cambió la vuelta (commits y árbol). Los que ninguna edición trazada
  // explica pudieron escribirse por una vía que la traza no ve.
  const changed = (deps.changedFiles?.(head) ?? []).filter(
    file => !CHANGE_PLANNING.test(file),
  );
  const traced = session.rutasTrazadas ? new Set(session.rutasTrazadas) : null;
  const untraced = traced ? changed.filter(file => !traced.has(file)) : null;

  const entry = {
    tipo: 'vuelta',
    origen,
    fecha: startedAt.toISOString(),
    vuelta: turn,
    tarea: audit.task,
    avance: advanced,
    estado,
    evidencia: evidence?.estado ?? null,
    guardas: completedNow ? (guard.ok ? 'aprobado' : 'rechazado') : null,
    chequeo: completedNow
      ? checkSkipped
        ? 'omitido'
        : closingTurn
        ? 'cierre'
        : check.ok
        ? 'aprobado'
        : 'rechazado'
      : null,
    revision: evidence?.revision?.veredicto ?? null,
    duracionMs: session.durationMs ?? null,
    solicitudes: session.premiumRequests ?? null,
    creditos: session.creditos ?? null,
    creditosPorAgente: session.porAgente ?? null,
    denegaciones: sanitizeList(session.denegaciones, { length: 200, onOmit }),
    traza: session.traza ?? null,
    archivosSinTraza: untraced && sanitizeList(untraced, { onOmit }),
    pruebasCambiadas: sanitizeList(changed.filter(isTestFile), { onOmit }),
    tiempoExcedido: Boolean(session.timedOut),
    salida: session.exitCode ?? null,
    diagnosticoSesion: session.diagnosticoSesion ?? null,
    diagnostico,
    motivos: sanitizeList(audit.motivos, { length: 500, onOmit }),
  };
  return { audit, advanced, estado, after, entry };
}

// Candado del cambio: un solo loop por cambio. Dos loops a la vez lanzan vueltas
// sobre la misma tarea y se pisan la evidencia y el registro.
export const LOCK_FILE = path.join('loop', 'loop.lock');

function processAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

function readLockData(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

// Dueño vivo del candado, o null si no hay candado o su proceso ya terminó. En otro
// equipo no se puede comprobar el proceso: se trata como vivo.
export function lockHolder(
  file,
  { host = os.hostname(), isAlive = processAlive } = {},
) {
  if (!fs.existsSync(file)) return null;
  const data = readLockData(file);
  if (!data) return null;
  if (data.host && data.host !== host) return data;
  return isAlive(Number(data.pid)) ? data : null;
}

export function acquireLockFile(
  file,
  {
    pid = process.pid,
    host = os.hostname(),
    now = new Date(),
    isAlive = processAlive,
  } = {},
) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const content = JSON.stringify({ pid, host, inicio: now.toISOString() });
  try {
    fs.writeFileSync(file, content, { flag: 'wx' });
    return { ok: true };
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  const previous = readLockData(file) ?? {};
  const holder = lockHolder(file, { host, isAlive });
  if (holder) {
    const where =
      holder.host && holder.host !== host ? ` en el equipo ${holder.host}` : '';
    return {
      ok: false,
      motivo:
        `Otro loop (PID ${holder.pid}${where}, desde ${
          holder.inicio ?? '?'
        }) ` +
        'trabaja en este cambio: espera a que termine o detenlo. Si ese proceso ya ' +
        `no existe, borra ${file} y relanza.`,
    };
  }
  fs.writeFileSync(file, content);
  return {
    ok: true,
    aviso: `Se reemplazó el candado de un loop anterior que ya no corre (PID ${
      previous.pid ?? '?'
    }, desde ${previous.inicio ?? '?'}).`,
  };
}

export function releaseLockFile(file, pid = process.pid) {
  const data = readLockData(file);
  if (data && Number(data.pid) !== pid) return;
  fs.rmSync(file, { force: true });
}

// Vuelta manual: `start` anota el punto de partida y `record` audita y registra la
// vuelta con la misma auditoría y el mismo registro que una vuelta del loop.
export async function runManual(deps, mode) {
  const { log } = deps;
  const stop = (state, reason) => {
    log(reason);
    return { state, reason };
  };
  // Una sesión lanzada por el controlador ya es una vuelta automática: él la
  // audita y la registra. Se rechaza antes de leer o escribir nada.
  if (deps.insideLoop?.()) {
    return stop(
      'error',
      'Esta sesión es una vuelta automática del loop: no se inicia ni se ' +
        'registra una vuelta manual. El controlador audita y registra la vuelta.',
    );
  }
  const apply = deps.readApply();
  const failed = precondition({
    branch: deps.branch(),
    dirty: mode === 'start' ? deps.isDirty() : false,
    apply,
    // Al registrar, el trabajo de la vuelta ya está en el árbol (también un
    // cambio de la configuración): no se ejecuta ningún comando del proyecto.
    environment: mode === 'start' ? () => deps.checkEnvironment?.() : undefined,
    baseRef: mode === 'start' ? () => deps.checkBaseRef?.() : undefined,
    config: deps.config,
  });
  if (failed) return stop(failed.state, failed.reason);

  if (mode === 'start') {
    const holder = deps.lockHolder?.();
    if (holder) {
      return stop(
        'error',
        `Un loop (PID ${holder.pid}${
          holder.host ? ` en ${holder.host}` : ''
        }) trabaja en este cambio: no se inicia una vuelta manual a la vez.`,
      );
    }
    const tasks = (apply.tasks ?? []).map(({ id, done, review }) => ({
      id,
      done,
      review: review ?? null,
    }));
    const first = tasks.find(task => !task.done);
    if (!first) {
      log('No hay tareas pendientes: no se inicia una vuelta manual.');
      return { state: 'sin_trabajo' };
    }
    deps.saveManualStart({
      task: first.id,
      head: deps.head(),
      planning: deps.planningHash(),
      startedAt: new Date().toISOString(),
      tasks,
    });
    log(
      `Vuelta manual iniciada: tarea ${first.id}. Al terminar: --manual-record.`,
    );
    return { state: 'iniciada', task: first.id };
  }

  const start = deps.readManualStart();
  if (!start) {
    return stop(
      'error',
      'No hay una vuelta manual iniciada: ejecuta primero --manual-start.',
    );
  }
  const settled = settleTurn(deps, {
    branch: deps.branch(),
    before: start.tasks,
    head: start.head,
    planning: start.planning,
    startedAt: new Date(start.startedAt),
    session: { exitCode: 0, timedOut: false },
    turn: null,
    origen: 'manual',
  });
  const writeError = writeLog(deps, settled.entry);
  if (writeError) return stop('error', writeError);
  deps.clearManualStart();
  if (!settled.audit.ok) {
    return stop('bloqueado', settled.audit.motivos.join(' '));
  }
  log(`Vuelta manual: ${settled.estado}`);
  return { state: 'registrada', estado: settled.estado };
}

export async function runLoop(deps) {
  const { options, log } = deps;
  const branch = deps.branch();
  let apply = deps.readApply();
  const initiallyDone = new Set(
    (apply.tasks ?? []).filter(task => task.done).map(task => task.id),
  );
  const blocked = [];
  let turns = 0;
  let stale = 0;
  // Consumo de esta corrida: relanzar el loop empieza de nuevo en cero.
  let spent = 0;
  let preconditionsPassed = false;
  let locked = false;

  const finish = (state, reason) => {
    if (locked) {
      locked = false;
      try {
        deps.releaseLock?.();
      } catch (error) {
        log(`No se pudo liberar el candado del cambio (${error.message}).`);
      }
    }
    const tasks = apply.tasks ?? [];
    if (reason) log(reason);
    log(
      summarize({
        state,
        turns,
        credits: { spent: roundCredits(spent), max: options.maxTotalCredits },
        completed: tasks
          .filter(task => task.done && !initiallyDone.has(task.id))
          .map(task => task.id),
        blocked,
        pending: tasks.filter(task => !task.done).map(task => task.id),
      }),
    );
    // Informe de auditoría de la corrida: no en una simulación ni cuando falla una
    // precondición (aún no hay corrida que informar).
    if (!options.dryRun && preconditionsPassed) {
      reportAudit();
    }
    return reason ? { state, reason } : { state };
  };

  // La QA de interfaz queda fuera del loop; el informe se muestra antes de ella y se puede
  // volver a pedir después, ya con la evidencia de `loop/qa.md`.
  const reportAudit = () => {
    if (!deps.auditReport) return;
    const rerun = `node scripts/agent-loop/audit.mjs --change ${options.change}`;
    try {
      const report = deps.auditReport();
      if (!report) return;
      log(
        [
          '',
          'Informe de auditoría (antes de la QA de interfaz):',
          report,
          '',
          'QA de interfaz: pide al agente sdd-qa que la ejecute, o hazla tú y registra la ' +
            'evidencia en loop/qa.md del cambio. Después vuelve a ver este informe, ya con ' +
            `la evidencia de QA, con: ${rerun}`,
        ].join('\n'),
      );
    } catch (error) {
      log(
        `No se pudo generar el informe de auditoría (${error.message}); ` +
          `ejecútalo con: ${rerun}`,
      );
    }
  };

  const failed = precondition({
    branch,
    dirty: deps.isDirty(),
    apply,
    environment: () => deps.checkEnvironment?.(),
    baseRef: () => deps.checkBaseRef?.(),
    config: deps.config,
  });
  if (failed) return finish(failed.state, failed.reason);
  if (!options.dryRun && deps.acquireLock) {
    const lock = deps.acquireLock();
    if (!lock.ok) return finish('error', lock.motivo);
    locked = true;
    if (lock.aviso) log(lock.aviso);
  }
  preconditionsPassed = true;

  // Chequeo completo del cierre, con el árbol al que corresponde: queda en el
  // registro y en la evidencia, donde el revisor y la auditoría ven si sigue vigente.
  // Un chequeo aprobado para el mismo árbol no se repite (el árbol de git no cambia
  // si la vuelta solo tocó la planificación ignorada).
  const closingCheck = fase => {
    const arbol = deps.tree();
    const saved = deps.readClosingCheck();
    const reused =
      Boolean(arbol) &&
      saved?.resultado === 'aprobado' &&
      saved.arbol === arbol;
    if (reused && fase === 'previa') return { ok: true, reused };
    let full = { ok: true };
    if (!reused) {
      log(
        fase === 'previa'
          ? 'Verificación completa previa a la revisión de cierre...'
          : 'Verificación de cierre...',
      );
      full = deps.runFullCheck();
    } else {
      log(
        'Verificación de cierre: se reutiliza el chequeo aprobado del mismo árbol.',
      );
    }
    const diagnostico = full.ok ? null : diagnose(full.output);
    reportOmitted(deps, diagnostico, 'node scripts/agent-loop/check.mjs full');
    const record = {
      fecha: new Date().toISOString(),
      commit: deps.head(),
      arbol,
      fase,
      resultado: full.ok ? 'aprobado' : 'rechazado',
    };
    const writeError = writeLog(deps, {
      tipo: 'cierre',
      ...record,
      ...(reused ? { reutilizado: true } : {}),
      diagnostico,
    });
    try {
      deps.saveClosingCheck({
        ...record,
        comprobacion: diagnostico?.comprobacion ?? null,
      });
    } catch (error) {
      log(
        `No se pudo guardar el chequeo de cierre en la evidencia (${error.message}).`,
      );
    }
    return { ...full, writeError };
  };

  const close = () => {
    if (options.dryRun) {
      log(
        'Simulación: sin tareas pendientes; no se ejecuta la verificación de cierre.',
      );
      return finish('sin_trabajo');
    }
    if (turns === 0 && deps.closingApproved(deps.head())) {
      return finish('sin_trabajo');
    }
    const full = closingCheck('final');
    if (full.writeError) return finish('error', full.writeError);
    if (full.ok) return finish('completado');
    const output = (full.output ?? '').slice(-OUTPUT_LIMIT);
    return finish('bloqueado', `La verificación de cierre falló: ${output}`);
  };

  for (;;) {
    const pending = apply.tasks.filter(task => !task.done);
    const step = decide({
      pending: pending.length,
      turn: turns,
      maxTurns: options.maxTurns,
      stale,
      noProgress: options.noProgress,
    });
    if (step === 'cerrar') return close();
    if (step !== 'seguir') return finish(step);
    if (options.dryRun) {
      log(
        `Simulación: ${pending.length} tareas pendientes; ` +
          `la siguiente es ${pending[0].id}. No se lanza ninguna sesión.`,
      );
      return finish('simulacion');
    }

    // Se mide contra el peor caso de la vuelta siguiente: así el consumo no supera
    // el tope salvo que una vuelta exceda su propio `--max-ai-credits`.
    if (spent + options.maxCredits > options.maxTotalCredits) {
      return finish(
        'creditos_agotados',
        `Tope de créditos de la corrida: se consumieron ${roundCredits(
          spent,
        )} ` +
          `de ${options.maxTotalCredits} y otra vuelta podría gastar hasta ` +
          `${options.maxCredits}. Relanza el loop o sube --max-total-credits.`,
      );
    }

    // Sin la lista verificada no se puede garantizar que la sesión arranque sin
    // los servidores MCP de la persona.
    const mcp = deps.checkMcp();
    if (!mcp.ok) return finish('error', mcp.motivo);

    // La revisión de cierre es la pasada más cara: se paga solo si el chequeo
    // completo ya aprueba. Si cae, la persona decide sin gastar la sesión.
    if (pending[0].review?.toLowerCase() === REVIEW_CLOSING) {
      const previa = closingCheck('previa');
      if (previa.writeError) return finish('error', previa.writeError);
      if (!previa.ok) {
        blocked.push(pending[0].id);
        const output = (previa.output ?? '').slice(-OUTPUT_LIMIT);
        return finish(
          'bloqueado',
          'La verificación completa falló antes de la revisión de cierre; no se ' +
            `lanzó la sesión: ${output}`,
        );
      }
    }

    turns += 1;
    const first = pending[0].id;
    const head = deps.head();
    const planning = deps.planningHash();
    const startedAt = new Date();
    log(`Vuelta ${turns}: tarea ${first}`);
    const session = await deps.runSession({
      turn: turns,
      task: first,
      review: pending[0].review ?? null,
    });
    spent += session.creditos ?? options.maxCredits;

    if (session.timedOut && session.terminationConfirmed === false) {
      const pid = Number.isInteger(session.pendingPid)
        ? String(session.pendingPid)
        : 'desconocido';
      const action =
        session.terminationReason === 'failed'
          ? 'Falló la terminación'
          : 'No se confirmó la detención';
      const reason =
        `${action} de la sesión (PID ${pid}); ` +
        'revisa el proceso pendiente y conserva el trabajo antes de continuar.';
      const writeError = writeLog(deps, {
        tipo: 'vuelta',
        origen: 'automatica',
        fecha: startedAt.toISOString(),
        vuelta: turns,
        tarea: first,
        avance: null,
        estado: 'bloqueada',
        tiempoExcedido: true,
        procesoPendiente: pid,
        motivos: [reason],
      });
      blocked.push(first);
      return finish(
        'bloqueado',
        writeError ? `${reason} ${writeError}` : reason,
      );
    }

    const settled = settleTurn(deps, {
      branch,
      before: apply.tasks,
      head,
      planning,
      startedAt,
      session,
      turn: turns,
      origen: 'automatica',
    });
    const { audit, advanced, estado, after } = settled;
    const writeError = writeLog(deps, settled.entry);
    apply = { ...apply, tasks: after };
    if (writeError) return finish('error', writeError);

    if (!audit.ok) {
      blocked.push(audit.task);
      return finish('bloqueado', audit.motivos.join(' '));
    }
    const causa = session.diagnosticoSesion?.causa;
    if (FATAL_SESSION_CAUSES.includes(causa)) {
      return finish(
        'error',
        `La sesión terminó con error por ${
          causa === 'cuota' ? 'cuota de Copilot agotada' : 'autenticación'
        } (${
          session.diagnosticoSesion.extracto ?? 'sin extracto'
        }). No es un ` +
          'fallo del código: otra vuelta repetiría el error. Resuélvelo y relanza el loop.',
      );
    }
    stale = advanced ? 0 : stale + 1;
    log(`Vuelta ${turns}: ${estado}`);
  }
}

export function parseApplyResponse({ status, stdout, stderr, planningRoot }) {
  let data;
  try {
    data = JSON.parse(stdout);
  } catch {
    return {
      error:
        'OpenSpec no devolvió un resultado legible. Verifica que la CLI OpenSpec esté instalada y disponible en PATH. ' +
        `${stderr ?? ''}`,
    };
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { error: 'OpenSpec devolvió una respuesta inválida.' };
  }
  const failure = Array.isArray(data.status)
    ? data.status.find(item => item.severity === 'error')
    : undefined;
  if (failure) return { error: failure.message };
  if (status !== 0) {
    return { error: `OpenSpec falló con código ${status ?? 'desconocido'}.` };
  }
  if (
    typeof data.root?.path !== 'string' ||
    !samePath(data.root.path, planningRoot)
  ) {
    return {
      error: 'OpenSpec no confirmó la raíz de planificación seleccionada.',
    };
  }
  if (
    typeof data.state !== 'string' ||
    (!Array.isArray(data.tasks) && data.state !== 'blocked')
  ) {
    return { error: 'OpenSpec devolvió un estado o tareas incompletos.' };
  }
  return {
    state: data.state,
    message: data.instruction,
    schema: data.schemaName,
    tasks: (data.tasks ?? []).map(task => ({
      id: task.description.split(' ')[0],
      done: task.done,
      review: reviewMark(task.description),
    })),
  };
}

function readApplyFrom(planningRoot, change) {
  const run = spawnSync(
    `openspec instructions apply --change ${change} --json`,
    {
      cwd: planningRoot,
      shell: true,
      encoding: 'utf8',
      env: { ...process.env, OPENSPEC_TELEMETRY: '0' },
    },
  );
  return parseApplyResponse({ ...run, planningRoot });
}

function hashPlanning(changeDir) {
  const hash = createHash('sha256');
  const visit = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      const relative = path.relative(changeDir, file);
      if (relative === 'tasks.md' || relative === 'loop') continue;
      if (entry.isDirectory()) visit(file);
      else hash.update(relative).update(fs.readFileSync(file));
    }
  };
  visit(changeDir);
  return hash.digest('hex');
}

export function readLog(changeDir) {
  const file = path.join(changeDir, LOG_FILE);
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .filter(Boolean)
    .map(line => JSON.parse(line));
}

const alive = pid => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

// Espera síncrona y breve a que la raíz desaparezca tras cerrar el árbol.
function waitUntilGone(pid, timeoutMs) {
  const pause = new Int32Array(new SharedArrayBuffer(4));
  for (let waited = 0; alive(pid) && waited < timeoutMs; waited += 50) {
    Atomics.wait(pause, 0, 0, 50);
  }
  return !alive(pid);
}

export function killTree(child) {
  if (!Number.isInteger(child.pid) || child.pid <= 0) return false;
  if (process.platform === 'win32') {
    // `taskkill /T` cierra el árbol sin enumerar todos los procesos del sistema, que con
    // Jest o `tsc` en marcha tardaba más que el tope. Informa error por los procesos que
    // salen solos mientras tanto (workers de Jest): lo que importa es que la raíz termine.
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
      windowsHide: true,
      timeout: 15000,
    });
    return waitUntilGone(child.pid, 3000);
  }
  try {
    process.kill(-child.pid, 'SIGTERM');
    return true;
  } catch {
    return false;
  }
}

const TERMINATION_WAIT_MS = 10000;

export function runSessionWith({
  cwd,
  args,
  timeoutMs,
  usageFile,
  loopEnvVar,
  envAllow = [],
  spawnSession = () =>
    spawn('copilot', args, {
      cwd,
      env: sessionEnv(process.env, { loopEnvVar, allow: envAllow }),
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
    }),
  terminate = killTree,
  confirmationWaitMs = TERMINATION_WAIT_MS,
  echoStderr = chunk => process.stderr.write(chunk),
}) {
  return new Promise(resolve => {
    const child = spawnSession();
    let output = '';
    let stderr = '';
    let timedOut = false;
    let finished = false;
    let confirmationTimer;
    const timer = setTimeout(() => {
      timedOut = true;
      let terminated = false;
      try {
        terminated = terminate(child);
      } catch {
        terminated = false;
      }
      if (!terminated) {
        done(null, false, 'failed');
      } else if (!finished) {
        confirmationTimer = setTimeout(
          () => done(null, false, 'unconfirmed'),
          confirmationWaitMs,
        );
      }
    }, timeoutMs);
    child.stdout.on('data', chunk => {
      output += chunk;
    });
    // La persona sigue viendo el stderr en la consola; el controlador guarda la cola
    // para diagnosticar una salida con error.
    child.stderr?.on('data', chunk => {
      echoStderr(chunk);
      stderr = `${stderr}${chunk}`.slice(-STDERR_TAIL);
    });
    const done = (code, terminationConfirmed = true, terminationReason) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      clearTimeout(confirmationTimer);
      if (timedOut && !terminationConfirmed) {
        child.unref?.();
        child.stdout.unref?.();
        child.stderr?.unref?.();
        resolve({
          exitCode: null,
          timedOut: true,
          terminationConfirmed: false,
          terminationReason,
          pendingPid: child.pid,
        });
        return;
      }
      const result = parseSessionResult(output);
      let usage = null;
      try {
        usage = parseUsage(fs.readFileSync(usageFile, 'utf8'));
      } catch {
        // Sin archivo de consumo (sesión interrumpida): se registra sin créditos.
      }
      fs.rmSync(usageFile, { force: true });
      const traceOmitted = [];
      const exitCode = timedOut ? null : result?.exitCode ?? code;
      const traza = buildTrace(output, {
        root: cwd,
        onOmit: reason => traceOmitted.push(reason),
      });
      resolve({
        exitCode,
        timedOut,
        terminationConfirmed,
        diagnosticoSesion: diagnoseSession({
          exitCode,
          stderr,
          stdout: output,
        }),
        premiumRequests: result?.premiumRequests ?? null,
        durationMs: result?.durationMs ?? null,
        creditos: usage?.creditos ?? null,
        porAgente: usage?.porAgente ?? null,
        denegaciones: parseDenials(output),
        traza,
        trazaOmitidos: traceOmitted,
        // Sin eventos no hay con qué comparar los archivos cambiados.
        rutasTrazadas: traza.omitido
          ? undefined
          : tracedPaths(output, { root: cwd }),
      });
    };
    child.on('error', () => {
      if (!timedOut) done(1);
    });
    child.on('close', code => done(code));
  });
}

// Guarda de una vuelta: compara lo confirmado desde `head` con las rutas
// restringidas del loop y del proyecto. Sin detección de renombres: un archivo
// protegido renombrado aparece como borrado de su ruta de origen.
export function runGuardSince({ cwd, changeDir, task, head, config }) {
  const names = filter =>
    gitList(cwd, [
      'diff',
      '--name-only',
      '--no-renames',
      '-z',
      ...filter,
      head,
      'HEAD',
    ]);
  const deleted = new Set(names(['--diff-filter=D']));
  const changed = names([]).map(file => ({
    path: file,
    deleted: deleted.has(file),
  }));
  return runGuard({
    cwd,
    changeDir,
    task,
    changed,
    restrictedPaths: config.restrictedPaths,
  });
}

function realDeps({ options, cwd, planningRoot, config }) {
  const changeDir = path.join(
    planningRoot,
    'openspec',
    'changes',
    options.change,
  );
  const branch = git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
  const model = options.model ?? DEFAULT_MODEL;
  const controllerEnv = checkEnv(process.env, config.sessionEnv ?? []);
  const manualFile = path.join(changeDir, MANUAL_FILE);
  const lockFile = path.join(changeDir, LOCK_FILE);
  let mcp;
  const mcpList = () => {
    mcp ??= listMcpServers(
      spawnSync('copilot', ['mcp', 'list', '--json'], { encoding: 'utf8' }),
    );
    return mcp;
  };

  return {
    options,
    config,
    branch: () => branch,
    acquireLock: () => acquireLockFile(lockFile),
    releaseLock: () => releaseLockFile(lockFile),
    lockHolder: () => lockHolder(lockFile),
    isDirty: () => git(cwd, ['status', '--porcelain']).trim() !== '',
    head: () => git(cwd, ['rev-parse', 'HEAD']).trim(),
    checkBaseRef: () => {
      const reason = baseRefProblem(cwd, config.baseRef);
      return reason ? { reason } : null;
    },
    checkEnvironment: () =>
      environmentProblem(config.environment?.check, {
        cwd,
        env: controllerEnv,
      }),
    readApply: () => readApplyFrom(planningRoot, options.change),
    planningHash: () => hashPlanning(changeDir),
    checkMcp: () => {
      const { ok, motivo } = mcpList();
      return ok ? { ok } : { ok, motivo };
    },
    runSession: ({ turn, task, review }) => {
      const mcpServers = mcpList().names;
      const usageFile = path.join(
        os.tmpdir(),
        `sdd-loop-uso-${process.pid}-${turn}.json`,
      );
      return runSessionWith({
        cwd,
        usageFile,
        loopEnvVar: config.loopEnvVar,
        envAllow: config.sessionEnv ?? [],
        args: sessionArgs({
          prompt: buildPrompt({
            change: options.change,
            changeDir,
            planningRoot,
            branch,
            task,
          }),
          agent: config.agent,
          allowedShell: config.allowedShell,
          planningRoot,
          maxCredits: options.maxCredits,
          mcpServers,
          model,
          usageFile,
        }),
        timeoutMs: turnTimeoutMin(options.turnTimeoutMin, review) * 60_000,
      });
    },
    commitsSince: head =>
      git(cwd, ['log', '--format=%s', `${head}..HEAD`])
        .split(/\r?\n/)
        .filter(Boolean)
        .map(subject => ({ subject })),
    changedFiles: head => {
      try {
        return [
          ...new Set([
            ...gitList(cwd, ['diff', '--name-only', '-z', head]),
            ...gitList(cwd, [
              'ls-files',
              '--others',
              '--exclude-standard',
              '-z',
            ]),
          ]),
        ];
      } catch {
        return [];
      }
    },
    readEvidence: task => readEvidence(changeDir, task),
    readBlock: (task, since) => {
      const block = readEvidence(changeDir, task)?.bloqueo;
      return block && new Date(block.fecha) >= since ? block.motivo : null;
    },
    runGuard: (task, head) =>
      runGuardSince({ cwd, changeDir, task, head, config }),
    runCheck: head => spawnCheck(cwd, ['task', '--base', head], controllerEnv),
    runFullCheck: () => spawnCheck(cwd, ['full'], controllerEnv),
    closingApproved: head => {
      const last = readLog(changeDir).at(-1);
      return (
        last?.tipo === 'cierre' &&
        last.fase !== 'previa' &&
        last.resultado === 'aprobado' &&
        last.commit === head
      );
    },
    tree: () => {
      try {
        return git(cwd, ['rev-parse', 'HEAD^{tree}']).trim();
      } catch {
        return null;
      }
    },
    readClosingCheck: () => readClosingCheck(changeDir),
    saveClosingCheck: entry => saveClosingCheck(changeDir, entry),
    appendLog: entry => {
      const file = path.join(changeDir, LOG_FILE);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.appendFileSync(file, `${JSON.stringify(entry)}\n`);
    },
    // Informe de auditoría del cambio para mostrar al terminar; null si aún no hay
    // vueltas registradas.
    auditReport: () => {
      const result = runAudit({
        changeDir,
        cwd,
        liteSchema: config.schema,
      });
      return result.ok ? result.output : null;
    },
    saveManualStart: data => {
      fs.mkdirSync(path.dirname(manualFile), { recursive: true });
      fs.writeFileSync(manualFile, JSON.stringify(data));
    },
    readManualStart: () => {
      try {
        return JSON.parse(fs.readFileSync(manualFile, 'utf8'));
      } catch {
        return null;
      }
    },
    clearManualStart: () => fs.rmSync(manualFile, { force: true }),
    insideLoop: () => insideLoop(config.loopEnvVar),
    log: console.log,
  };
}

async function main() {
  const { options, error } = parseOptions(process.argv.slice(2));
  const fail = reason => {
    console.error(reason);
    console.log('Estado: error');
    return exitCode('error');
  };
  if (error) return fail(error);

  const cwd = process.cwd();
  let config;
  try {
    config = loadConfig(cwd);
  } catch (error) {
    return fail(error.message);
  }
  const {
    root,
    error: rootError,
    notice,
  } = findPlanningRoot(cwd, options.planningRoot);
  if (!root) return fail(rootError);
  if (notice) console.error(notice);
  const deps = realDeps({ options, cwd, planningRoot: root, config });
  if (options.manual) {
    const { state } = await runManual(deps, options.manual);
    console.log(`Estado: ${state}`);
    return exitCode(state);
  }
  const { state } = await runLoop(deps);
  return exitCode(state);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  process.exitCode = await main();
}
