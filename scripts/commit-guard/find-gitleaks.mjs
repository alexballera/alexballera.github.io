// Localiza el escáner de secretos (gitleaks o Docker) y propone cómo resolverlo si falta.
// Solo detecta: no instala nada. Lo usan el escáner de los hooks (`commit-scan.mjs`) y
// el setup del arnés. Un instalador (winget, scoop, brew) deja gitleaks en una carpeta
// que solo entra al PATH de las terminales nuevas: por eso también se busca en las rutas
// donde lo deja cada gestor y se ejecuta por su ruta.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

const VERSION_TIMEOUT_MS = 15_000;
function realRun(command, args, options = {}) {
  return spawnSync(command, args, {
    encoding: 'utf8',
    timeout: VERSION_TIMEOUT_MS,
    ...options,
  });
}

const realDeps = {
  platform: process.platform,
  env: process.env,
  home: os.homedir(),
  run: realRun,
  exists: file => fs.existsSync(file),
  readdir: dir => {
    try {
      return fs.readdirSync(dir);
    } catch {
      return [];
    }
  },
};

export const withDefaults = deps => ({ ...realDeps, ...deps });

// Un instalador deja el ejecutable en una carpeta que solo entra al PATH de las
// terminales nuevas: la sesión que lo instaló (o el IDE ya abierto) no lo ve. Estas son
// las rutas donde cada gestor lo deja.
function candidates({ platform, env, home, readdir }) {
  const join = platform === 'win32' ? path.win32.join : path.posix.join;
  if (platform === 'win32') {
    const local = env.LOCALAPPDATA ?? join(home, 'AppData', 'Local');
    const packages = join(local, 'Microsoft', 'WinGet', 'Packages');
    return [
      join(local, 'Microsoft', 'WinGet', 'Links', 'gitleaks.exe'),
      ...readdir(packages)
        .filter(name => /^Gitleaks\.Gitleaks/i.test(name))
        .map(name => join(packages, name, 'gitleaks.exe')),
      join(env.ProgramFiles ?? 'C:\\Program Files', 'gitleaks', 'gitleaks.exe'),
      join(env.USERPROFILE ?? home, 'scoop', 'shims', 'gitleaks.exe'),
      join(
        env.ChocolateyInstall ?? 'C:\\ProgramData\\chocolatey',
        'bin',
        'gitleaks.exe',
      ),
      join(home, 'go', 'bin', 'gitleaks.exe'),
    ];
  }
  return [
    '/opt/homebrew/bin/gitleaks',
    '/usr/local/bin/gitleaks',
    '/home/linuxbrew/.linuxbrew/bin/gitleaks',
    '/usr/bin/gitleaks',
    join(home, 'go', 'bin', 'gitleaks'),
    join(home, '.local', 'bin', 'gitleaks'),
  ];
}

function versionOf(run, command) {
  const result = run(command, ['version']);
  if (result.status !== 0) return null;
  return String(result.stdout).trim().split(/\s+/).pop() || 'desconocida';
}

// Primero el PATH; si no, las rutas conocidas. Un archivo que existe pero no responde a
// `version` no cuenta como instalado.
export function findGitleaks(overrides = {}) {
  const deps = withDefaults(overrides);
  const onPath = versionOf(deps.run, 'gitleaks');
  if (onPath) return { path: 'gitleaks', version: onPath, onPath: true };
  for (const file of candidates(deps)) {
    if (!deps.exists(file)) continue;
    const version = versionOf(deps.run, file);
    if (version) return { path: file, version, onPath: false };
  }
  return null;
}

// `ok`: el demonio responde. `stopped`: el CLI existe pero Docker no está iniciado.
export function dockerState(overrides = {}) {
  const { run } = withDefaults(overrides);
  if (
    run('docker', ['version', '--format', '{{.Server.Version}}']).status === 0
  ) {
    return 'ok';
  }
  return run('docker', ['--version']).status === 0 ? 'stopped' : 'missing';
}

export function installCommand(overrides = {}) {
  const { platform, run } = withDefaults(overrides);
  const has = (command, flag = '--version') =>
    run(command, [flag]).status === 0;
  if (platform === 'win32') {
    if (has('winget')) {
      return {
        label: 'winget install Gitleaks.Gitleaks',
        command: 'winget',
        args: [
          'install',
          '--id',
          'Gitleaks.Gitleaks',
          '-e',
          '--accept-source-agreements',
          '--accept-package-agreements',
        ],
      };
    }
    if (has('scoop')) {
      return {
        label: 'scoop install gitleaks',
        command: 'scoop',
        args: ['install', 'gitleaks'],
      };
    }
    return null;
  }
  if (has('brew')) {
    return {
      label: 'brew install gitleaks',
      command: 'brew',
      args: ['install', 'gitleaks'],
    };
  }
  return null;
}

// Qué escáner se usará y, si ninguno, las opciones concretas para resolverlo.
export function scannerStatus(overrides = {}) {
  const deps = withDefaults(overrides);
  const gitleaks = findGitleaks(deps);
  const docker = dockerState(deps);
  if (gitleaks)
    return { ok: true, tool: 'gitleaks', gitleaks, docker, advice: [] };
  if (docker === 'ok')
    return { ok: true, tool: 'docker', gitleaks: null, docker, advice: [] };

  const advice = [];
  const install = installCommand(deps);
  if (install) {
    advice.push(
      `Instalar gitleaks: ${install.label} (o ejecuta: node ${path.join(
        '<carpeta de la skill>',
        'scanner.mjs',
      )} install).`,
    );
  } else {
    advice.push(
      'Instalar gitleaks a mano: https://github.com/gitleaks/gitleaks#installing ' +
        '(no hay winget, scoop ni brew disponible).',
    );
  }
  if (docker === 'stopped') {
    advice.push('O inicia Docker: está instalado pero detenido.');
  } else if (docker === 'missing') {
    advice.push(
      'O instala e inicia Docker (el escáner usaría una imagen fija de gitleaks).',
    );
  }
  return { ok: false, tool: null, gitleaks: null, docker, advice };
}
