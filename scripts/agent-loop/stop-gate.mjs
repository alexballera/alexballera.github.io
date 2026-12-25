// Hook de cierre del loop SDD + TDD: si una sesión del loop intenta terminar con
// cambios sin confirmar y el chequeo en rojo, le devuelve el fallo una sola vez.
//
// Es código local porque adapta un punto de extensión de Copilot (agentStop) al
// flujo de trabajo del repositorio; no contiene lógica de dominio de ningún proyecto.

import { spawnSync } from 'node:child_process';
import console from 'node:console';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

import { spawnCheck } from './check.mjs';
import { loadConfig } from './config.mjs';

const OUTPUT_LIMIT = 6000;

export function decideStop({ env, loopEnvVar, payload, isDirty, runCheck }) {
  if (env[loopEnvVar] !== '1') return {};
  // agentStop también se dispara dentro de los subagentes; ahí trae agentId.
  if (payload.agentId) return {};
  // Un solo bloqueo por cierre: lo que quede lo resuelve la auditoría del loop.
  if (payload.stop_hook_active) return {};
  if (!isDirty()) return {};
  const check = runCheck();
  if (check.ok) return {};
  return {
    decision: 'block',
    reason:
      'Hay cambios sin confirmar y el chequeo de la vuelta falla. ' +
      `Corrígelo antes de terminar:\n${check.output.slice(-OUTPUT_LIMIT)}`,
  };
}

function readStdin() {
  return new Promise(resolve => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', chunk => {
      data += chunk;
    });
    process.stdin.on('end', () => resolve(data));
  });
}

async function main() {
  // Sin configuración, o fuera del loop, no se lee la entrada ni se ejecuta nada.
  let config;
  try {
    config = loadConfig(process.cwd());
  } catch {
    return {};
  }
  if (process.env[config.loopEnvVar] !== '1') return {};
  let payload = {};
  try {
    payload = JSON.parse(await readStdin());
  } catch {
    return {};
  }
  const cwd = payload.cwd ?? process.cwd();
  return decideStop({
    env: process.env,
    loopEnvVar: config.loopEnvVar,
    payload,
    isDirty: () =>
      spawnSync('git', ['status', '--porcelain'], {
        cwd,
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
      }).stdout.trim() !== '',
    runCheck: () => spawnCheck(cwd, ['task']),
  });
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  console.log(JSON.stringify(await main()));
}
