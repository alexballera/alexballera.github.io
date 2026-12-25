// Informe de auditoría de una tarea del loop SDD + TDD: reúne lo que el loop ya
// registró (vueltas, evidencia y commits) para ver qué hizo cada vuelta, dónde se
// gastó y por qué falló.
//
// Es código local porque lee los registros del propio loop y el historial de git del
// repositorio; no contiene lógica de dominio de ningún proyecto. Solo lee: no escribe en el
// cambio ni modifica git. No estima lo que falta: un dato ausente se informa como
// ausente.

import console from 'node:console';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

import { loadConfig } from './config.mjs';
import { git } from './exec.mjs';
import { REVIEW_CLOSING, reviewMark } from './loop.mjs';
import { findPlanningRoot } from './planning.mjs';
import {
  MAX_TOTAL_REVIEW_PASSES,
  isTestFile,
  readClosingCheck,
  readEvidence,
  requiresMutations,
} from './tdd.mjs';

const LOG_FILE = 'loop/run-log.jsonl';

// Nombre completo del agente, con o sin el prefijo `sdd`: un agente ajeno cuyo
// nombre solo contiene el rol no cuenta.
const ROLES = {
  autor: /^(sdd[ -])?(tester|test[ -]?author)$/i,
  programador: /^(sdd[ -])?(programador|programmer)$/i,
  revisor: /^(sdd[ -])?(revisor|reviewer)$/i,
};

const round = (value, digits) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

const time = value => Date.parse(value);
const before = (a, b) => Boolean(a && b) && time(a) < time(b);

function creditsByAgent(porAgente, total) {
  if (!porAgente) return null;
  const sum =
    total ?? Object.values(porAgente).reduce((acc, value) => acc + value, 0);
  return Object.entries(porAgente).map(([agente, creditos]) => ({
    agente,
    creditos,
    porcentaje: sum > 0 ? round((creditos * 100) / sum, 1) : 0,
  }));
}

function describeTrace(traza) {
  if (!traza) {
    return {
      traza: 'sin_traza',
      agentes: null,
      orquestadorEdito: null,
      ediciones: [],
      escriturasTerminal: [],
    };
  }
  if (traza.omitido) {
    return {
      traza: traza.omitido,
      agentes: null,
      orquestadorEdito: null,
      ediciones: [],
      escriturasTerminal: [],
    };
  }
  return {
    traza: 'disponible',
    agentes: traza.agentes ?? [],
    orquestadorEdito: Boolean(traza.orquestadorEdito),
    ediciones: traza.ediciones ?? [],
    escriturasTerminal: traza.escriturasTerminal ?? [],
  };
}

function describeTurn(entry) {
  const trace = describeTrace(entry.traza);
  return {
    vuelta: entry.vuelta ?? null,
    origen: entry.origen ?? null,
    fecha: entry.fecha ?? null,
    estado: entry.estado ?? null,
    duracionMs: entry.duracionMs ?? null,
    creditos: entry.creditos ?? null,
    creditosPorAgente: creditsByAgent(entry.creditosPorAgente, entry.creditos),
    agentes: trace.agentes,
    traza: trace.traza,
    orquestadorEdito: trace.orquestadorEdito,
    ediciones: trace.ediciones,
    escriturasTerminal: trace.escriturasTerminal,
    archivosSinTraza: entry.archivosSinTraza ?? null,
    pruebasCambiadas: entry.pruebasCambiadas ?? null,
    denegaciones: entry.denegaciones ?? [],
    motivos: entry.motivos ?? [],
    comprobacion: entry.diagnostico?.comprobacion ?? null,
    diagnosticoSesion: entry.diagnosticoSesion ?? null,
  };
}

// La confirmación es el primer commit entre el inicio de la vuelta que cerró la
// tarea y el inicio de la siguiente: el asunto del commit no lleva la tarea.
function findConfirmation({ turns, entries, commits }) {
  const closing = turns.filter(entry => entry.estado === 'completada').at(-1);
  if (!closing) return null;
  const all = entries.filter(entry => entry.tipo === 'vuelta');
  const next = all[all.indexOf(closing) + 1];
  return (
    [...commits]
      .sort((a, b) => time(a.fecha) - time(b.fecha))
      .find(
        commit =>
          time(commit.fecha) >= time(closing.fecha) &&
          (!next || time(commit.fecha) < time(next.fecha)),
      ) ?? null
  );
}

