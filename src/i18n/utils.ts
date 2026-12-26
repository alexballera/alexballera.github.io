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

export type LanguageLink = {
  code: keyof typeof languages;
  name: string;
  href: string;
  active: boolean;
};

// Un enlace por idioma para la ruta actual, en el orden de `languages`
export function getLanguageLinks(pathname: string): LanguageLink[] {
  const url = new URL(pathname, 'https://example.com');
  const route = getRouteFromUrl(url);
  const current = getLangFromUrl(url);
  return (Object.keys(languages) as (keyof typeof languages)[]).map((code) => ({
    code,
    name: languages[code],
    href: useTranslatedPath(code)(route),
    active: code === current,
  }));
}

export type HreflangLink = { hreflang: string; href: string };

// es y x-default apuntan a la ruta sin prefijo; en, a la misma ruta con /en
export function getHreflangLinks(route: string, siteBase: string): HreflangLink[] {
  const esHref = `${siteBase}${useTranslatedPath(defaultLang)(route)}`;
  const enHref = `${siteBase}${useTranslatedPath('en')(route)}`;
  return [
    { hreflang: 'es', href: esHref },
    { hreflang: 'en', href: enHref },
    { hreflang: 'x-default', href: esHref },
  ];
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
