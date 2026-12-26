import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, sep } from 'node:path';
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

const sinBarraFinal = (ruta: string) => (ruta.length > 1 ? ruta.replace(/\/$/, '') : ruta);

// hrefs de los <a> del fragmento (sin hash vacío ni consultas).
const enlacesA = (fragmento: string): string[] =>
  [...fragmento.matchAll(/<a\s[^>]*?href=["']([^"']*)["']/g)].map((m) => m[1]);

const etiquetasLink = (pagina: string): Record<string, string>[] =>
  [...pagina.matchAll(/<link\s[^>]*>/g)].map((m) =>
    Object.fromEntries([...m[0].matchAll(/([a-zA-Z-]+)="([^"]*)"/g)].map((a) => [a[1], a[2]]))
  );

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
    // Textos de UI en español presentes y sus equivalentes en inglés ausentes (src/i18n/segments).
    const rutas: { ruta: string[]; es: string[]; en: string[] }[] = [
      { ruta: ['about-me'], es: ['¿Quién soy?', 'Experiencia'], en: ['Who am I?', 'Experience'] },
      {
        ruta: ['blog', 'posts'],
        es: ['Categorías', 'Tecnologías', 'Todos'],
        en: ['Categories', 'Technologies'],
      },
      ...['abes', 'arawak', 'chery', 'rmotion'].map((p) => ({
        ruta: ['portfolio', p],
        es: ['Tabla de Contenidos', 'Contáctame'],
        en: ['Table of Contents', 'Contact me'],
      })),
    ];
    for (const { ruta, es, en } of rutas) {
      it(`/${ruta.join('/')}/ existe con lang="es"`, () => {
        expect(existe(...ruta)).toBe(true);
        expect(html(...ruta)).toMatch(/<html[^>]*\slang="es"/);
      });

      it(`/${ruta.join('/')}/ muestra la UI en español y no en inglés`, () => {
        const pagina = html(...ruta);
        for (const texto of es) expect(pagina, `falta "${texto}"`).toContain(texto);
        for (const texto of en) expect(pagina, `sobra "${texto}"`).not.toContain(texto);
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

  describe('Contenido servido', () => {
    it('/blog/posts/ lista entradas (no está vacío)', () => {
      const enlaces = enlacesA(html('blog', 'posts')).filter((h) => /^\/blog\/posts\/[^/]+/.test(h));
      expect(enlaces.length).toBeGreaterThan(0);
    });

    it('/en/ está en inglés', () => {
      const pagina = html('en');
      expect(pagina).toContain('Experience');
      expect(pagina).toContain('Projects');
      expect(pagina).not.toContain('Experiencia');
    });

    it('/en/about-me/ tiene texto en inglés', () => {
      const pagina = html('en', 'about-me');
      expect(pagina).toContain('Who am I?');
      expect(pagina).not.toContain('¿Quién soy?');
    });
  });

  describe('Navegación en inglés', () => {
    const paginasEn: string[][] = [['en'], ['en', 'about-me'], ['en', 'blog']];
    const post = ['en', 'blog', 'posts', 'first-post'];

    const comprobar = (ruta: string[]) => {
      // El selector de idioma (#language-menu) enlaza legítimamente al español sin prefijo.
      const pagina = html(...ruta).replace(/<div[^>]*id="language-menu"[^>]*>[\s\S]*?<\/div>/, '');
      const internos = enlacesA(pagina).filter(
        (h) => h.startsWith('/') && !h.startsWith('//') && !/\.[a-z0-9]+$/i.test(h.split('#')[0])
      );
      expect(internos.length).toBeGreaterThan(0);
      expect(internos.filter((h) => h !== '/en' && !h.startsWith('/en/'))).toEqual([]);
    };

    for (const ruta of paginasEn) {
      it(`/${ruta.join('/')}/ solo enlaza a /en/...`, () => comprobar(ruta));
    }

    it('una página de post en inglés solo enlaza a /en/...', () => {
      expect(existe(...post)).toBe(true);
      comprobar(post);
    });

    it('el logo de /en/ apunta a /en/', () => {
      const logo = /<a[^>]*href="([^"]*)"[^>]*aria-label="Go to home"/.exec(html('en'));
      expect(logo?.[1]).toMatch(/^\/en\/?$/);
    });

    it('el enlace de perfil del Hero de /en/blog/ apunta a /en/about-me', () => {
      const hrefs = enlacesA(html('en', 'blog'));
      expect(hrefs.some((h) => /^\/en\/about-me\/?$/.test(h))).toBe(true);
      expect(hrefs.filter((h) => /^\/about-me\/?$/.test(h))).toEqual([]);
    });

    it('el enlace "volver al blog" del post apunta a /en/blog', () => {
      const hrefs = enlacesA(html(...['en', 'blog', 'posts', 'first-post']));
      expect(hrefs.some((h) => /^\/en\/blog\/?$/.test(h))).toBe(true);
      expect(hrefs.filter((h) => /^\/blog\/?$/.test(h))).toEqual([]);
    });

    it('el enlace de /en/about-me/ a su propia página apunta a /en/about-me', () => {
      const pagina = html('en', 'about-me').replace(/<div[^>]*id="language-menu"[^>]*>[\s\S]*?<\/div>/, '');
      const hrefs = enlacesA(pagina);
      expect(hrefs.filter((h) => /^\/about-me\/?$/.test(h))).toEqual([]);
    });
  });

  describe('Navegación en español', () => {
    it('el menú de / no contiene /es/ y enlaza a destinos sin prefijo', () => {
      const nav = /<nav[^>]*aria-label="Main Navigation"[^>]*>([\s\S]*?)<\/nav>/.exec(html());
      expect(nav).not.toBeNull();
      const hrefs = enlacesA(nav?.[1] ?? '');
      expect(hrefs.length).toBeGreaterThan(0);
      expect(hrefs.filter((h) => /^\/es(\/|$)/.test(h))).toEqual([]);
      expect(hrefs.filter((h) => /^\/en(\/|$)/.test(h))).toEqual([]);
    });

    it('ninguna página en español enlaza a /es', () => {
      const paginas = htmlsDe(outDir);
      const malas = paginas.filter((ruta) => enlacesA(readFileSync(ruta, 'utf8')).some((h) => /^\/es(\/|$)/.test(h)));
      expect(malas).toEqual([]);
    });
  });

  describe('Selector de idioma', () => {
    // Asocia cada href con su etiqueta visible (texto del <a>).
    const selector = (...partes: string[]): Record<string, string> => {
      const bloque = /id="language-menu"[^>]*>([\s\S]*?)<\/div>/.exec(html(...partes));
      expect(bloque).not.toBeNull();
      const pares = [...(bloque?.[1] ?? '').matchAll(/<a\s[^>]*?href=["']([^"']*)["'][^>]*>([\s\S]*?)<\/a>/g)].map(
        (m) => [
          m[2]
            .replace(/<[^>]*>/g, '')
            .replace(/\s+/g, ' ')
            .trim(),
          sinBarraFinal(m[1]),
        ]
      );
      expect(pares.map(([etiqueta]) => etiqueta).sort()).toEqual(['English', 'Español']);
      return Object.fromEntries(pares);
    };

    it('en /about-me/ Español enlaza a /about-me y English a /en/about-me', () => {
      expect(selector('about-me')).toEqual({ Español: '/about-me', English: '/en/about-me' });
    });

    it('en /en/about-me/ Español enlaza a /about-me y English a /en/about-me', () => {
      expect(selector('en', 'about-me')).toEqual({ Español: '/about-me', English: '/en/about-me' });
    });

    it('en / Español enlaza a la raíz, English a /en y ninguno usa /es', () => {
      const destinos = selector();
      expect(destinos).toEqual({ Español: '/', English: '/en' });
      expect(Object.values(destinos).filter((h) => /^\/es(\/|$)/.test(h))).toEqual([]);
    });
  });

  describe('Selector de idioma accesible', () => {
    const botonDe = (...partes: string[]): string => {
      const m = /<button\b[^>]*\bid="language-switcher"[^>]*>/.exec(html(...partes));
      expect(m, 'no hay <button id="language-switcher">').not.toBeNull();
      return m?.[0] ?? '';
    };

    it('en / el botón tiene aria-label traducido, aria-haspopup y aria-expanded="false"', () => {
      const boton = botonDe();
      expect(boton).toContain('aria-label="Cambiar idioma"');
      expect(boton).toMatch(/aria-haspopup="(true|menu)"/);
      expect(boton).toContain('aria-expanded="false"');
    });

    it('en /en/ el botón tiene aria-label "Switch language"', () => {
      const boton = botonDe('en');
      expect(boton).toContain('aria-label="Switch language"');
      expect(boton).toMatch(/aria-haspopup="(true|menu)"/);
      expect(boton).toContain('aria-expanded="false"');
    });
  });

  describe('Metadatos', () => {
    // Falla si el href falta o está vacío.
    const rutaDe = (href: string | undefined): string => {
      if (href === undefined || href.trim() === '') throw new Error('href ausente o vacío');
      return sinBarraFinal(new URL(href, 'http://x').pathname);
    };

    const comprobar = (partes: string[], canonicalEsperado: string) => {
      const pagina = html(...partes);
      const alternates = etiquetasLink(pagina).filter((l) => l.rel === 'alternate' && l.hreflang);
      for (const idioma of ['es', 'en', 'x-default']) {
        const enlace = alternates.filter((l) => l.hreflang === idioma);
        expect(enlace, `falta hreflang="${idioma}"`).toHaveLength(1);
        expect(enlace[0].href?.trim(), `hreflang="${idioma}" sin href`).toBeTruthy();
      }
      const porIdioma = Object.fromEntries(alternates.map((l) => [l.hreflang, rutaDe(l.href)]));
      expect(porIdioma).toMatchObject({ es: '/', en: '/en', 'x-default': '/' });
      const canonical = etiquetasLink(pagina).filter((l) => l.rel === 'canonical');
      expect(canonical).toHaveLength(1);
      expect(canonical[0].href?.trim(), 'canonical sin href').toBeTruthy();
      expect(rutaDe(canonical[0].href)).toBe(canonicalEsperado);
    };

    it('/ emite hreflang es/en/x-default y canonical a /', () => comprobar([], '/'));
    it('/en/ emite hreflang es/en/x-default y canonical a /en', () => comprobar(['en'], '/en'));

    it('sitemap*.xml no contiene /es/', () => {
      const sitemaps = readdirSync(outDir).filter((f) => /^sitemap.*\.xml$/.test(f));
      expect(sitemaps.length).toBeGreaterThan(0);
      for (const archivo of sitemaps) {
        expect(readFileSync(join(outDir, archivo), 'utf8')).not.toMatch(/\/es\//);
      }
    });

    it('rss.xml no contiene /es/ y tiene entradas', () => {
      const ruta = join(outDir, 'rss.xml');
      expect(existsSync(ruta)).toBe(true);
      const rss = readFileSync(ruta, 'utf8');
      expect(rss).toContain('<item>');
      expect(rss).not.toMatch(/\/es\//);
    });
  });

  describe('Canonical y ruta generada', () => {
    // Detecta si el sistema de archivos distingue mayúsculas: dos archivos que solo difieren
    // por capitalización son dos entradas distintas únicamente si lo distingue.
    const fsDistingueMayusculas = (): boolean => {
      const tmp = mkdtempSync(join(tmpdir(), 'case-fs-'));
      try {
        writeFileSync(join(tmp, 'a.txt'), '1');
        writeFileSync(join(tmp, 'A.txt'), '2');
        return readdirSync(tmp).length === 2;
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
    };

    // Pares { ruta esperada según el archivo, pathname del canonical } de cada index.html.
    const pares = (): { archivo: string; esperada: string; canonical: string }[] =>
      htmlsDe(outDir)
        .filter((ruta) => basename(ruta) === 'index.html')
        .map((ruta) => {
          const carpeta = relative(outDir, dirname(ruta)).split(sep).filter(Boolean).join('/');
          const href = etiquetasLink(readFileSync(ruta, 'utf8')).find((l) => l.rel === 'canonical')?.href;
          if (href === undefined || href.trim() === '') {
            return { archivo: carpeta || '/', esperada: '', canonical: '(canonical ausente)' };
          }
          return {
            archivo: carpeta || '/',
            esperada: sinBarraFinal(`/${carpeta}`),
            canonical: sinBarraFinal(decodeURIComponent(new URL(href, 'http://x').pathname)),
          };
        });

    it('el canonical de toda página generada coincide con su ruta (sin distinguir mayúsculas)', () => {
      const todos = pares();
      expect(todos.length).toBeGreaterThan(0);
      // Windows fusiona carpetas que difieren solo por mayúsculas (tags CSS/css), por eso es insensible.
      const distintos = todos.filter((p) => p.canonical.toLowerCase() !== p.esperada.toLowerCase());
      expect(distintos).toEqual([]);
    });

    it('el canonical coincide con la ruta respetando mayúsculas (solo si el sistema de archivos las distingue)', (ctx) => {
      // En sistemas que no distinguen mayúsculas la capitalización de la carpeta es ambigua: se omite.
      if (!fsDistingueMayusculas()) return ctx.skip();
      const distintos = pares().filter((p) => p.canonical !== p.esperada);
      expect(distintos).toEqual([]);
    });
  });

  describe('Página sin equivalente', () => {
    const destinosSelector = (...partes: string[]): Record<string, string> => {
      const bloque = /id="language-menu"[^>]*>([\s\S]*?)<\/div>/.exec(html(...partes));
      expect(bloque).not.toBeNull();
      return Object.fromEntries(
        [...(bloque?.[1] ?? '').matchAll(/<a\s[^>]*?href=["']([^"']*)["'][^>]*>([\s\S]*?)<\/a>/g)].map((m) => [
          m[2]
            .replace(/<[^>]*>/g, '')
            .replace(/\s+/g, ' ')
            .trim(),
          sinBarraFinal(m[1]),
        ])
      );
    };
    const hreflangsDe = (...partes: string[]): string[] =>
      etiquetasLink(html(...partes))
        .filter((l) => l.rel === 'alternate' && l.hreflang)
        .map((l) => l.hreflang);

    it('/blog/posts/primer-post/ enlaza English a /en y no emite hreflang en', () => {
      expect(existe('blog', 'posts', 'primer-post')).toBe(true);
      expect(destinosSelector('blog', 'posts', 'primer-post').English).toBe('/en');
      const idiomas = hreflangsDe('blog', 'posts', 'primer-post');
      expect(idiomas).not.toContain('en');
      expect(idiomas).toContain('es');
    });

    it('/en/blog/posts/first-post/ enlaza Español a / y no emite hreflang es ni x-default', () => {
      // x-default apuntaría a la versión en español, que no existe: se omite.
      expect(existe('en', 'blog', 'posts', 'first-post')).toBe(true);
      expect(destinosSelector('en', 'blog', 'posts', 'first-post').Español).toBe('/');
      const idiomas = hreflangsDe('en', 'blog', 'posts', 'first-post');
      expect(idiomas).not.toContain('es');
      expect(idiomas).not.toContain('x-default');
      expect(idiomas).toContain('en');
    });

    it('/blog/posts/ enlaza English a /en (no existe /en/blog/posts/)', () => {
      expect(destinosSelector('blog', 'posts').English).toBe('/en');
    });

    it('/about-me y /en/about-me siguen enlazándose entre sí y emiten los tres hreflang', () => {
      expect(destinosSelector('about-me').English).toBe('/en/about-me');
      expect(destinosSelector('en', 'about-me').Español).toBe('/about-me');
      for (const ruta of [['about-me'], ['en', 'about-me']]) {
        expect(hreflangsDe(...ruta).sort()).toEqual(['en', 'es', 'x-default']);
      }
    });

    it('todos los href internos de las páginas revisadas existen en el build', () => {
      const paginas = [
        ['blog', 'posts'],
        ['blog', 'posts', 'primer-post'],
        ['en', 'blog', 'posts', 'first-post'],
        ['about-me'],
        ['en', 'about-me'],
        [],
        ['en'],
      ];
      const rotos: string[] = [];
      for (const partes of paginas) {
        for (const href of enlacesA(html(...partes))) {
          if (!href.startsWith('/') || href.startsWith('//')) continue;
          const ruta = href.split(/[?#]/)[0];
          if (ruta === '') continue;
          const relativa = ruta.replace(/^\//, '');
          const ok = /\.[a-z0-9]+$/i.test(ruta)
            ? existsSync(join(outDir, relativa))
            : existsSync(join(outDir, relativa, 'index.html'));
          if (!ok) rotos.push(`/${partes.join('/')} -> ${href}`);
        }
      }
      expect(rotos).toEqual([]);
    });
  });

  describe('Imágenes de las páginas de blog', () => {
    // URLs locales de <img src> y de url(...) en estilos; ignora data: y absolutas externas.
    const urlsDeImagen = (pagina: string): string[] => {
      const deImg = [...pagina.matchAll(/<img\s[^>]*?\ssrc=["']([^"']*)["']/g)].map((m) => m[1]);
      const deUrl = [...pagina.matchAll(/url\(\s*(?:&quot;|["'])?([^"')\s&]+)(?:&quot;|["'])?\s*\)/g)].map((m) => m[1]);
      return [...deImg, ...deUrl].filter((u) => u !== '' && !/^(data:|https?:|\/\/|#)/i.test(u));
    };

    const paginas: string[][] = [['blog', 'posts'], ['en', 'blog'], ['blog']];

    for (const partes of paginas) {
      it(`/${partes.join('/')}/ referencia imágenes con ruta absoluta que existe en el build`, (ctx) => {
        // /blog/ es opcional: se omite si la ruta no se genera.
        if (partes.join('/') === 'blog' && !existe(...partes)) return ctx.skip();
        const urls = urlsDeImagen(html(...partes));
        expect(urls.length, 'la página no referencia imágenes').toBeGreaterThan(0);
        const relativas = urls.filter((u) => !u.startsWith('/'));
        expect(relativas, 'rutas relativas a la página').toEqual([]);
        const faltan = urls.filter(
          (u) => u.startsWith('/') && !existsSync(join(outDir, decodeURIComponent(u.split(/[?#]/)[0])))
        );
        expect(faltan, 'imágenes que no existen en la salida').toEqual([]);
      });
    }
  });

  describe('Enlaces de compartir', () => {
    // URLs compartidas (parámetros u/url; en WhatsApp, text) de los <a> que apuntan a redes sociales.
    const urlsCompartidas = (pagina: string): string[] =>
      enlacesA(pagina)
        .map((h) => h.replace(/&amp;/g, '&'))
        .filter((h) => /^https?:\/\/(twitter\.com|www\.facebook\.com|api\.whatsapp\.com)\//.test(h))
        .flatMap((h) => {
          const url = new URL(h);
          const valor =
            url.searchParams.get('u') ??
            url.searchParams.get('url') ??
            (url.hostname === 'api.whatsapp.com' ? url.searchParams.get('text') : null);
          return valor ? [valor] : [];
        });

    const canonicalDe = (pagina: string): string => {
      const href = etiquetasLink(pagina).find((l) => l.rel === 'canonical')?.href;
      expect(href?.trim(), 'canonical sin href').toBeTruthy();
      return href ?? '';
    };

    const paginas: { nombre: string; partes: string[]; opcional: boolean }[] = [
      { nombre: '/blog/posts/primer-post/', partes: ['blog', 'posts', 'primer-post'], opcional: false },
      { nombre: '/blog/posts/', partes: ['blog', 'posts'], opcional: false },
      { nombre: '/en/blog/posts/first-post/', partes: ['en', 'blog', 'posts', 'first-post'], opcional: true },
      { nombre: '/en/blog/posts/', partes: ['en', 'blog', 'posts'], opcional: true },
    ];

    for (const { nombre, partes, opcional } of paginas) {
      it(`${nombre} no tiene doble barra tras el host en los enlaces de compartir`, (ctx) => {
        if (opcional && !existe(...partes)) return ctx.skip();
        const compartidas = urlsCompartidas(html(...partes));
        expect(compartidas.length, 'la página no tiene enlaces de compartir').toBeGreaterThan(0);
        expect(compartidas.filter((u) => /^https?:\/\/[^/]+\/\//.test(u))).toEqual([]);
      });

      it(`${nombre} comparte la misma URL que su canonical`, (ctx) => {
        if (opcional && !existe(...partes)) return ctx.skip();
        const pagina = html(...partes);
        const canonical = sinBarraFinal(canonicalDe(pagina));
        const compartidas = urlsCompartidas(pagina);
        expect(compartidas.length, 'la página no tiene enlaces de compartir').toBeGreaterThan(0);
        expect(compartidas.map(sinBarraFinal).filter((u) => u !== canonical)).toEqual([]);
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