function buildPhases(evidence, confirmation) {
  const phases = [];
  if (evidence?.estado === 'exenta') {
    phases.push({
      fase: 'exencion',
      fecha: evidence.fecha,
      motivo: evidence.motivo ?? null,
    });
  } else if (evidence?.fecha) {
    phases.push({ fase: 'rojo', fecha: evidence.fecha });
  }
  if (evidence?.verde)
    phases.push({ fase: 'verde', fecha: evidence.verde.fecha });
  if (evidence?.revision) {
    const { veredicto, rondas, fecha, notas, pasadasTotales, informe } =
      evidence.revision;
    phases.push({
      fase: 'revision',
      fecha,
      veredicto,
      rondas,
      notas: notas ?? null,
      pasadasTotales: pasadasTotales ?? null,
      informe: informe ?? null,
    });
  }
  if (confirmation) {
    phases.push({
      fase: 'confirmacion',
      fecha: confirmation.fecha,
      asunto: confirmation.asunto,
    });
  }
  if (evidence?.bloqueo) {
    phases.push({
      fase: 'bloqueo',
      fecha: evidence.bloqueo.fecha,
      motivo: evidence.bloqueo.motivo,
      informe: evidence.bloqueo.informe ?? null,
    });
  }
  return phases;
}

function phaseAnomalies(phases) {
  const date = name => phases.find(item => item.fase === name)?.fecha;
  const [red, green, review, commit] = [
    'rojo',
    'verde',
    'revision',
    'confirmacion',
  ].map(date);
  const found = [];
  if (before(green, red))
    found.push({ tipo: 'verde_antes_del_rojo', rojo: red, verde: green });
  if (before(review, green)) {
    found.push({
      tipo: 'revision_antes_del_verde',
      verde: green,
      revision: review,
    });
  }
  if (before(commit, review)) {
    found.push({
      tipo: 'confirmacion_antes_de_la_revision',
      revision: review,
      confirmacion: commit,
    });
  }
  return found;
}

function outOfOrder(agentes, exempt) {
  const first = role => agentes.findIndex(name => ROLES[role].test(name));
  const [author, programmer, reviewer] = [
    'autor',
    'programador',
    'revisor',
  ].map(first);
  if (programmer >= 0 && reviewer >= 0 && reviewer < programmer) return true;
  return !exempt && author >= 0 && programmer >= 0 && programmer < author;
}

function turnAnomalies(turn, exempt) {
  const found = [];
  if (turn.traza !== 'disponible') {
    found.push({
      tipo: 'sin_traza',
      vuelta: turn.vuelta,
      motivo: turn.traza,
      ...(turn.pruebasCambiadas?.length
        ? { pruebas: turn.pruebasCambiadas }
        : {}),
    });
  }
  if (turn.creditos === null)
    found.push({ tipo: 'sin_creditos', vuelta: turn.vuelta });
  if (turn.orquestadorEdito) {
    found.push({
      tipo: 'orquestador_edito',
      vuelta: turn.vuelta,
      rutas: turn.ediciones,
      terminal: turn.escriturasTerminal,
    });
    const tests = turn.ediciones.filter(isTestFile);
    if (tests.length > 0) {
      found.push({
        tipo: 'orquestador_edito_pruebas',
        vuelta: turn.vuelta,
        rutas: tests,
      });
    }
  }
  if (turn.archivosSinTraza?.length > 0) {
    found.push({
      tipo: 'edicion_no_trazada',
      vuelta: turn.vuelta,
      rutas: turn.archivosSinTraza,
    });
  }
  if (turn.agentes && outOfOrder(turn.agentes, exempt)) {
    found.push({
      tipo: 'agentes_fuera_de_orden',
      vuelta: turn.vuelta,
      agentes: turn.agentes,
    });
  }
  return found;
}

