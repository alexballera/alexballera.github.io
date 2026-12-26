import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '..');
const leer = (ruta: string) => readFileSync(join(root, ...ruta.split('/')), 'utf8');

const filtroPrefijo = 'startsWith(`/${lang}/`)';
const enlacePrefijo = /href=\{`\/\$\{lang\}\//;

// Componentes que filtran contenido por idioma.
const filtran = [
  'src/components/blog/ListPosts.astro',
  'src/components/blog/LastPost.astro',
  'src/components/blog/Tags.astro',
  'src/components/blog/Languages.astro',
  'src/components/layout/NavigationArticles.astro',
  'src/components/portfolio/ListProjects.astro',
];

// Componentes que generan enlaces internos y deben respetar el idioma.
const enlazan = [
  'src/components/blog/ListPosts.astro',
  'src/components/ui/Tag.astro',
  'src/components/ui/Capsule.astro',
];

describe('Componentes sin prefijo fijo de idioma', () => {
  for (const archivo of [...new Set([...filtran, ...enlazan])]) {
    it(`${archivo} no filtra con startsWith('/\${lang}/') ni enlaza con /\${lang}/ fijo`, () => {
      const fuente = leer(archivo);
      expect(fuente).not.toContain(filtroPrefijo);
      expect(fuente).not.toMatch(enlacePrefijo);
    });
  }

  for (const archivo of filtran) {
    it(`${archivo} filtra con isUrlInLang`, () => {
      expect(leer(archivo)).toContain('isUrlInLang');
    });
  }

  for (const archivo of enlazan) {
    it(`${archivo} construye enlaces con useTranslatedPath`, () => {
      expect(leer(archivo)).toContain('useTranslatedPath');
    });
  }
});
