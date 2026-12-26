import { defaultLang, languages, ui } from './ui';
import type { TranslationKey } from './ui';
// Flag de desarrollo sin depender de tipos de import.meta; `process` no existe en el navegador
const nodeEnv = globalThis.process?.env;
const IS_DEV = !!nodeEnv && nodeEnv.NODE_ENV !== 'production';

export function getLangFromUrl(url: URL) {
  const [, lang] = url.pathname.split('/');
  if (lang in ui) return lang as keyof typeof ui;
  return defaultLang;
}

export function useTranslations(lang: keyof typeof ui) {
  return function t(key: TranslationKey): string {
    // En runtime solo se aceptan valores string; el resto cae al idioma por defecto
    const anyLang = ui as Record<string, Record<string, unknown>>;
    const val = anyLang[lang][key];
    if (typeof val === 'string') return val;
    const fb = anyLang[defaultLang][key];
    if (typeof fb === 'string') {
      if (IS_DEV) console.warn(`[i18n] Falta clave "${key}" para lang "${lang}". Usando fallback ${defaultLang}.`);
      return fb;
    }
    if (IS_DEV) console.warn(`[i18n] Clave "${key}" no encontrada en ningún idioma.`);
    return '';
  };
}

export function useTranslatedPath(lang: keyof typeof ui) {
  return function translatePath(path: string, l: string = lang) {
    // El idioma por defecto vive en la raíz (prefixDefaultLocale: false); los demás llevan prefijo
    if (l === defaultLang) return path;
    return `/${l}${path}`;
  };
}

// Coincidencia por segmento completo: las URLs sin prefijo son del idioma por defecto
// y un prefijo del idioma por defecto (/es/...) ya no es válido
export function isUrlInLang(url: string, lang: keyof typeof ui): boolean {
  const [, first] = url.split('/');
  if (first === defaultLang) return false;
  if (Object.prototype.hasOwnProperty.call(ui, first)) return first === lang;
  return lang === defaultLang;
}

// Pathname sin barra final para comparar con `existingRoutes` ('/' se conserva)
export function normalizarRuta(ruta: string): string {
  return ruta.length > 1 ? ruta.replace(/\/$/, '') : ruta;
}

export type LanguageLink = {
  code: keyof typeof languages;
  name: string;
  href: string;
  active: boolean;
};

// Un enlace por idioma para la ruta actual, en el orden de `languages`
// `existingRoutes`: pathnames completos que se generan (p. ej. '/about-me', '/en/about-me'); sin él no se filtra.
// Si la traducción no existe, el enlace va a la portada de ese idioma ('/' o '/en/').
export function getLanguageLinks(pathname: string, existingRoutes?: Set<string>): LanguageLink[] {
  const url = new URL(pathname, 'https://example.com');
  const route = getRouteFromUrl(url);
  const current = getLangFromUrl(url);
  return (Object.keys(languages) as (keyof typeof languages)[]).map((code) => {
    const candidata = useTranslatedPath(code)(route);
    const existe = !existingRoutes || existingRoutes.has(normalizarRuta(candidata));
    return {
      code,
      name: languages[code],
      href: existe ? candidata : useTranslatedPath(code)('/'),
      active: code === current,
    };
  });
}

export type HreflangLink = { hreflang: string; href: string };

// es y x-default apuntan a la ruta sin prefijo; en, a la misma ruta con /en.
// Con `existingRoutes`, se omite cada hreflang cuya página no existe; x-default sigue al español,
// así que también se omite si no existe la versión en español.
export function getHreflangLinks(route: string, siteBase: string, existingRoutes?: Set<string>): HreflangLink[] {
  const esPath = useTranslatedPath(defaultLang)(route);
  const enPath = useTranslatedPath('en')(route);
  const existe = (ruta: string) => !existingRoutes || existingRoutes.has(normalizarRuta(ruta));
  const esHref = `${siteBase}${esPath}`;
  const enHref = `${siteBase}${enPath}`;
  const links: HreflangLink[] = [];
  if (existe(esPath)) links.push({ hreflang: 'es', href: esHref });
  if (existe(enPath)) links.push({ hreflang: 'en', href: enHref });
  if (existe(esPath)) links.push({ hreflang: 'x-default', href: esHref });
  return links;
}

export function getRouteFromUrl(url: URL): string {
  const pathname = url.pathname;
  const parts = pathname.split('/');
  const lang = parts[1];

  if (lang in ui) {
    return '/' + parts.slice(2).join('/');
  }
  return pathname;
}
