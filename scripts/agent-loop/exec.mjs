// Ejecución de las herramientas del sistema que usa el loop SDD + TDD: git y
// PowerShell.
//
// Es código local porque adapta esas herramientas al flujo de trabajo del
// repositorio; no contiene lógica de dominio de ningún proyecto.

import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';

export function git(cwd, args) {
  const run = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (run.status !== 0) throw new Error(`git ${args[0]} falló: ${run.stderr}`);
  return run.stdout;
}

// Para salidas con `-z`: rutas separadas por NUL.
export function gitList(cwd, args) {
  return git(cwd, args).split('\0').filter(Boolean);
}

// Una consulta a git que puede fallar sin que sea un error: devuelve la salida o null.
function gitQuery(cwd, args) {
  const run = spawnSync('git', args, { cwd, encoding: 'utf8' });
  return run.status === 0 ? run.stdout.trim() : null;
}

const refExists = (cwd, ref) =>
  gitQuery(cwd, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]) !==
  null;

const DEFAULT_BRANCHES = ['main', 'master'];

// Rama por defecto del repositorio, en este orden: la que apunta `origin/HEAD`, la
// única de `main`/`master` que existe en `origin`, o la rama actual si es una de
// ellas. Sin señales claras devuelve null: la rama la decide la persona.
export function detectBaseBranch(cwd) {
  const head = gitQuery(cwd, [
    'symbolic-ref',
    '--quiet',
    '--short',
    'refs/remotes/origin/HEAD',
  ]);
  if (head?.startsWith('origin/')) {
    const branch = head.slice('origin/'.length);
    return { branch, baseRef: head, source: 'origin/HEAD' };
  }
  const remote = DEFAULT_BRANCHES.filter(name =>
    refExists(cwd, `refs/remotes/origin/${name}`),
  );
  if (remote.length === 1) {
    return {
      branch: remote[0],
      baseRef: `origin/${remote[0]}`,
      source: 'origin',
    };
  }
  const current = gitQuery(cwd, ['branch', '--show-current']);
  if (DEFAULT_BRANCHES.includes(current)) {
    return {
      branch: current,
      baseRef: baseRefFor(cwd, current),
      source: 'rama actual',
    };
  }
  return null;
}

// Referencia base para una rama: la de `origin` si existe, si no la local.
export function baseRefFor(cwd, branch) {
  return refExists(cwd, `refs/remotes/origin/${branch}`)
    ? `origin/${branch}`
    : branch;
}

// null si `ref` resuelve a un commit; si no, un mensaje con la corrección sugerida.
export function baseRefProblem(cwd, ref) {
  if (refExists(cwd, ref)) return null;
  const detected = detectBaseBranch(cwd);
  const suggestion = detected
    ? `Corrige .sdd/config.json con "baseRef": "${detected.baseRef}" y ` +
      `"environmentBranches": ["${detected.branch}"] (rama detectada por ${detected.source}).`
    : 'Corrige "baseRef" y "environmentBranches" en .sdd/config.json con la rama por defecto del repositorio.';
  return (
    `baseRef «${ref}» no existe en este repositorio. ` +
    `Si la rama existe en el remoto, ejecuta git fetch. ${suggestion}`
  );
}

// El script viaja codificado para que la línea de comandos no lo interprete.
export function runPowerShell(script, { timeout }) {
  return spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-EncodedCommand',
      Buffer.from(script, 'utf16le').toString('base64'),
    ],
    { encoding: 'utf8', timeout, windowsHide: true },
  );
}
