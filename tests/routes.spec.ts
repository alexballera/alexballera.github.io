import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '..');
const pages = join(root, 'src', 'pages');

const leer = (...partes: string[]) => readFileSync(join(...partes), 'utf8');

// Páginas que hoy viven en src/pages/es y deben quedar en la raíz.
const paginasEs = [
  'index.astro',
  'about-me.md',
  'blog/index.astro',
  'blog/posts/how-to-create-an-animated-border-with-tailwind.md',
  'blog/posts/index.astro',
  'blog/posts/markdown-tutorial.md',
  'blog/posts/primer-post.md',
  'blog/posts/readme-neonmint.md',
  'blog/tags/[tag].astro',
  'blog/tags/index.astro',
  'blog/techs/[category].astro',
  'blog/techs/index.astro',
  'portfolio/abes.md',
  'portfolio/arawak.md',
  'portfolio/chery.md',
  'portfolio/rmotion.md',
];

describe('Estructura de rutas: español en la raíz', () => {
  describe('Ruta antigua', () => {
    it('src/pages/es no existe', () => {
      expect(existsSync(join(pages, 'es'))).toBe(false);
    });
  });

  describe('Páginas en español', () => {
    for (const ruta of paginasEs) {
      it(`existe src/pages/${ruta}`, () => {
        expect(existsSync(join(pages, ...ruta.split('/')))).toBe(true);
      });
    }
  });

  describe('Entrada a la raíz', () => {
    it('index.astro no redirige', () => {
      const fuente = leer(pages, 'index.astro');
      expect(fuente).not.toContain('http-equiv="refresh"');
      expect(fuente).not.toContain('window.location');
      expect(fuente).not.toMatch(/\/\$\{defaultLang\}/);
    });

    it('index.astro es la portada: importa Layout y define contenido', () => {
      const fuente = leer(pages, 'index.astro');
      expect(fuente).toMatch(/import\s+Layout\s+from\s+["'][^"']*layouts\/Layout\.astro["']/);
      expect(fuente).toContain('<Layout');
      expect(fuente).toContain('<HeroIndex');
      expect(fuente).toContain('id="experience"');
      expect(fuente).toContain('id="projects"');
    });
  });

  describe('Inglés', () => {
    for (const ruta of [
      'en/index.astro',
      'en/about-me.md',
      'en/blog/index.astro',
      'en/portfolio/abes.md',
      'en/portfolio/arawak.md',
      'en/portfolio/chery.md',
      'en/portfolio/rmotion.md',
    ]) {
      it(`conserva src/pages/${ruta}`, () => {
        expect(existsSync(join(pages, ...ruta.split('/')))).toBe(true);
      });
    }
  });

  describe('Configuración i18n de Astro', () => {
    const config = () => leer(root, 'astro.config.mjs');

    it('el idioma por defecto es es', () => {
      expect(config()).toMatch(/defaultLocale:\s*["']es["']/);
    });

    it('prefixDefaultLocale es false', () => {
      expect(config()).toMatch(/prefixDefaultLocale:\s*false/);
    });
  });
});
