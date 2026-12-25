// Configuración del proyecto para el loop SDD + TDD: lo que cambia de un proyecto
// a otro (comandos de chequeo, ramas de entorno, agente, esquema, QA) vive en
// `.sdd/config.json` y no en el código del motor. No contiene lógica de dominio.
//
// Los comandos son código que el loop ejecuta en un shell: la configuración se
// versiona y se confía como `package.json`, y no debe leerse de un checkout no
// confiable. Aquí solo se validan forma y caracteres.

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

export const CONFIG_PATH = '.sdd/config.json';

const VERSION = 1;
// Los valores se interpolan en comandos de shell: solo caracteres sin significado
// para el shell, y nada que git o una herramienta tomen por una opción.
const SAFE_NAME = /^(?!-)[\w.-]+$/;
// Un agente que viene de un plugin se llama `plugin:agente` (Copilot CLI 1.0.128).
const AGENT_NAME = /^(?!-)[\w.-]+(:(?!-)[\w.-]+)?$/;
const SAFE_REF = /^[\w./-]+$/;
// El sufijo evita pisar variables del sistema: el loop la fija en `1` al lanzar
// la sesión.
const LOOP_ENV_VAR = /^[A-Z][A-Z0-9_]*_LOOP$/;
// Los comandos que el loop entrega a los agentes (`test`, `testRelated`) no deben
// usar opciones con la forma `--opcion=valor`: la sesión del loop las deniega
// (Copilot CLI 1.0.118), y los agentes copian esos comandos desde la evidencia.
const REQUIRED_CHECKS = ['test', 'build', 'workspaces', 'lint', 'testRelated'];
// Auditoría de dependencias (vulnerabilidades): solo en el chequeo completo, porque
// suele necesitar red y el registro del proyecto. Formato y tipos dependen de
// herramientas que no todo proyecto tiene (Prettier, TypeScript): sin ellos, el
// chequeo omite el paso con aviso.
const OPTIONAL_CHECKS = ['audit', 'format', 'formatFix', 'types', 'typesFull'];
// Cada par se declara completo o no se declara.
const CHECK_PAIRS = [
  ['format', 'formatFix'],
  ['types', 'typesFull'],
];
// Nombres de variables de entorno que la sesión del modelo conserva aunque parezcan
// secretos (la sesión recibe el entorno sin ellos por omisión).
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
// `{workspace}` en `lint` es opcional: sin él, el lint corre una vez desde la raíz.
// `testRelated` sin `{files}` corre tal cual (por ejemplo `npm test` con `node --test`).
const PLACEHOLDERS = {
  lint: ['{files}'],
  format: ['{files}'],
  formatFix: ['{files}'],
};

const isObject = value =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

// Ramas y referencias que git rechaza (`git check-ref-format`) o que una opción
// confundiría. Cada tramo separado por `/` debe ser válido por sí solo.
function isGitRef(value) {
  return (
    typeof value === 'string' &&
    SAFE_REF.test(value) &&
    !value.startsWith('-') &&
    !value.includes('..') &&
    value
      .split('/')
      .every(
        part =>
          part &&
          !part.startsWith('.') &&
          !part.endsWith('.') &&
          !part.endsWith('.lock'),
      )
  );
}

function name(errors, key, value, pattern, what) {
  if (typeof value !== 'string' || !pattern.test(value)) {
    errors.push(`${key}: debe ser ${what}`);
  }
}

// Controles y separadores Unicode de línea y de párrafo: un solo renglón.
function command(errors, key, value) {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    /[\p{Cc}\p{Zl}\p{Zp}]/u.test(value)
  ) {
    errors.push(
      `${key}: debe ser un comando de una sola línea, no vacío y sin caracteres de control`,
    );
  }
}

function unknownKeys(errors, object, allowed, prefix = '') {
  for (const key of Object.keys(object)) {
    if (!allowed.includes(key)) {
      errors.push(`${prefix}${key}: clave desconocida`);
    }
  }
}

