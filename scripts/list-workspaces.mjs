// Lista los paquetes de un monorepo npm en el formato que pide `checks.workspaces`
// de `.sdd/config.json`: una línea JSON por paquete con `name` y `location`.
// `npm` no imprime ese formato. Admite rutas literales y patrones `dir/*`; un
// proyecto con patrones más complejos declara su propio comando.

import console from 'node:console';
import fs from 'node:fs';
import path from 'node:path';

const manifestOf = location => path.join(location, 'package.json');

function expand(pattern) {
  if (!pattern.endsWith('/*')) return [pattern];
  const base = pattern.slice(0, -2);
  if (!fs.existsSync(base)) return [];
  return fs
    .readdirSync(base, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => `${base}/${entry.name}`);
}

const { workspaces = [] } = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const patterns = Array.isArray(workspaces)
  ? workspaces
  : workspaces.packages ?? [];

for (const location of patterns.flatMap(expand)) {
  if (!fs.existsSync(manifestOf(location))) continue;
  const { name } = JSON.parse(fs.readFileSync(manifestOf(location), 'utf8'));
  console.log(
    JSON.stringify({ name, location: location.replaceAll('\\', '/') }),
  );
}
