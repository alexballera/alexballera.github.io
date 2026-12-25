#!/usr/bin/env node

/**
 * Verifica paridad de claves i18n entre idiomas.
 * Base: 'es'. Compara contra el resto (en).
 * Falla (exit 1) si:
 *  - Falta una clave en algún idioma.
 *  - Hay claves extra (opcional: sólo warn por ahora).
 */
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

// ui.ts importa segmentos sin extensión, así que Node no puede cargarlo directamente
// (ni siquiera con type stripping): se empaqueta con esbuild y se importa en memoria.
let uiModule;
try {
  const entry = fileURLToPath(new URL('../src/i18n/ui.ts', import.meta.url));
  const result = await build({ entryPoints: [entry], bundle: true, write: false, platform: 'node', format: 'esm', logLevel: 'silent' });
  const code = result.outputFiles[0].text;
  uiModule = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
} catch (err) {
  console.error('[i18n:check] No se pudo cargar src/i18n/ui.ts.');
  console.error('Error original:', err && err.message);
  process.exit(1);
}
const { ui, defaultLang } = uiModule;

const base = ui[defaultLang];
const langs = Object.keys(ui).filter(l => l !== defaultLang);

const missing = [];
const extra = [];

for (const k of Object.keys(base)) {
  for (const l of langs) {
    if (!(k in ui[l])) missing.push({ key: k, lang: l });
  }
}

for (const l of langs) {
  for (const k of Object.keys(ui[l])) {
    if (!(k in base)) extra.push({ key: k, lang: l });
  }
}

if (missing.length) {
  console.error('[i18n:check] FALTAN claves:');
  for (const m of missing) console.error(`  - ${m.key} (${m.lang})`);
}

if (extra.length) {
  console.warn('[i18n:check] Claves extra (OK pero revisar):');
  for (const e of extra) console.warn(`  - ${e.key} (${e.lang})`);
}

if (missing.length) {
  console.error(`\n[i18n:check] ERROR: ${missing.length} claves faltantes.`);
  process.exit(1);
}

console.log('[i18n:check] OK: paridad completa.');
