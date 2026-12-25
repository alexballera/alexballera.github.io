// Traza de una vuelta del loop: qué agentes se invocaron, en qué orden y qué
// archivos editó el orquestador por su cuenta, derivado de la salida JSONL de
// `copilot --output-format json`.
//
// Es código local porque interpreta la salida de Copilot CLI para el registro del
// propio loop; no contiene lógica de dominio de ningún proyecto.
//
// Límite: ve las herramientas de edición y los comandos de terminal que escriben
// archivos con formas conocidas (`Set-Content`, `[IO.File]::WriteAllText`,
// `writeFileSync`, redirecciones `>`, `sed -i`, `git checkout --`...). Una escritura
// por otra vía (un script que escribe por dentro) no aparece; la auditoría la
// detecta comparando los archivos cambiados con las ediciones trazadas. No se guarda
// texto de la sesión: solo nombres de agentes, de comandos y rutas, saneados como el
// resto del registro.

import fs from 'node:fs';
import path from 'node:path';

import { sanitizeList } from './runlog.mjs';

const MAX_EDITS = 20;
const EDIT_TOOLS = new Set([
  'edit',
  'create',
  'write',
  'write_file',
  'apply_patch',
  'str_replace',
  'str_replace_editor',
  'multi_edit',
]);
const PATH_KEYS = ['path', 'file_path', 'filePath', 'file'];
const SHELL_TOOLS = new Set([
  'powershell',
  'bash',
  'shell',
  'sh',
  'zsh',
  'cmd',
  'run_in_terminal',
]);
// Argumento de un comando: entre comillas o hasta un separador.
const TOKEN = String.raw`(?:'([^']*)'|"([^"]*)"|([^\s'"|;,()]+))`;
const ARGS = String.raw`([^|;\n]*)`;
// Comandos de terminal que escriben archivos. Cada uno extrae su destino cuando se
// puede; si no (una variable, una tubería), la escritura queda sin ruta.
const SHELL_WRITES = [
  {
    pattern: new RegExp(
      String.raw`\b(Set-Content|Add-Content|Out-File|Tee-Object)\b${ARGS}`,
      'gi',
    ),
    destino: match =>
      namedOrPositional(match[2], ['Path', 'LiteralPath', 'FilePath'], 'first'),
  },
  {
    pattern: new RegExp(String.raw`\b(New-Item)\b${ARGS}`, 'gi'),
    when: match => /-ItemType\s+['"]?File/i.test(match[2]),
    destino: match =>
      namedOrPositional(match[2], ['Path', 'LiteralPath'], 'first'),
  },
  {
    pattern: new RegExp(String.raw`\b(Copy-Item|Move-Item)\b${ARGS}`, 'gi'),
    destino: match => namedOrPositional(match[2], ['Destination'], 'last'),
  },
  {
    pattern: new RegExp(String.raw`\b(Remove-Item)\b${ARGS}`, 'gi'),
    destino: match =>
      namedOrPositional(match[2], ['Path', 'LiteralPath'], 'first'),
  },
  {
    pattern: new RegExp(
      String.raw`\[(?:System\.)?IO\.File\]::((?:Write|Append)All\w+)\(\s*${TOKEN}`,
      'gi',
    ),
    destino: match => tokenValue(match, 2),
  },
  {
    pattern: new RegExp(
      String.raw`\b((?:write|append)File(?:Sync)?)\(\s*${TOKEN}`,
      'g',
    ),
    destino: match => tokenValue(match, 2),
  },
  {
    pattern: new RegExp(String.raw`\b(sed)\s+-i\S*${ARGS}`, 'g'),
    destino: match => namedOrPositional(match[2], [], 'last'),
  },
  {
    pattern: new RegExp(String.raw`\b(tee)\b${ARGS}`, 'g'),
    destino: match => namedOrPositional(match[2], [], 'first'),
  },
  {
    pattern: new RegExp(String.raw`\bgit\s+(checkout|restore)\b${ARGS}`, 'g'),
    comando: match => `git ${match[1]}`,
    when: match =>
      match[1] === 'restore' || /(?:^|\s)--(?:\s|$)/.test(match[2]),
    destino: match =>
      namedOrPositional(match[2].replace(/^.*?(?:^|\s)--\s/, ' '), [], 'first'),
  },
  {
    pattern: /\bgit\s+(apply)\b/g,
    comando: () => 'git apply',
    destino: () => null,
  },
  {
    // `>` o `>>` hacia un archivo; no `2>&1`, `=>`, `->` ni `>=`.
    pattern: new RegExp(
      String.raw`(?<![0-9&=>\-])(>>?)(?![=&])\s*${TOKEN}`,
      'g',
    ),
    comando: () => 'redireccion',
    when: match =>
      !/^(?:\$null|\/dev\/null|nul)$/i.test(tokenRaw(match, 2) ?? ''),
    destino: match => tokenValue(match, 2),
  },
];
const TOKENS = new RegExp(TOKEN, 'g');
const PATCH_FILE = /^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm;
const UNKNOWN_PATH = '(sin ruta)';
// Marcar la casilla de la tarea en el `tasks.md` del cambio es parte del trabajo del
// orquestador, no una edición que debió delegar.
const CHANGE_TASKS = /(?:^|\/)openspec\/changes\/[^/]+\/tasks\.md$/;

function parseEvents(output) {
  const events = [];
  for (const line of String(output ?? '').split(/\r?\n/)) {
    try {
      const record = JSON.parse(line);
      if (record && typeof record === 'object') events.push(record);
    } catch {
      // Línea que no es un evento: se ignora.
    }
  }
  return events;
}

const toSlashes = value =>
  value.split(path.sep).join('/').replaceAll('\\', '/');

// Resuelve enlaces y nombres cortos de Windows (8.3) para comparar contra la raíz.
function resolveReal(target) {
  try {
    return fs.realpathSync.native(target);
  } catch {
    const parent = path.dirname(target);
    if (parent === target) return target;
    return path.join(resolveReal(parent), path.basename(target));
  }
}

function normalizePath(file, root) {
  if (!root) return toSlashes(file);
  const absolute = resolveReal(path.resolve(root, file));
  const relative = path.relative(resolveReal(path.resolve(root)), absolute);
  const inside =
    relative && !relative.startsWith('..') && !path.isAbsolute(relative);
  return toSlashes(inside ? relative : absolute);
}

function patchPaths(text) {
  return [...text.matchAll(PATCH_FILE)].map(match => match[1].trim());
}

const SWITCHES =
  /^-(?:Force|Append|NoNewline|Recurse|NoClobber|WhatIf|Confirm|PassThru|a|i\S*)$/i;

function tokenRaw(match, start) {
  return match[start] ?? match[start + 1] ?? match[start + 2] ?? null;
}

// Un destino que es una variable de la terminal no se puede resolver.
function usable(value) {
  return value && !/^[$-]/.test(value) ? value : null;
}

function tokenValue(match, start) {
  return usable(tokenRaw(match, start));
}

function namedOrPositional(args, names, which) {
  const tokens = [...String(args).matchAll(TOKENS)].map(match => ({
    value: tokenRaw(match, 1),
    quoted: match[0][0] === "'" || match[0][0] === '"',
  }));
  const wanted = names.map(name => `-${name.toLowerCase()}`);
  const positional = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const { value, quoted } = tokens[index];
    if (!quoted && value.startsWith('-')) {
      if (wanted.includes(value.toLowerCase())) {
        return usable(tokens[index + 1]?.value);
      }
      if (!SWITCHES.test(value)) index += 1;
      continue;
    }
    positional.push(value);
  }
  return usable(which === 'last' ? positional.at(-1) : positional[0]);
}