// `HEAD` es válido como referencia base, pero no como rama de entorno.
function validateBranches(errors, value) {
  if (
    !Array.isArray(value) ||
    !value.length ||
    !value.every(branch => isGitRef(branch) && branch !== 'HEAD')
  ) {
    errors.push(
      'environmentBranches: debe ser una lista no vacía de nombres de rama válidos para git, sin espacios ni caracteres de shell',
    );
  } else if (new Set(value).size !== value.length) {
    errors.push('environmentBranches: no admite ramas repetidas');
  }
}

function validateChecks(errors, checks) {
  if (!isObject(checks)) {
    errors.push('checks: debe ser un objeto con los comandos de chequeo');
    return;
  }
  unknownKeys(
    errors,
    checks,
    [...REQUIRED_CHECKS, ...OPTIONAL_CHECKS],
    'checks.',
  );
  for (const key of REQUIRED_CHECKS) {
    if (checks[key] === undefined) {
      errors.push(`checks.${key}: falta el comando`);
    } else {
      command(errors, `checks.${key}`, checks[key]);
    }
  }
  for (const key of OPTIONAL_CHECKS) {
    if (checks[key] !== undefined)
      command(errors, `checks.${key}`, checks[key]);
  }
  for (const pair of CHECK_PAIRS) {
    for (const [key, other] of [pair, [...pair].reverse()]) {
      if (checks[key] === undefined && checks[other] !== undefined) {
        errors.push(`checks.${key}: falta; va junto con checks.${other}`);
      }
    }
  }
  for (const [key, placeholders] of Object.entries(PLACEHOLDERS)) {
    if (typeof checks[key] !== 'string') continue;
    for (const placeholder of placeholders) {
      if (!checks[key].includes(placeholder)) {
        errors.push(`checks.${key}: debe incluir ${placeholder}`);
      }
    }
  }
}

// Secciones opcionales: un proyecto que no las declara no pierde ninguna función
// esencial del loop, solo esa comodidad.
function validateOptionalCommand(errors, section, key, value) {
  if (!isObject(value)) {
    errors.push(`${section}: debe ser un objeto`);
    return;
  }
  unknownKeys(errors, value, [key], `${section}.`);
  if (value[key] === undefined) {
    errors.push(`${section}.${key}: falta el comando`);
  } else {
    command(errors, `${section}.${key}`, value[key]);
  }
}

// Prefijos de ruta relativos a la raíz del proyecto (`.yarnrc`, `infra/`): sin
// raíz absoluta ni segmentos `.` o `..`, y solo caracteres sin significado para el
// shell.
const PATH_PREFIX = /^[\w@.-]+(\/[\w@.-]+)*\/?$/;

function validateRestrictedPaths(errors, value) {
  const valid =
    Array.isArray(value) &&
    value.length > 0 &&
    value.every(
      item =>
        typeof item === 'string' &&
        PATH_PREFIX.test(item) &&
        !item.split('/').some(part => part === '.' || part === '..'),
    );
  if (!valid) {
    errors.push(
      'restrictedPaths: debe ser una lista no vacía de prefijos de ruta relativos a la raíz, sin `.` ni `..`',
    );
  } else if (new Set(value).size !== value.length) {
    errors.push('restrictedPaths: no admite rutas repetidas');
  }
}

// Prefijos de comando de shell (`npm test`), sin comillas ni paréntesis: se
// envuelven en la regla `shell(<prefijo>)` del permiso de la sesión.
const SHELL_PREFIX = /^[\w:@.-]+( [\w:@.-]+)*$/;
// Un gestor de paquetes sin subcomando permitiría instalar o publicar.
const PACKAGE_MANAGERS = ['yarn', 'npm', 'pnpm', 'npx', 'bun', 'corepack'];

function validateAllowedShell(errors, value) {
  if (
    !Array.isArray(value) ||
    !value.length ||
    !value.every(item => typeof item === 'string' && SHELL_PREFIX.test(item))
  ) {
    errors.push(
      'allowedShell: debe ser una lista no vacía de prefijos de comando sin comillas, paréntesis ni saltos de línea',
    );
  } else if (new Set(value).size !== value.length) {
    errors.push('allowedShell: no admite comandos repetidos');
  } else if (value.some(item => PACKAGE_MANAGERS.includes(item))) {
    errors.push(
      'allowedShell: un gestor de paquetes necesita su subcomando (por ejemplo `npm test`)',
    );
  }
}

