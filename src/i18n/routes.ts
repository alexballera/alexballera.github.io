import { languages } from './ui';
import { getLangFromUrl, normalizarRuta, useTranslatedPath } from './utils';

// Conjunto de pathnames reales del sitio (sin barra final), para que el selector de idioma
// y los hreflang solo apunten a páginas que se generan.

const SITIO = 'https://example.com'; // solo para resolver las URL relativas de los posts

// Páginas estáticas: src/pages/**/*.{md,astro}; las rutas con corchetes son dinámicas y se tratan aparte
const archivos = Object.keys(import.meta.glob('../pages/**/*.{md,astro}'));

// Posts de todos los idiomas: sirven para las rutas dinámicas de etiquetas y tecnologías
type Post = { url?: string; frontmatter?: { tags?: string[]; languages?: string[] } };
const posts = Object.values(import.meta.glob('../pages/**/blog/posts/*.md', { eager: true })) as Post[];

// src/pages/blog/index.astro -> '/blog'; src/pages/en/index.astro -> '/en'; '.../index' se convierte en su carpeta
export function rutaDeArchivo(archivo: string): string | null {
  const relativa = archivo.replace(/^.*\/pages\//, '').replace(/\.(md|astro)$/, '');
  if (relativa.includes('[')) return null;
  return normalizarRuta('/' + relativa.replace(/(^|\/)index$/, ''));
}

// Las páginas [tag] y [category] de cada idioma generan una ruta por etiqueta o tecnología
// de los posts de ese idioma (mismo criterio que sus getStaticPaths).
function rutasDinamicas(): string[] {
  return (Object.keys(languages) as (keyof typeof languages)[]).flatMap((lang) => {
    const propios = posts.filter((post) => post.url && getLangFromUrl(new URL(post.url, SITIO)) === lang);
    const traducir = useTranslatedPath(lang);
    const etiquetas = new Set(propios.flatMap((post) => post.frontmatter?.tags ?? []));
    const tecnologias = new Set(propios.flatMap((post) => post.frontmatter?.languages ?? []));
    return [
      ...[...etiquetas].map((tag) => traducir(`/blog/tags/${tag}`)),
      ...[...tecnologias].map((categoria) => traducir(`/blog/techs/${categoria}`)),
    ];
  });
}

// `pathnameActual`: la página que se renderiza siempre existe, aunque sea dinámica
export function getExistingRoutes(pathnameActual?: string): Set<string> {
  const rutas = [...archivos.map(rutaDeArchivo).filter((ruta): ruta is string => ruta !== null), ...rutasDinamicas()];
  const conjunto = new Set(rutas.map(normalizarRuta));
  if (pathnameActual) conjunto.add(normalizarRuta(pathnameActual));
  return conjunto;
}
