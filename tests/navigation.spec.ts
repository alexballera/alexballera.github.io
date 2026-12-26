import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '..');
const leer = (...partes: string[]) => readFileSync(join(root, ...partes), 'utf8');

// Los componentes .astro no se ejecutan con vitest: se verifica su código fuente.
describe('Navegación: Navigation.astro', () => {
  const fuente = () => leer('src', 'components', 'layout', 'Navigation.astro');

  it('no arma el prefijo de idioma a mano', () => {
    expect(fuente()).not.toMatch(/`\/\$\{lang\}/);
    expect(fuente()).not.toMatch(/langPrefix/);
  });

  it('importa y usa useTranslatedPath', () => {
    const f = fuente();
    expect(f).toMatch(/import\s*\{[^}]*\buseTranslatedPath\b[^}]*\}\s*from\s*['"][^'"]*i18n\/utils['"]/);
    expect(f).toMatch(/useTranslatedPath\(\s*lang\s*\)/);
  });
});

describe('Selector de idioma: LanguageSwitcher.astro', () => {
  const fuente = () => leer('src', 'components', 'ui', 'LanguageSwitcher.astro');

  it('no arma el prefijo con `/${code}`', () => {
    expect(fuente()).not.toMatch(/`\/\$\{code\}/);
  });

  it('no recorta el primer segmento de la URL a mano', () => {
    expect(fuente()).not.toMatch(/splice\(\s*0\s*,\s*2\s*\)/);
    expect(fuente()).not.toMatch(/baseRoute/);
  });

  it('importa y usa getLanguageLinks', () => {
    const f = fuente();
    expect(f).toMatch(/import\s*\{[^}]*\bgetLanguageLinks\b[^}]*\}\s*from\s*['"][^'"]*i18n\/utils['"]/);
    expect(f).toMatch(/getLanguageLinks\(\s*Astro\.url\.pathname\s*(,|\))/);
  });
});

describe('Selector de idioma accesible: script de LanguageSwitcher.astro', () => {
  const fuente = () => leer('src', 'components', 'ui', 'LanguageSwitcher.astro');
  const script = () => /<script[^>]*>([\s\S]*?)<\/script>/.exec(fuente())?.[1] ?? '';

  it('el disparador sigue siendo un <button> (Enter y Espacio lo abren)', () => {
    expect(fuente()).toMatch(/<button\b[^>]*\bid="language-switcher"/);
  });

  it('el script actualiza aria-expanded con setAttribute al abrir y cerrar', () => {
    const s = script();
    expect(s).toMatch(/setAttribute\(\s*["']aria-expanded["']\s*,\s*["']true["']/);
    expect(s).toMatch(/setAttribute\(\s*["']aria-expanded["']\s*,\s*["']false["']/);
  });

  it('el script maneja la tecla Escape para cerrar el menú', () => {
    const s = script();
    expect(s).toMatch(/addEventListener\(\s*["']keydown["']/);
    expect(s).toMatch(/["']Escape["']/);
  });
});

describe('Portada: HeroIndex.astro', () => {
  it('sigue usando useTranslatedPath y no arma prefijo manual', () => {
    const f = leer('src', 'components', 'portfolio', 'HeroIndex.astro');
    expect(f).toContain('useTranslatedPath');
    expect(f).not.toMatch(/`\/\$\{lang\}/);
  });
});
