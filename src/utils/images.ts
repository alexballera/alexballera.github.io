import type { ImageMetadata } from 'astro';

// Imágenes optimizadas por Astro, indexadas por nombre de archivo (sin carpeta).
const imagenes = import.meta.glob<ImageMetadata>('/src/assets/images/**/*.{webp,png,jpg,jpeg,svg}', {
  eager: true,
  import: 'default',
});

const porNombre = new Map<string, ImageMetadata>();
for (const [ruta, metadatos] of Object.entries(imagenes)) {
  const nombre = ruta.split('/').pop();
  if (nombre && !porNombre.has(nombre)) porNombre.set(nombre, metadatos);
}

const esAbsoluta = (valor: string) => /^(\/|https?:|data:)/i.test(valor);

/**
 * Resuelve el valor de una imagen del front-matter o de los datos estáticos
 * (p. ej. `markdown.webp`) a la URL optimizada del build. Si ya es absoluta o
 * no existe en src/assets/images, devuelve el valor original.
 */
export function resolverImagen(valor: string | undefined | null): string {
  if (!valor) return '';
  if (esAbsoluta(valor)) return valor;
  const nombre = valor.split('/').pop() ?? valor;
  return porNombre.get(nombre)?.src ?? valor;
}
