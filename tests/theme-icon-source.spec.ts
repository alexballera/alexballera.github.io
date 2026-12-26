import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const fuente = readFileSync(join(__dirname, '..', 'src', 'components', 'ui', 'ThemeIcon.astro'), 'utf8');

describe('ThemeIcon.astro: consola sin errores donde no hay botón', () => {
  it('no llama addEventListener sobre getElementById("themeToggle") sin guarda', () => {
    const sinGuarda = /getElementById\(\s*["']themeToggle["']\s*\)\s*\.\s*addEventListener/.test(fuente);
    expect(sinGuarda, 'getElementById(...).addEventListener lanza TypeError si el botón no existe').toBe(false);
  });

  it('protege el acceso al botón con ?. o con una condición', () => {
    const optional = /getElementById\(\s*["']themeToggle["']\s*\)\s*\?\.\s*addEventListener/.test(fuente);
    const conIf = /if\s*\([^)]*(themeToggle|toggle|button|boton)[^)]*\)/i.test(fuente);
    expect(optional || conIf).toBe(true);
  });
});