// Qué exigía el esquema para esta tarea: en el esquema reducido del proyecto solo
// las tareas con marca (y la última, con `cierre`); con otro esquema, todas. Sin
// esquema o sin la tarea en `tasks.md` no se estima.
function reviewRequirement(plan) {
  const { schema, description, liteSchema } = plan ?? {};
  if (!schema || typeof description !== 'string') {
    return { exigida: null, motivo: 'sin_dato' };
  }
  if (schema !== liteSchema) {
    return { exigida: true, motivo: 'esquema', esquema: schema };
  }
  const mark = reviewMark(description);
  if (!mark) return { exigida: false, motivo: 'sin_marca' };
  if (mark.toLowerCase() === REVIEW_CLOSING) {
    return { exigida: true, motivo: 'cierre' };
  }
  return { exigida: true, motivo: 'escalador', marca: mark };
}

function summarizeCredits(turns) {
  const known = turns.filter(turn => turn.creditos !== null);
  const sum = list => list.reduce((acc, turn) => acc + turn.creditos, 0);
  const byAgent = new Map();
  for (const turn of turns) {
    for (const { agente, creditos } of turn.creditosPorAgente ?? []) {
      byAgent.set(agente, (byAgent.get(agente) ?? 0) + creditos);
    }
  }
  const total = known.length > 0 ? round(sum(known), 2) : null;
  return {
    total,
    fallidas: round(sum(known.filter(turn => turn.estado !== 'completada')), 2),
    sinDato: turns.length - known.length,
    porAgente:
      total === null ? [] : creditsByAgent(Object.fromEntries(byAgent), total),
  };
}

export function buildReport({ entries, evidence, commits = [], task, plan }) {
  const taskEntries = entries.filter(
    entry => entry.tipo === 'vuelta' && entry.tarea === task,
  );
  if (taskEntries.length === 0) {
    throw new Error(`La tarea ${task} no aparece en el registro de corridas.`);
  }
  const turns = taskEntries.map(describeTurn);
  const phases = buildPhases(
    evidence,
    findConfirmation({ turns: taskEntries, entries, commits }),
  );
  const exempt = evidence?.estado === 'exenta';
  const review = reviewRequirement(plan);
  const missingVerdict =
    review.exigida === true &&
    !evidence?.revision &&
    turns.some(turn => turn.estado === 'completada');
  // Un refuerzo de pruebas exento de TDD se respalda con mutaciones, no con un rojo.
  const needsMutations = exempt && requiresMutations(evidence.motivo);
  const mutations = needsMutations
    ? (evidence.mutaciones ?? []).map(({ descripcion, archivo, fecha }) => ({
        descripcion,
        archivo,
        fecha,
      }))
    : null;
  const missingMutations =
    needsMutations &&
    mutations.length === 0 &&
    turns.some(turn => turn.estado === 'completada');
  // Tope blando: el loop no lo impone, pero tantas pasadas indican que la revisión no
  // converge y conviene revisar el alcance de la tarea.
  const totalPasses = evidence?.revision?.pasadasTotales ?? null;
  const notConverging =
    totalPasses !== null && totalPasses > MAX_TOTAL_REVIEW_PASSES;
  return {
    tarea: task,
    revision: review,
    vueltas: turns,
    fases: phases,
    mutaciones: mutations,
    fallidas: turns
      .filter(turn => turn.estado !== 'completada')
      .map(
        ({
          vuelta,
          estado,
          motivos,
          comprobacion,
          creditos,
          diagnosticoSesion,
        }) => ({
          vuelta,
          estado,
          motivos,
          comprobacion,
          creditos,
          diagnosticoSesion,
        }),
      ),
    creditos: summarizeCredits(turns),
    anomalias: [
      ...phaseAnomalies(phases),
      ...(missingVerdict
        ? [{ tipo: 'revision_exigida_sin_veredicto', revision: review }]
        : []),
      ...(missingMutations ? [{ tipo: 'refuerzo_sin_mutaciones' }] : []),
      ...(notConverging
        ? [
            {
              tipo: 'revision_sin_convergencia',
              pasadas: totalPasses,
              tope: MAX_TOTAL_REVIEW_PASSES,
            },
          ]
        : []),
      ...turns.flatMap(turn => turnAnomalies(turn, exempt)),
    ],
  };
}

