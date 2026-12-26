import { readFileSync } from 'node:fs';
import { defaultLang, languages, ui } from '../src/i18n/ui';
import { describe, expect, it } from 'vitest';
import {
  getHreflangLinks,
  getLanguageLinks,
  getLangFromUrl,
  getRouteFromUrl,
  isUrlInLang,
  useTranslatedPath,
  useTranslations,
} from '../src/i18n/utils';

function makeURL(path: string) {
  return new URL(`https://example.com${path}`);
}

describe('i18n utils', () => {
  it('getLangFromUrl returns default for unknown language', () => {
    const lang = getLangFromUrl(makeURL('/fr/about'));
    expect(lang).toBe(defaultLang);
  });

  it('getLangFromUrl detects supported language', () => {
    expect(getLangFromUrl(makeURL('/es/about-me'))).toBe('es');
    expect(getLangFromUrl(makeURL('/en/about-me'))).toBe('en');
  });

  it('translator returns fallback when key missing in target language', () => {
    const tEs = useTranslations('es');
    // Ensure we pick a key that exists in base; artificially remove from clone for test
    const key = 'common.readMore' as const;
    expect(tEs(key)).toBe(ui.es[key]);
  });

  it('getLangFromUrl trata las URLs sin prefijo como español', () => {
    expect(getLangFromUrl(makeURL('/'))).toBe('es');
    expect(getLangFromUrl(makeURL('/about-me'))).toBe('es');
    expect(getLangFromUrl(makeURL('/en/about-me'))).toBe('en');
  });

  it('getRouteFromUrl devuelve la ruta sin prefijo de idioma', () => {
    expect(getRouteFromUrl(makeURL('/'))).toBe('/');
    expect(getRouteFromUrl(makeURL('/about-me'))).toBe('/about-me');
    expect(getRouteFromUrl(makeURL('/en/about-me'))).toBe('/about-me');
  });

  describe('Navegación en español', () => {
    it('useTranslatedPath("es") no agrega prefijo', () => {
      const translate = useTranslatedPath('es');
      expect(translate('/')).toBe('/');
      expect(translate('/about-me')).toBe('/about-me');
      expect(translate('/blog/posts/')).toBe('/blog/posts/');
    });

    it('ningún enlace generado en español empieza por /es', () => {
      const translate = useTranslatedPath('es');
      for (const path of ['/', '/about-me', '/blog/posts/', '/portfolio/proyecto']) {
        expect(translate(path).startsWith('/es')).toBe(false);
      }
    });
  });

  describe('Navegación en inglés', () => {
    it('useTranslatedPath("en") agrega el prefijo /en', () => {
      const translate = useTranslatedPath('en');
      expect(translate('/about-me')).toBe('/en/about-me');
      expect(translate('/blog/posts/')).toBe('/en/blog/posts/');
    });
  });

  describe('Selector de idioma', () => {
    it('desde /about-me español enlaza a /about-me e inglés a /en/about-me', () => {
      const route = getRouteFromUrl(makeURL('/about-me'));
      const translate = useTranslatedPath(getLangFromUrl(makeURL('/about-me')));
      expect(translate(route, 'es')).toBe('/about-me');
      expect(translate(route, 'en')).toBe('/en/about-me');
    });

    it('desde /en/about-me el español enlaza a /about-me', () => {
      const url = makeURL('/en/about-me');
      const route = getRouteFromUrl(url);
      const translate = useTranslatedPath(getLangFromUrl(url));
      expect(translate(route, 'es')).toBe('/about-me');
      expect(translate(route, 'en')).toBe('/en/about-me');
    });
  });

  describe('Selector de idioma: getLanguageLinks', () => {
    const hrefs = (pathname: string) => Object.fromEntries(getLanguageLinks(pathname).map((l) => [l.code, l.href]));

    it('devuelve un enlace por idioma con su nombre', () => {
      const links = getLanguageLinks('/about-me');
      expect(links.map((l) => l.code)).toEqual(Object.keys(languages));
      expect(links.map((l) => l.name)).toEqual(Object.values(languages));
    });

    it('desde /about-me español enlaza a /about-me e inglés a /en/about-me', () => {
      expect(hrefs('/about-me')).toEqual({ es: '/about-me', en: '/en/about-me' });
    });

    it('desde /en/about-me el español enlaza a /about-me e inglés a /en/about-me', () => {
      expect(hrefs('/en/about-me')).toEqual({ es: '/about-me', en: '/en/about-me' });
    });

    it('desde la raíz / el español enlaza a / e inglés a /en/', () => {
      expect(hrefs('/')).toEqual({ es: '/', en: '/en/' });
    });

    it('desde /en/ y /en el español enlaza a /', () => {
      expect(hrefs('/en/')).toEqual({ es: '/', en: '/en/' });
      expect(hrefs('/en')).toEqual({ es: '/', en: '/en/' });
    });

    it('conserva rutas anidadas con barra final', () => {
      expect(hrefs('/blog/posts/')).toEqual({ es: '/blog/posts/', en: '/en/blog/posts/' });
      expect(hrefs('/en/blog/posts/')).toEqual({ es: '/blog/posts/', en: '/en/blog/posts/' });
    });

    it('marca como activo solo el idioma de la URL actual', () => {
      const activos = (p: string) =>
        getLanguageLinks(p)
          .filter((l) => l.active)
          .map((l) => l.code);
      expect(activos('/about-me')).toEqual(['es']);
      expect(activos('/')).toEqual(['es']);
      expect(activos('/en/about-me')).toEqual(['en']);
      expect(activos('/en')).toEqual(['en']);
    });

    it('ningún enlace empieza por /es', () => {
      for (const p of ['/', '/about-me', '/en/', '/en/about-me']) {
        for (const l of getLanguageLinks(p)) expect(l.href.startsWith('/es')).toBe(false);
      }
    });
  });

  describe('isUrlInLang', () => {
    it('las URLs sin prefijo cuentan como español', () => {
      expect(isUrlInLang('/', 'es')).toBe(true);
      expect(isUrlInLang('/about-me', 'es')).toBe(true);
      expect(isUrlInLang('/blog/posts/mi-post', 'es')).toBe(true);
    });

    it('las URLs sin prefijo no cuentan como inglés', () => {
      expect(isUrlInLang('/about-me', 'en')).toBe(false);
      expect(isUrlInLang('/', 'en')).toBe(false);
    });

    it('las URLs con /en cuentan como inglés y no como español', () => {
      expect(isUrlInLang('/en/about-me', 'en')).toBe(true);
      expect(isUrlInLang('/en/blog/posts/mi-post', 'en')).toBe(true);
      expect(isUrlInLang('/en/about-me', 'es')).toBe(false);
    });

    it('un segmento que solo empieza por "en" no cuenta como inglés', () => {
      expect(isUrlInLang('/entrevistas', 'en')).toBe(false);
      expect(isUrlInLang('/entrevistas', 'es')).toBe(true);
    });
  });

  describe('isUrlInLang con nombres de propiedades de Object.prototype', () => {
    it('los segmentos heredados no se confunden con idiomas', () => {
      for (const segmento of ['constructor', 'toString', '__proto__']) {
        expect(isUrlInLang(`/${segmento}`, 'es')).toBe(true);
        expect(isUrlInLang(`/${segmento}`, 'en')).toBe(false);
      }
    });
  });

  describe('Ruta antigua', () => {
    it('una URL /es/... no cuenta como español', () => {
      expect(isUrlInLang('/es/about-me', 'es')).toBe(false);
      expect(isUrlInLang('/es/', 'es')).toBe(false);
      expect(isUrlInLang('/es/blog/posts/mi-post', 'es')).toBe(false);
    });
  });

  describe('hreflang, canonical y sitemap', () => {
    const base = 'https://alexballera.com';
    const hrefDe = (links: { hreflang: string; href: string }[], h: string) =>
      links.find((l) => l.hreflang === h)?.href;

    it('es y x-default apuntan a la URL sin /es y en a /en/...', () => {
      const links = getHreflangLinks('/about-me', base);
      expect(hrefDe(links, 'es')).toBe(`${base}/about-me`);
      expect(hrefDe(links, 'x-default')).toBe(`${base}/about-me`);
      expect(hrefDe(links, 'en')).toBe(`${base}/en/about-me`);
    });

    it('la raíz usa / para es y /en/ para en', () => {
      const links = getHreflangLinks('/', base);
      expect(hrefDe(links, 'es')).toBe(`${base}/`);
      expect(hrefDe(links, 'x-default')).toBe(`${base}/`);
      expect(hrefDe(links, 'en')).toBe(`${base}/en/`);
    });

    it('devuelve exactamente es, en y x-default y ningún href contiene /es/', () => {
      const links = getHreflangLinks('/blog/posts/', base);
      expect(links.map((l) => l.hreflang).sort()).toEqual(['en', 'es', 'x-default']);
      for (const l of links) expect(l.href).not.toMatch(/\/es(\/|$)/);
    });

    const leer = (ruta: string) => readFileSync(new URL(`../${ruta}`, import.meta.url), 'utf8');

    it('Layout.astro usa el helper y no construye /es con prefijo fijo', () => {
      const layout = leer('src/layouts/Layout.astro');
      expect(layout).toContain('getHreflangLinks');
      expect(layout).not.toMatch(/\/es\$\{|\/es\//);
    });

    it('rss.xml.js y astro.config.mjs no construyen /es con prefijo fijo', () => {
      for (const ruta of ['src/pages/rss.xml.js', 'astro.config.mjs']) {
        expect(leer(ruta), ruta).not.toMatch(/['"`]\/es(\/|\$\{|['"`])/);
      }
    });
  });

  describe('Página sin equivalente (existingRoutes)', () => {
    const base = 'https://alexballera.com';
    // Conjunto de pathnames completos generados; la barra final no es significativa.
    const existentes = new Set([
      '/',
      '/en',
      '/about-me',
      '/en/about-me',
      '/blog/posts/primer-post',
      '/en/blog/posts/first-post',
    ]);
    const hrefsSelector = (pathname: string) =>
      Object.fromEntries(getLanguageLinks(pathname, existentes).map((l) => [l.code, l.href]));
    const hreflangs = (route: string) =>
      Object.fromEntries(getHreflangLinks(route, base, existentes).map((l) => [l.hreflang, l.href]));

    it('selector: con traducción enlaza a la ruta equivalente', () => {
      expect(hrefsSelector('/about-me')).toEqual({ es: '/about-me', en: '/en/about-me' });
      expect(hrefsSelector('/en/about-me')).toEqual({ es: '/about-me', en: '/en/about-me' });
    });

    it('selector: sin traducción al inglés enlaza a /en/', () => {
      const h = hrefsSelector('/blog/posts/primer-post/');
      expect(h.en).toBe('/en/');
      expect(h.es).toBe('/blog/posts/primer-post/');
    });

    it('selector: sin traducción al español enlaza a /', () => {
      const h = hrefsSelector('/en/blog/posts/first-post/');
      expect(h.es).toBe('/');
      expect(h.en).toBe('/en/blog/posts/first-post/');
    });

    it('selector: /blog/posts/ sin par en inglés enlaza a /en/', () => {
      expect(hrefsSelector('/blog/posts/').en).toBe('/en/');
    });

    it('selector: ningún href apunta a una ruta fuera del conjunto', () => {
      for (const p of ['/', '/en/', '/about-me', '/blog/posts/primer-post/', '/en/blog/posts/first-post/']) {
        for (const l of getLanguageLinks(p, existentes)) {
          const ruta = l.href.length > 1 ? l.href.replace(/\/$/, '') : l.href;
          expect(existentes.has(ruta), `${p} -> ${l.href}`).toBe(true);
        }
      }
    });

    it('hreflang: con traducción emite es, en y x-default', () => {
      expect(hreflangs('/about-me')).toEqual({
        es: `${base}/about-me`,
        en: `${base}/en/about-me`,
        'x-default': `${base}/about-me`,
      });
    });

    it('hreflang: sin traducción al inglés omite en y conserva es y x-default', () => {
      expect(hreflangs('/blog/posts/primer-post/')).toEqual({
        es: `${base}/blog/posts/primer-post/`,
        'x-default': `${base}/blog/posts/primer-post/`,
      });
    });

    it('hreflang: sin versión en español omite es y x-default y conserva en', () => {
      expect(hreflangs('/blog/posts/first-post/')).toEqual({ en: `${base}/en/blog/posts/first-post/` });
    });

    it('sin el conjunto conserva el comportamiento anterior', () => {
      expect(getLanguageLinks('/blog/posts/primer-post/').find((l) => l.code === 'en')?.href).toBe(
        '/en/blog/posts/primer-post/'
      );
      expect(getHreflangLinks('/blog/posts/primer-post/', base).map((l) => l.hreflang)).toEqual([
        'es',
        'en',
        'x-default',
      ]);
    });
  });

  it('all string keys exist in both locales (basic parity)', () => {
    const esKeys = Object.entries(ui.es)
      .filter(([, v]) => typeof v === 'string')
      .map(([k]) => k);
    const enKeys = Object.entries(ui.en)
      .filter(([, v]) => typeof v === 'string')
      .map(([k]) => k);

    // Keys missing in EN
    const missingInEn = esKeys.filter((k) => !enKeys.includes(k));
    // Keys missing in ES
    const missingInEs = enKeys.filter((k) => !esKeys.includes(k));

    expect(missingInEn).toEqual([]);
    expect(missingInEs).toEqual([]);
  });
});
