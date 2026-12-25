// Comparación de rutas del loop SDD + TDD (por ejemplo, la raíz de planificación
// que informa OpenSpec contra la elegida).
//
// Es código local porque el loop debe comparar rutas igual en cada sistema sin
// depender de las herramientas de desarrollo del proyecto; no contiene lógica de
// dominio.

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

// Windows no distingue mayúsculas en las rutas. En macOS depende del disco: si dos
// rutas solo difieren en mayúsculas, decide la ruta real, que trae la
// capitalización almacenada; si alguna no existe, se consideran distintas.
export function samePath(
  a,
  b,
  { platform = process.platform, realpath = fs.realpathSync.native } = {},
) {
  const left = path.resolve(a);
  const right = path.resolve(b);
  if (left === right) return true;
  if (left.toLowerCase() !== right.toLowerCase()) return false;
  if (platform === 'win32') return true;
  if (platform !== 'darwin') return false;
  try {
    return realpath(left) === realpath(right);
  } catch {
    return false;
  }
}