const turnLabel = item => `Vuelta ${item.vuelta ?? 'manual'}`;

function describeRequirement({ exigida, motivo, marca, esquema }) {
  if (exigida === null)
    return 'sin dato (no se pudo leer el esquema o la tarea)';
  if (!exigida) return 'no exigida (tarea sin marca en el esquema reducido)';
  if (motivo === 'cierre') return 'exigida (cierre)';
  if (motivo === 'escalador') return `exigida (escalador: ${marca})`;
  return `exigida (esquema ${esquema})`;
}

const ANOMALY_TEXT = {
  verde_antes_del_rojo: () => 'El verde es anterior al rojo.',
  revision_antes_del_verde: () => 'La revisión es anterior al verde.',
  confirmacion_antes_de_la_revision: () =>
    'La confirmación (commit) es anterior a la revisión.',
  revision_exigida_sin_veredicto: item =>
    `La tarea se completó, exigía revisión independiente y no tiene veredicto: ${describeRequirement(
      item.revision,
    )}.`,
  sin_traza: item =>
    `${turnLabel(item)}: sin traza (${item.motivo})${
      item.pruebas ? `; pruebas cambiadas: ${item.pruebas.join(', ')}` : ''
    }.`,
  refuerzo_sin_mutaciones: () =>
    'La tarea es un refuerzo de pruebas exento de TDD y no registra mutaciones como evidencia.',
  sin_creditos: item => `${turnLabel(item)}: sin dato de créditos.`,
  orquestador_edito: item =>
    `${turnLabel(item)}: el orquestador editó ${
      item.rutas.join(', ') || 'archivos'
    }${
      item.terminal?.length
        ? ` (por terminal: ${item.terminal
            .map(write => `${write.comando} → ${write.destino ?? 'sin ruta'}`)
            .join(', ')})`
        : ''
    }.`,
  orquestador_edito_pruebas: item =>
    `${turnLabel(item)}: el orquestador editó pruebas: ${item.rutas.join(
      ', ',
    )}. Las pruebas son del autor de pruebas, no del orquestador.`,
  edicion_no_trazada: item =>
    `${turnLabel(
      item,
    )}: archivos que cambiaron sin una edición trazada: ${item.rutas.join(
      ', ',
    )} (posible escritura por terminal o por un formateador).`,
  revision_sin_convergencia: item =>
    `La tarea acumula ${item.pasadas} pasadas de revisión (tope orientativo: ${item.tope}): la revisión no converge; revisa el alcance antes de pagar otra.`,
  agentes_fuera_de_orden: item =>
    `${turnLabel(item)}: agentes fuera de orden (${item.agentes.join(' → ')}).`,
};

const orNone = list => (list.length > 0 ? list.join('; ') : 'ninguno');

export function parseAuditArgs(argv) {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        change: { type: 'string' },
        'change-dir': { type: 'string' },
        task: { type: 'string' },
        'planning-root': { type: 'string' },
        json: { type: 'boolean' },
      },
    }));
  } catch (error) {
    return { error: error.message };
  }
  if (!values.change && !values['change-dir']) {
    return { error: 'Falta --change <nombre> o --change-dir <ruta>.' };
  }
  if (values.change && values['change-dir']) {
    return { error: '--change y --change-dir no se combinan.' };
  }
  const options = { json: Boolean(values.json) };
  if (values.task) options.task = values.task;
  if (values.change) options.change = values.change;
  if (values['change-dir']) options.changeDir = values['change-dir'];
  if (values['planning-root']) options.planningRoot = values['planning-root'];
  return { options };
}

function readEntries(file) {
  return fs
    .readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line, index) => {
      try {
        return JSON.parse(line);
      } catch {
        throw new Error(
          `El registro de corridas no se puede leer: línea ${index + 1}.`,
        );
      }
    });
}

// Solo `git log`: la auditoría no modifica el repositorio. Sin historial
// disponible el informe queda sin la fase de confirmación.
function currentTree(cwd) {
  try {
    return git(cwd, ['rev-parse', 'HEAD^{tree}']).trim() || null;
  } catch {
    return null;
  }
}

