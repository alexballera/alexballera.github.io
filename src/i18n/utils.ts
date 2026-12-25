import { defaultLang, ui } from './ui';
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
    // Since prefixDefaultLocale is true, all languages need prefix
    return `/${l}${path}`;
  }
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
