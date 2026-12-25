// Ejecución de las herramientas del sistema que usa el loop SDD + TDD: git y
// PowerShell.
//
// Es código local porque adapta esas herramientas al flujo de trabajo del
// repositorio; no contiene lógica de dominio de ningún proyecto.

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