function commitsSince(cwd, since) {
  try {
    return git(cwd, ['log', '--since', since, '--format=%cI%x09%s'])
      .split(/\r?\n/)
      .filter(Boolean)
      .map(line => {
        const [fecha, ...subject] = line.split('\t');
        return {
          fecha: new Date(fecha).toISOString(),
          asunto: subject.join('\t'),
        };
      });
  } catch {
    return [];
  }
}

// El esquema y las tareas salen de los archivos del cambio, no de la CLI, para
// poder auditar también cambios archivados.
function readChangeFile(changeDir, name) {
  try {
    return fs.readFileSync(path.join(changeDir, name), 'utf8');
  } catch {
    return '';
  }
}

function readSchema(changeDir) {
  const match = /^schema:[ \t]*(?:"([^"\n]+)"|'([^'\n]+)'|([^\s#'"]+))/m.exec(
    readChangeFile(changeDir, '.openspec.yaml'),
  );
  return match ? match[1] ?? match[2] ?? match[3] : null;
}

function readTasks(changeDir) {
  return readChangeFile(changeDir, 'tasks.md')
    .split(/\r?\n/)
    .map(line => /^\s*-\s*\[([ xX])\]\s+(.*)$/.exec(line))
    .filter(Boolean)
    .map(([, mark, description]) => ({
      id: description.split(' ')[0],
      done: mark !== ' ',
      description,
    }));
}

function readPlan(changeDir, task, liteSchema) {
  const description =
    readTasks(changeDir).find(item => item.id === task)?.description ?? null;
  return { schema: readSchema(changeDir), description, liteSchema };
}

// Una fila por tarea de `tasks.md` (y las del registro que no estén allí): resume
// lo que el informe de una tarea detalla. Una tarea sin vueltas no se estima.
export function buildChangeReport({
  entries,
  tasks,
  schema,
  liteSchema,
  evidenceOf = () => null,
  commits = [],
  qa = null,
  cierre = null,
  arbolActual = null,
}) {
  const logged = [
    ...new Set(
      entries
        .filter(entry => entry.tipo === 'vuelta')
        .map(entry => entry.tarea),
    ),
  ];
  const known = new Set(tasks.map(item => item.id));
  const all = [
    ...tasks,
    ...logged
      .filter(id => !known.has(id))
      .map(id => ({ id, done: null, description: null })),
  ];
  let failedCredits = 0;
  const rows = all.map(({ id, done, description }) => {
    const plan = { schema, description, liteSchema };
    if (!logged.includes(id)) {
      return {
        tarea: id,
        hecha: done,
        revision: reviewRequirement(plan),
        estado: 'sin_registro',
        veredicto: null,
        vueltas: 0,
        fallidas: 0,
        creditos: null,
        anomalias: [],
      };
    }
    const evidence = evidenceOf(id);
    const detail = buildReport({ entries, evidence, commits, task: id, plan });
    failedCredits += detail.creditos.fallidas;
    return {
      tarea: id,
      hecha: done,
      revision: detail.revision,
      estado: detail.vueltas.at(-1).estado,
      veredicto: evidence?.revision?.veredicto ?? null,
      vueltas: detail.vueltas.length,
      fallidas: detail.fallidas.length,
      creditos: detail.creditos.total,
      anomalias: detail.anomalias,
    };
  });
  const withCredits = rows.filter(row => row.creditos !== null);
  return {
    esquema: schema ?? null,
    tareas: rows,
    creditos: {
      total:
        withCredits.length > 0
          ? round(
              withCredits.reduce((acc, row) => acc + row.creditos, 0),
              2,
            )
          : null,
      fallidas: round(failedCredits, 2),
    },
    tareasConAnomalias: rows.filter(row => row.anomalias.length > 0).length,
    // La evidencia de cierre vale para el árbol que verificó; si el código cambió
    // después, queda desactualizada.
    cierre: cierre
      ? {
          resultado: cierre.resultado ?? null,
          fecha: cierre.fecha ?? null,
          fase: cierre.fase ?? null,
          arbol: cierre.arbol ?? null,
          vigente:
            Boolean(cierre.arbol && arbolActual) &&
            cierre.arbol === arbolActual,
        }
      : null,
    arbolActual,
    qa,
  };
}

