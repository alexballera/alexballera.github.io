// Raíz de planificación del loop SDD + TDD: localiza la carpeta que contiene los
// artefactos locales de OpenSpec sin depender de la rama que tenga activa, y
// comprueba que un cambio de rama no los pise.
//
// Es código local porque adapta la metodología del repositorio (artefactos
// locales e ignorados) a git; no contiene lógica de dominio de ningún proyecto.

import console from 'node:console';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

import { git, gitList } from './exec.mjs';

// Git puede sobrescribir sin avisar archivos ignorados al cambiar de rama.
export const PLANNING_PATHS = ['openspec', 'specs', '.specify'];
export const CONFIG_FILE = 'openspec/config.yaml';

export function parseWorktrees(porcelain) {
  return porcelain
    .split(/\r?\n\r?\n/)
    .map(block => ({
      path: /^worktree (.+)$/m.exec(block)?.[1],
      branch: /^branch refs\/heads\/(.+)$/m.exec(block)?.[1] ?? null,
    }))
    .filter(worktree => worktree.path);
}

// La raíz actual tiene prioridad; una raíz heredada única permite la transición.
export function resolvePlanningRoot({ worktrees, hasConfig, explicit, cwd }) {
  if (explicit) {
    return hasConfig(explicit)
      ? { root: explicit }
      : { error: `${explicit} no contiene ${CONFIG_FILE}.` };
  }
  if (cwd && hasConfig(cwd)) return { root: cwd };
  const roots = worktrees.map(worktree => worktree.path).filter(hasConfig);
  if (roots.length === 1) {
    return {
      root: roots[0],
      notice: `Se usa la raíz de planificación heredada: ${roots[0]}.`,
    };
  }
  if (!roots.length) {
    return {
      error:
        `Ninguna carpeta de trabajo contiene ${CONFIG_FILE}. ` +
        'Indica la raíz de planificación con --planning-root <ruta>.',
    };
  }
  return {
    error:
      `Más de una carpeta contiene ${CONFIG_FILE}: ${roots.join(', ')}. ` +
      'Indica cuál usar con --planning-root <ruta>.',
  };
}

// Un archivo rastreado en la rama actual y en la de destino es configuración
// compartida: git lo actualiza como cualquier archivo versionado y no pisa nada.
export function planningCollisions(tracked, { current = new Set() } = {}) {
  return tracked.filter(
    file =>
      PLANNING_PATHS.some(dir => file.startsWith(`${dir}/`)) &&
      !current.has(file),
  );
}

export function findPlanningRoot(cwd, explicit) {
  return resolvePlanningRoot({
    worktrees: parseWorktrees(git(cwd, ['worktree', 'list', '--porcelain'])),
    hasConfig: dir => fs.existsSync(path.join(dir, CONFIG_FILE)),
    explicit,
    cwd: git(cwd, ['rev-parse', '--show-toplevel']).trim(),
  });
}

function main() {
  const [command, ref] = process.argv.slice(2);
  const cwd = process.cwd();

  if (command === 'root') {
    const { root, error, notice } = findPlanningRoot(cwd);
    if (notice) console.error(notice);
    console.log(root ?? error);
    return root ? 0 : 1;
  }

  if (command === 'check-branch' && ref) {
    const root = git(cwd, ['rev-parse', '--show-toplevel']).trim();
    const tracked = gitList(root, [
      'ls-tree',
      '-r',
      '-z',
      '--name-only',
      ref,
      '--',
      ...PLANNING_PATHS,
    ]);
    const current = new Set(
      gitList(root, ['ls-files', '-z', '--cached', '--', ...PLANNING_PATHS]),
    );
    const collisions = planningCollisions(tracked, { current });
    if (!collisions.length) {
      console.log(
        `${ref} no presenta colisiones detectadas con los artefactos locales de planificación.`,
      );
      return 0;
    }
    console.log(
      `No cambies a ${ref} en la carpeta de planificación: rastrea ` +
        `${collisions.length} rutas que sobrescribirían artefactos locales ` +
        `(${collisions.slice(0, 5).join(', ')}).`,
    );
    return 1;
  }

  console.error(
    'Uso: node scripts/agent-loop/planning.mjs <root | check-branch <ref>>',
  );
  return 1;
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