// Escrituras de archivos que hace un comando de terminal, en el orden del comando.
// Solo se guarda el nombre del comando y el destino, nunca el texto del comando.
function shellWrites(command) {
  if (typeof command !== 'string') return [];
  const found = new Map();
  for (const rule of SHELL_WRITES) {
    for (const match of command.matchAll(rule.pattern)) {
      if (found.has(match.index) || (rule.when && !rule.when(match))) continue;
      found.set(match.index, {
        comando: rule.comando ? rule.comando(match) : match[1],
        destino: rule.destino(match),
      });
    }
  }
  return [...found.entries()]
    .sort(([left], [right]) => left - right)
    .map(([, write]) => write);
}

function editedPaths(args) {
  if (typeof args === 'string') return patchPaths(args);
  const direct = PATH_KEYS.map(key => args?.[key]).filter(
    value => typeof value === 'string' && value,
  );
  if (direct.length > 0) return direct;
  return Object.values(args ?? {}).flatMap(value =>
    typeof value === 'string' ? patchPaths(value) : [],
  );
}

const agentLabel = data => data?.agentDisplayName ?? data?.agentName ?? null;

// Recorre los eventos en orden. Con identificadores de agente en la salida, esos
// mandan: lo que no tiene `agentId` es del orquestador. Si no los hay, una edición
// dentro de la ejecución de un subagente (o de la herramienta de delegación, si la
// salida no trae eventos de subagente) es de ese subagente.
function collect(events) {
  const byAgentId = events.some(item => item.agentId);
  const hasSubagentEvents = events.some(
    item => item.type === 'subagent.started',
  );
  const failed = new Set(
    events
      .filter(
        item =>
          item.type === 'tool.execution_complete' &&
          item.data?.success === false,
      )
      .map(item => item.data.toolCallId),
  );
  const agents = [];
  const edits = [];
  const shell = [];
  const all = [];
  const delegations = new Set();
  let running = 0;
  let sawTools = false;

  for (const item of events) {
    const data = item.data ?? {};
    if (item.type === 'subagent.started') {
      agents.push(agentLabel(data));
      running += 1;
    } else if (item.type === 'subagent.completed') {
      running = Math.max(0, running - 1);
    } else if (item.type === 'tool.execution_complete') {
      delegations.delete(data.toolCallId);
    } else if (item.type === 'tool.execution_start') {
      sawTools = true;
      if (data.toolName === 'task' && !hasSubagentEvents) {
        agents.push(data.arguments?.agent_type ?? null);
        delegations.add(data.toolCallId);
      }
      const isEdit = EDIT_TOOLS.has(data.toolName);
      const isShell = SHELL_TOOLS.has(data.toolName);
      if ((!isEdit && !isShell) || failed.has(data.toolCallId)) continue;
      const writes = isShell ? shellWrites(data.arguments?.command) : [];
      const paths = isShell
        ? writes.map(write => write.destino).filter(Boolean)
        : editedPaths(data.arguments);
      all.push(...paths);
      const nested = byAgentId
        ? Boolean(item.agentId)
        : running > 0 || delegations.size > 0;
      if (nested) continue;
      if (isShell) {
        for (const write of writes) {
          shell.push(write);
          edits.push(write.destino ?? UNKNOWN_PATH);
        }
        continue;
      }
      edits.push(...(paths.length > 0 ? paths : [UNKNOWN_PATH]));
    }
  }
  return {
    agents: agents.filter(Boolean),
    edits,
    shell,
    all,
    sawActivity: sawTools || agents.length > 0,
  };
}