const QA_FILE = 'loop/qa.md';

// La QA de interfaz queda fuera del loop: la hace `sdd-qa` o una persona y deja su
// evidencia en este archivo. El informe indica si existe, cuándo cambió y el resultado
// global que ella misma declara (línea «Resultado global: …»); no lo evalúa.
function readQa(changeDir) {
  try {
    const file = path.join(changeDir, QA_FILE);
    const { mtime } = fs.statSync(file);
    const declared = fs
      .readFileSync(file, 'utf8')
      .match(/^[ \t]*[-*]?[ \t]*Resultado global:[ \t]*(.+)$/im);
    return {
      presente: true,
      archivo: QA_FILE,
      modificado: mtime.toISOString(),
      resultado: declared ? declared[1].replace(/\*+/g, '').trim() : null,
    };
  } catch {
    return {
      presente: false,
      archivo: QA_FILE,
      modificado: null,
      resultado: null,
    };
  }
}

export function runAudit(
  { changeDir, task, json = false, cwd, liteSchema },
  deps = {},
) {
  const { commits = commitsSince, tree = currentTree } = deps;
  const logFile = path.join(changeDir, LOG_FILE);
  if (!fs.existsSync(changeDir)) {
    return { ok: false, error: `El cambio no existe: ${changeDir}.` };
  }
  if (!fs.existsSync(logFile)) {
    return {
      ok: false,
      error: `El cambio no tiene ${LOG_FILE}: no hay vueltas registradas.`,
    };
  }
  try {
    const entries = readEntries(logFile);
    const dates = entries
      .filter(
        entry =>
          entry.tipo === 'vuelta' &&
          (task === undefined || entry.tarea === task),
      )
      .map(entry => entry.fecha)
      .filter(Boolean)
      .sort();
    const since = dates.length > 0 ? commits(cwd, dates[0]) : [];
    const report =
      task === undefined
        ? buildChangeReport({
            entries,
            tasks: readTasks(changeDir),
            schema: readSchema(changeDir),
            liteSchema,
            evidenceOf: id => readEvidence(changeDir, id),
            commits: since,
            qa: readQa(changeDir),
            cierre: readClosingCheck(changeDir),
            arbolActual: tree(cwd),
          })
        : buildReport({
            entries,
            evidence: readEvidence(changeDir, task),
            commits: since,
            task,
            plan: readPlan(changeDir, task, liteSchema),
          });
    const format = task === undefined ? formatChangeReport : formatReport;
    return {
      ok: true,
      output: json ? JSON.stringify(report, null, 2) : format(report),
    };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

function main() {
  const { options, error } = parseAuditArgs(process.argv.slice(2));
  const fail = reason => {
    console.error(reason);
    return 1;
  };
  if (error) return fail(error);
  const cwd = process.cwd();
  const { schema: liteSchema } = loadConfig(cwd);
  let { changeDir } = options;
  if (!changeDir) {
    const { root, error: rootError } = findPlanningRoot(
      cwd,
      options.planningRoot,
    );
    if (!root) return fail(rootError);
    changeDir = path.join(root, 'openspec', 'changes', options.change);
  }
  const result = runAudit({ ...options, changeDir, cwd, liteSchema });
  if (!result.ok) return fail(result.error);
  console.log(result.output);
  return 0;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

export function formatReport(report) {
  const { creditos } = report;
  const lines = [
    `Auditoría de la tarea ${report.tarea}`,
    `Vueltas: ${report.vueltas.length} (fallidas: ${report.fallidas.length})`,
    `Revisión independiente: ${describeRequirement(report.revision)}`,
    `Créditos: ${creditos.total ?? 'sin dato'} en total` +
      ` (fallidas: ${creditos.fallidas}; vueltas sin dato: ${creditos.sinDato})`,
    '',
    'Fases:',
    ...report.fases.map(item => {
      const detail = [
        item.veredicto,
        item.asunto,
        item.pasadasTotales ? `(pasadas: ${item.pasadasTotales})` : null,
        item.informe ? `informe: ${item.informe}` : null,
      ]
        .filter(Boolean)
        .join(' ');
      return `  ${item.fase}  ${item.fecha}${detail ? `  ${detail}` : ''}`;
    }),
    ...(report.mutaciones
      ? [
          '',
          `Mutaciones: ${report.mutaciones.length}`,
          ...report.mutaciones.map(
            item => `  - ${item.descripcion} (${item.archivo})`,
          ),
        ]
      : []),
    '',
    'Vueltas:',
  ];
  for (const turn of report.vueltas) {
    lines.push(
      `  ${turnLabel(turn)} [${turn.origen}] ${turn.fecha}: ${turn.estado}, ` +
        `${turn.creditos === null ? 'sin dato de' : turn.creditos} créditos`,
    );
    lines.push(
      `    Agentes: ${
        turn.agentes ? turn.agentes.join(' → ') : `sin dato (${turn.traza})`
      }`,
    );
    if (turn.creditosPorAgente) {
      lines.push(
        `    Créditos por agente: ${turn.creditosPorAgente
          .map(item => `${item.agente} ${item.creditos} (${item.porcentaje} %)`)
          .join(', ')}`,
      );
    }
    lines.push(`    Denegaciones: ${orNone(turn.denegaciones)}`);
    if (turn.estado !== 'completada') {
      lines.push(`    Motivos: ${orNone(turn.motivos)}`);
      lines.push(
        `    Comprobación que falló: ${turn.comprobacion ?? 'ninguna'}`,
      );
      if (turn.diagnosticoSesion) {
        const { causa, extracto } = turn.diagnosticoSesion;
        lines.push(
          `    Error de la sesión: ${causa}${extracto ? ` (${extracto})` : ''}`,
        );
      }
    }
  }
  lines.push('', 'Anomalías:');
  lines.push(
    ...(report.anomalias.length > 0
      ? report.anomalias.map(item => `  - ${ANOMALY_TEXT[item.tipo](item)}`)
      : ['  ninguna']),
  );
  return lines.join('\n');
}

export function formatChangeReport(report) {
  const { creditos } = report;
  const lines = [
    `Auditoría del cambio (esquema: ${report.esquema ?? 'sin dato'})`,
    `Tareas: ${report.tareas.length} (con anomalías: ${report.tareasConAnomalias})`,
    `Créditos: ${creditos.total ?? 'sin dato'} en total (fallidas: ${
      creditos.fallidas
    })`,
    '',
  ];
  for (const row of report.tareas) {
    const state =
      row.hecha === null ? '' : row.hecha ? ' [hecha]' : ' [pendiente]';
    lines.push(
      `  ${row.tarea}${state} ${
        row.estado === 'sin_registro'
          ? 'sin registro del loop'
          : `${row.vueltas} vueltas (fallidas: ${
              row.fallidas
            }), último estado ${row.estado}, ${
              row.creditos ?? 'sin dato de'
            } créditos`
      }`,
      `    Revisión independiente: ${describeRequirement(
        row.revision,
      )}; veredicto: ${row.veredicto ?? 'sin veredicto'}`,
      ...row.anomalias.map(item => `    - ${ANOMALY_TEXT[item.tipo](item)}`),
    );
  }
  const closing = report.cierre;
  lines.push(
    '',
    closing
      ? `Verificación de cierre: ${closing.resultado} (${
          closing.fase ?? 'sin fase'
        }, árbol ${closing.arbol ?? 'sin dato'}), ${
          closing.vigente
            ? 'vigente'
            : `desactualizada: el árbol actual es ${
                report.arbolActual ?? 'sin dato'
              }`
        }`
      : 'Verificación de cierre: sin registro en la evidencia',
  );
  if (report.qa) {
    lines.push(
      '',
      report.qa.presente
        ? `QA de interfaz: evidencia en ${report.qa.archivo} (modificada ${report.qa.modificado})`
        : `QA de interfaz: sin evidencia (${report.qa.archivo} no existe todavía)`,
    );
    if (report.qa.presente) {
      lines.push(
        `  Resultado global: ${
          report.qa.resultado ?? 'no indicado en la evidencia'
        }`,
      );
    }
  }
  return lines.join('\n');
}
