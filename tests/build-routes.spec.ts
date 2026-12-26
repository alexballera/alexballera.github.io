import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const root = join(__dirname, '..');

let outDir = '';
let buildStatus: number | null = null;
let buildLog = '';

const html = (...partes: string[]) => readFileSync(join(outDir, ...partes, 'index.html'), 'utf8');
const existe = (...partes: string[]) => existsSync(join(outDir, ...partes, 'index.html'));

const htmlsDe = (carpeta: string): string[] => {
  if (!existsSync(carpeta)) return [];
  return readdirSync(carpeta, { withFileTypes: true }).flatMap((entrada) => {
    const ruta = join(carpeta, entrada.name);
    if (entrada.isDirectory()) return htmlsDe(ruta);
    return entrada.name.endsWith('.html') ? [ruta] : [];
  });
};

beforeAll(() => {
  // Carpeta temporal distinta de dist para no pisar la salida de la persona.
  outDir = mkdtempSync(join(tmpdir(), 'build-routes-'));
  const resultado = spawnSync(`npx astro build --outDir "${outDir}"`, {
    cwd: root,
    shell: true,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  buildStatus = resultado.status;
  buildLog = `${resultado.stdout ?? ''}\n${resultado.stderr ?? ''}`;
}, 180000);

afterAll(() => {
  if (outDir) rmSync(outDir, { recursive: true, force: true });
});

describe('Build real: español en la raíz', () => {
  it('el build termina con código 0', () => {
    expect(buildStatus, buildLog.slice(-3000)).toBe(0);
  });

  describe('Entrada a la raíz', () => {
    it('index.html no redirige y es la portada en español', () => {
      const pagina = html();
      expect(pagina).not.toContain('http-equiv="refresh"');
      // Redirecciones reales; leer window.location en scripts cliente es legítimo.
      expect(pagina).not.toMatch(/(window\.)?location(\.href)?\s*=[^=]/);
      expect(pagina).not.toMatch(/location\.(replace|assign)\(/);
      expect(pagina).not.toMatch(/url=\/es/i);
      expect(pagina).not.toContain('href="/es/"');
      expect(pagina).toMatch(/<html[^>]*\slang="es"/);
      expect(pagina).toContain('Experiencia');
      expect(pagina).toContain('Proyectos');
    });
  });

  describe('Páginas en español', () => {
    const rutas = [
      ['about-me'],
      ['blog', 'posts'],
      ['portfolio', 'abes'],
      ['portfolio', 'arawak'],
      ['portfolio', 'chery'],
      ['portfolio', 'rmotion'],
    ];
    for (const ruta of rutas) {
      it(`/${ruta.join('/')}/ existe con lang="es"`, () => {
        expect(existe(...ruta)).toBe(true);
        expect(html(...ruta)).toMatch(/<html[^>]*\slang="es"/);
      });
    }
  });

  describe('Inglés', () => {
    for (const ruta of [['en'], ['en', 'about-me']]) {
      it(`/${ruta.join('/')}/ existe con lang="en"`, () => {
        expect(existe(...ruta)).toBe(true);
        expect(html(...ruta)).toMatch(/<html[^>]*\slang="en"/);
      });
    }
  });

  describe('Ruta antigua', () => {
    it('la salida no tiene carpeta es/', () => {
      expect(existsSync(join(outDir, 'es'))).toBe(false);
    });

    it('ningún .html redirige a /es', () => {
      const paginas = htmlsDe(outDir);
      // Evita un falso verde si el build no produjo nada.
      expect(paginas.length).toBeGreaterThan(0);
      const conRedireccion = paginas.filter((ruta) => {
        const contenido = readFileSync(ruta, 'utf8');
        return /url=\/es/i.test(contenido) || /http-equiv=["']?refresh/i.test(contenido);
      });
      expect(conRedireccion).toEqual([]);
    });
  });
});