export function validateConfig(value) {
  if (!isObject(value)) {
    return { ok: false, errors: ['La configuración debe ser un objeto JSON'] };
  }
  const errors = [];
  unknownKeys(errors, value, [
    'version',
    'agent',
    'schema',
    'loopEnvVar',
    'environmentBranches',
    'baseRef',
    'checks',
    'allowedShell',
    'restrictedPaths',
    'deltaReviewModel',
    'sessionEnv',
    'environment',
    'qa',
  ]);

  const required = [
    'version',
    'agent',
    'schema',
    'loopEnvVar',
    'environmentBranches',
    'baseRef',
    'checks',
  ];
  const missing = required.filter(key => value[key] === undefined);
  for (const key of missing) errors.push(`${key}: falta el campo`);

  if (value.version !== undefined && value.version !== VERSION) {
    errors.push(`version: debe ser ${VERSION}`);
  }
  if (value.agent !== undefined) {
    name(
      errors,
      'agent',
      value.agent,
      AGENT_NAME,
      'un nombre de agente sin espacios (`agente` o `plugin:agente`)',
    );
  }
  if (value.schema !== undefined) {
    name(
      errors,
      'schema',
      value.schema,
      SAFE_NAME,
      'un nombre de esquema sin espacios',
    );
  }
  if (value.loopEnvVar !== undefined) {
    name(
      errors,
      'loopEnvVar',
      value.loopEnvVar,
      LOOP_ENV_VAR,
      'un nombre de variable de entorno en mayúsculas que termine en _LOOP',
    );
  }
  if (value.environmentBranches !== undefined) {
    validateBranches(errors, value.environmentBranches);
  }
  if (value.baseRef !== undefined && !isGitRef(value.baseRef)) {
    errors.push('baseRef: debe ser una referencia de git válida, sin espacios');
  }
  if (value.checks !== undefined) validateChecks(errors, value.checks);
  if (value.allowedShell !== undefined) {
    validateAllowedShell(errors, value.allowedShell);
  }
  if (value.restrictedPaths !== undefined) {
    validateRestrictedPaths(errors, value.restrictedPaths);
  }
  if (value.deltaReviewModel !== undefined) {
    name(
      errors,
      'deltaReviewModel',
      value.deltaReviewModel,
      SAFE_NAME,
      'un identificador de modelo sin espacios',
    );
  }
  if (value.sessionEnv !== undefined) {
    const list = value.sessionEnv;
    if (
      !Array.isArray(list) ||
      !list.length ||
      !list.every(item => typeof item === 'string' && ENV_NAME.test(item))
    ) {
      errors.push(
        'sessionEnv: debe ser una lista no vacía de nombres de variables de entorno',
      );
    } else if (new Set(list).size !== list.length) {
      errors.push('sessionEnv: no admite nombres repetidos');
    }
  }
  if (value.environment !== undefined) {
    validateOptionalCommand(errors, 'environment', 'check', value.environment);
  }
  if (value.qa !== undefined) {
    validateOptionalCommand(errors, 'qa', 'instanceCommand', value.qa);
  }

  return errors.length ? { ok: false, errors } : { ok: true, config: value };
}

export function loadConfig(cwd = process.cwd()) {
  const file = path.join(cwd, CONFIG_PATH);
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new Error(
        `Falta ${CONFIG_PATH}: el loop necesita la configuración del proyecto (${file}).`,
      );
    }
    throw error;
  }
  let value;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new Error(`${CONFIG_PATH} no es JSON válido: ${error.message}`);
  }
  const result = validateConfig(value);
  if (!result.ok) {
    throw new Error(
      `${CONFIG_PATH} no es válido:\n- ${result.errors.join('\n- ')}`,
    );
  }
  return result.config;
}