// Todas las rutas que la sesión editó, por cualquier agente y por herramienta o
// terminal. No se guarda en el registro: el controlador la compara con los archivos
// que cambió la vuelta.
export function tracedPaths(output, { root } = {}) {
  const { all } = collect(parseEvents(output));
  return [...new Set(all.map(file => normalizePath(file, root)))];
}

export function buildTrace(
  output,
  { root, onOmit = () => {}, maxEdits = MAX_EDITS } = {},
) {
  const { agents, edits, shell, sawActivity } = collect(parseEvents(output));
  if (!sawActivity) {
    return {
      agentes: [],
      orquestadorEdito: null,
      ediciones: [],
      edicionesOmitidas: 0,
      escriturasTerminal: [],
      omitido: 'sin_eventos',
    };
  }
  const normalize = file =>
    file === UNKNOWN_PATH ? file : normalizePath(file, root);
  const files = [...new Set(edits.map(normalize))].filter(
    file => !CHANGE_TASKS.test(file),
  );
  const destinations = sanitizeList(
    shell.map(write =>
      write.destino ? normalize(write.destino) : UNKNOWN_PATH,
    ),
    { max: maxEdits, onOmit },
  );
  const writes = shell.slice(0, maxEdits).map((write, index) => ({
    comando: write.comando,
    destino:
      destinations[index] === UNKNOWN_PATH ? null : destinations[index] ?? null,
  }));
  return {
    agentes: sanitizeList(agents, { length: 100, onOmit }),
    orquestadorEdito: files.length > 0,
    ediciones: sanitizeList(files, { max: maxEdits, onOmit }),
    edicionesOmitidas: Math.max(0, files.length - maxEdits),
    escriturasTerminal: writes,
    omitido: null,
  };
}
