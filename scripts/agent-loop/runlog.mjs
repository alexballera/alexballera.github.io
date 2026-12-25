// Saneamiento de lo que el loop persiste en su registro y en la evidencia.
//
// Es código local porque protege los archivos de trabajo del propio loop; no
// contiene lógica de dominio de ningún proyecto.
//
// La redacción por patrones es una defensa, no una garantía: no reconoce todo
// secreto posible. Por eso, además de redactar, se acota el tamaño y se omite el
// extracto completo cuando queda un valor opaco que podría serlo. Quien lee el
// registro recibe el motivo de la omisión y puede reproducir el chequeo a mano.

const REDACTED = '[REDACTADO]';
const MAX_INPUT = 200_000;
// Margen sobre el extracto para detectar un valor opaco cortado en su borde.
const BOUNDARY_WINDOW = 64;

const PATTERNS = [
  [
    /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
    REDACTED,
  ],
  [/\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, REDACTED],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, REDACTED],
  [/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, REDACTED],
  [/\b(?:gh[pousr]|github_pat)_[A-Za-z0-9_]{20,}/g, REDACTED],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/g, REDACTED],
  [/\bsk-[A-Za-z0-9_-]{16,}/g, REDACTED],
  [/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/:@]+:[^\s/@]+@/gi, `$1${REDACTED}@`],
  [
    /(\b\w*(?:password|passwd|secret|token|api[_-]?key|authorization|credential|private[_-]?key)\w*)(["']?\s*[:=]\s*)(["']?)[^\s"',;&]+/gi,
    `$1$2$3${REDACTED}`,
  ],
  // Anonimización: el registro y la evidencia se comparten; no deben identificar a la
  // persona ni su red. El usuario de la ruta, el correo y las IP privadas se reemplazan.
  // Las barras invertidas pueden venir duplicadas cuando la ruta está dentro de JSON.
  [/([A-Za-z]:\\+Users\\+)[^\\/\s"']+/g, '$1<usuario>'],
  // Solo rutas absolutas: al inicio, tras un separador, `file://`, una unidad
  // (`C:`) o la raíz de Git Bash o WSL (`/c`, `/mnt/c`). Un segmento `home` o
  // `Users` dentro de una ruta del repositorio no identifica a nadie.
  [
    /(?:^|(?<=[\s"'(=,[<>|;:])|(?<=(?:^|[\s"'(=,[:])(?:\/mnt)?\/[A-Za-z])|(?<=file:\/\/))(\/(?:home|Users)\/)[^/\s"']+/gm,
    '$1<usuario>',
  ],
  [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '<correo>'],
  [
    /\b(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/g,
    '<ip>',
  ],
];

// Valores opacos de 32 o más caracteres con letras y dígitos. Un identificador de
// commit (40 o 64 hexadecimales) es habitual y no se trata como secreto.
const OPAQUE =
  /(?=[A-Za-z0-9+_=-]*\d)(?=[A-Za-z0-9+_=-]*[A-Za-z])[A-Za-z0-9+_=-]{32,}/g;
const COMMIT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
// Un identificador legible en kebab-case (nombre de un cambio con su clave de Jira):
// cada tramo es una palabra en minúsculas o un número, sin mezclar letras y dígitos.
// Un UUID u otro valor hexadecimal con guiones mezcla ambos y puede ser una clave.
const KEBAB_ID = /^(?:[a-z]{1,16}|\d{1,16})(?:-(?:[a-z]{1,16}|\d{1,16}))+$/;
// Líneas que no aportan al diagnóstico y pueden ocupar todo el extracto: Jest
// resume con la lista completa de archivos relacionados.
const NOISE = /^\s*Ran all test suites\b.*$\n?/gm;

export function redactText(text) {
  return PATTERNS.reduce(
    (current, [pattern, replacement]) => current.replace(pattern, replacement),
    String(text ?? ''),
  );
}

function hasOpaqueValue(text) {
  return [...text.matchAll(OPAQUE)].some(
    ([token]) => !COMMIT_ID.test(token) && !KEBAB_ID.test(token),
  );
}

// Extracto acotado de una salida: se redacta todo el texto antes de recortar para
// no dejar un fragmento de una credencial en el borde.
export function safeDiagnostic(output, { limit = 2000 } = {}) {
  try {
    const redacted = redactText(
      String(output ?? '')
        .slice(-MAX_INPUT)
        .replace(NOISE, ''),
    );
    if (hasOpaqueValue(redacted.slice(-(limit + BOUNDARY_WINDOW)))) {
      return { extracto: null, omitido: 'posible_secreto' };
    }
    return { extracto: redacted.slice(-limit).trim(), omitido: null };
  } catch {
    return { extracto: null, omitido: 'error' };
  }
}

export function failedCheck(output) {
  const matches = [
    ...String(output ?? '').matchAll(/RECHAZADO \(falló: ([^)]+)\)/g),
  ];
  return matches.at(-1)?.[1] ?? null;
}

export function diagnose(output) {
  const check = failedCheck(output);
  return {
    comprobacion: check === null ? null : sanitizeText(check).texto,
    ...safeDiagnostic(output),
  };
}

export function sanitizeText(item, { length = 300 } = {}) {
  const input = String(item ?? '');
  if (input.length > MAX_INPUT) {
    return { texto: '[OMITIDO]', omitido: 'excede_limite' };
  }
  const text = redactText(input);
  if (hasOpaqueValue(text)) {
    return { texto: '[OMITIDO]', omitido: 'posible_secreto' };
  }
  return { texto: text.slice(0, length), omitido: null };
}

export function sanitizeList(
  items,
  { max = 50, length = 300, onOmit = () => {} } = {},
) {
  return (items ?? []).slice(0, max).map(item => {
    const { texto, omitido } = sanitizeText(item, { length });
    if (omitido) onOmit(omitido);
    return texto;
  });
}
