# Loop SDD + TDD

Automatiza la **fase de implementación** de un cambio OpenSpec ya aprobado del carril
documentado: una tarea por vuelta, con prueba primero, verificación por programa,
revisión independiente según la tarea y una confirmación por tarea. El carril directo
no entra al loop. Los carriles y sus escaladores los definen las instrucciones del
proyecto, no este arnés. La propuesta, los requisitos y su aprobación siguen siendo
interactivos: se resuelven antes en un ciclo entre la persona y el orquestador,
descrito en la [planificación previa al loop](./arnes-y-loop.md#planificación-previa-al-loop).

El arnés no pertenece a ningún proyecto: lo que cambia de uno a otro vive en
`.sdd/config.json` y en las instrucciones del proyecto. La sección
[Qué necesita un proyecto](#qué-necesita-un-proyecto) lista todo lo que hay que
aportar para usarlo.

Para una visión conceptual con esquema del flujo, ver
[Arnés y loop engineering](./arnes-y-loop.md).

## Cuándo usarlo

Úsalo cuando el cambio tiene tareas pequeñas, repetitivas y verificables por pruebas,
cuando el resultado es fácil de revisar y cuando vale el costo: cada vuelta consume
varias solicitudes de Copilot.

No lo uses para explorar un problema, para tareas ambiguas o que dependen de
decisiones de diseño, para cambios en dependencias, configuración de entornos o
metodología, ni para una sola tarea trivial: una vuelta manual o el trabajo directo
cuestan menos.

## Requisitos

- Copilot CLI (las vueltas lanzan `copilot`), OpenSpec (`openspec` en `PATH`), git y
  Node. El loop no instala nada.
- Las dependencias del proyecto instaladas en la carpeta de trabajo. Si el proyecto
  declara `environment.check`, el loop las comprueba antes de cada corrida; si no lo
  declara, no comprueba el entorno.
- Una rama de trabajo que no sea ninguna de `environmentBranches`, con el árbol limpio.
- El cambio OpenSpec aprobado y sin artefactos faltantes. Con el esquema reducido
  `sdd-lite` son `proposal.md` y `tasks.md`; la última tarea debe llevar la marca
  `(revisión independiente: cierre)` o el loop no arranca.

## Qué necesita un proyecto

El arnés se instala **en el proyecto**: un solo paso copia el motor, el esquema, la
configuración, la guía, los agentes del IDE que uses y el hook, y todo se versiona con
el repositorio. Quien lo clone ya lo tiene, sin instalar nada por persona y con los
mismos nombres de agente en cualquier IDE. El motor no lee ningún otro archivo del
proyecto.

### Instalar en un proyecto (un paso)

Tienes dos formas equivalentes; ambas ejecutan el mismo `setup.mjs`.

**Sin instalar nada (cualquier IDE o terminal).** Desde la raíz del proyecto, con la
versión elegida en el tag:

```
npx -y "git+ssh://git@gitlab.com/Naranja-Digital/khatu/idp/sdd-tdd-loop.git#v0.5.0"           # simula
npx -y "git+ssh://git@gitlab.com/Naranja-Digital/khatu/idp/sdd-tdd-loop.git#v0.5.0" --apply   # copia
```

Las variantes para Yarn y pnpm, o clonando el repositorio, están en el
[README del plugin](https://gitlab.com/Naranja-Digital/khatu/idp/sdd-tdd-loop#instalar-en-un-proyecto).
Ningún comando modifica el lockfile del proyecto. `package.json` solo cambia con Vitest,
para agregar el script `test:related` si falta.

El setup detecta el proyecto al crear `.sdd/config.json` (ver
[Compatibilidad](#compatibilidad)): la rama por defecto (si no la detecta se detiene y
pide `--base-branch <rama>`), el runner de pruebas, si es monorepo o paquete único y si
hay Prettier y TypeScript. Sin Prettier o TypeScript omite esos chequeos y avisa; la
skill pregunta a la persona si quiere instalarlos. También agrega `.cache/agent-loop/`
(archivos temporales de `check.mjs`) a `.gitignore` si git no lo ignora.

El repositorio es privado: hace falta acceso con tu clave SSH. Para Cursor o Claude Code
añade `--clients cursor,claude` (ver [Clientes](#clientes)).

**Con el plugin** (la skill `sdd-loop-setup`, ver [Instalar el plugin](#instalar-el-plugin)):
pide al agente «configura el loop en este proyecto» y elige tus IDE.

Después, ajusta `.sdd/config.json` a tu proyecto (ver [más abajo](#configuración-sddconfigjson))
y haz commit. El mismo paso ejecuta `openspec init` con el equivalente de cada cliente y fija
`schema: sdd-lite` en `openspec/config.yaml` (ver [OpenSpec](#openspec)); `--no-openspec` lo
omite. Para actualizar tras una versión nueva, repite el mismo comando con el tag nuevo
(los cambios de cada versión están en el `CHANGELOG.md` del plugin): se
reemplaza lo que no modificaste, se omite lo que sí (salvo `--force`) y se informa lo
que ya no corresponde, sin borrarlo. `setup.mjs` registra los hashes de lo copiado en
`.sdd/setup-manifest.json`, no sobrescribe nunca `.sdd/config.json` (si su rama base ya
no existe en `origin`, avisa con el valor sugerido) y no copia las pruebas
del motor.

### OpenSpec

Las skills `openspec-*` y los comandos `opsx` los genera OpenSpec, no este arnés: dependen
de su versión y cada IDE los lee de su carpeta (`.github/`, `.cursor/`, `.claude/`,
`.agents/`). Copiarlos aquí los dejaría desfasados y chocaría con `openspec update`. Por eso
`setup.mjs` ejecuta `openspec init --tools …` solo cuando falta algo de los clientes
elegidos, no vuelve a hacerlo si ya está todo y conserva `openspec/config.yaml`: solo cambia
el esquema `spec-driven` que deja `init` por `sdd-lite`, y no toca un esquema que el
proyecto haya elegido (avisa). Necesita el CLI `openspec`; si falta, avisa con el comando
exacto. `init` corre con una configuración global **temporal y propia**, que activa los
siete flujos que usa el arnés (`propose`, `explore`, `apply`, `update`, `sync`, `archive` y
`verify`, solo skills): así el orquestador tiene `openspec-verify-change`, que el perfil
`core` de OpenSpec no incluye, y la configuración global de cada persona no se toca (se
redirige con `APPDATA` o `XDG_CONFIG_HOME` solo para ese comando y se borra al terminar).
Si aun así falta esa skill, la versión de OpenSpec instalada no conoce ese flujo: el setup
avisa de que hay que actualizarla.

### Clientes

`copilot` (VS Code con GitHub Copilot y Copilot CLI) siempre se instala: el loop lo
ejecuta Copilot CLI con el orquestador como agente principal. Con `--clients` se
añaden los subagentes de otros IDE, convertidos a su formato (mismo cuerpo, otro
encabezado):

| Cliente                   | Qué escribe                                                                 | Estado                                                                                           |
| ------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `copilot` (VS Code y CLI) | `.github/agents/sdd-*.agent.md` (5), `.github/hooks/agent-loop.json`        | Verificado en Copilot CLI 1.0.128 (agente por nombre y hook `agentStop`); VS Code, sin verificar |
| `cursor`                  | `.cursor/agents/sdd-*.md` (4 subagentes: tester, programador, revisor y QA) | Según la documentación de Cursor; sin verificar                                                  |
| `claude` (Claude Code)    | `.claude/agents/sdd-*.md` (4 subagentes)                                    | Según la documentación de Claude Code; sin verificar                                             |
| `agents` (Codex, Kiro…)   | Ningún agente: pide a OpenSpec sus skills en `.agents/skills/`              | Según el estándar Agent Skills; sin verificar                                                    |

Cursor y Claude Code solo cargan subagentes, así que el orquestador (agente principal)
queda en Copilot: la planificación con él y el loop se hacen con Copilot. En Cursor o
Claude Code puedes delegar en los cuatro subagentes y usar las skills. Si el proyecto
tiene también `.github/agents/` y `.claude/agents/`, Copilot CLI usa el de `.github`.

### Instalar el plugin

El plugin solo trae la skill `sdd-loop-setup`, que es la parte portable del estándar
Agent Plugins 1.0 (los agentes y los hooks son de cada cliente, por eso los copia el
setup al proyecto y el plugin no los carga: así no aparecen duplicados).

| IDE         | Cómo                                                                                                                                                 | Estado                 |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| Copilot CLI | `copilot plugin marketplace add git@gitlab.com:Naranja-Digital/khatu/idp/sdd-tdd-loop.git` y `copilot plugin install sdd-tdd-loop@naranja-x-plugins` | Verificado (1.0.128)   |
| VS Code     | `Chat: Install Plugin from Source` con la URL del repositorio; requiere `chat.plugins.enabled`. VS Code también ve los plugins instalados con el CLI | Según la documentación |
| Cursor      | Importar el repositorio como marketplace de equipo (acepta GitLab) o instalar desde el marketplace de Cursor                                         | Según la documentación |
| Otros       | Copiar `skills/sdd-loop-setup/` a `.agents/skills/` del proyecto o usar la forma sin plugin                                                          | Sin verificar          |

El CLI declara obsoletas las instalaciones directas (`owner/repo`, URL o ruta) y solo
mantendrá `plugin@marketplace`. Una ruta local como origen del marketplace carga el
plugin en vivo, sin copiar, y sirve para desarrollarlo.

### Qué pone cada parte

| Ruta                                 | Origen           | Contenido                                                                                                                                               |
| ------------------------------------ | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.github/agents/sdd-*.agent.md`      | `sdd-loop-setup` | Seis perfiles: `sdd-orquestador`, `sdd-loop` (el de cada vuelta: encabezado más `PROMPT.md`), `sdd-tester`, `sdd-programador`, `sdd-revisor` y `sdd-qa` |
| `.github/hooks/agent-loop.json`      | `sdd-loop-setup` | Hook de cierre de sesión (ver [Hook](#hook-de-cierre))                                                                                                  |
| `.agents/skills/audit-agent-loop/`   | `sdd-loop-setup` | Skill de auditoría de una corrida                                                                                                                       |
| `.cursor/agents/`, `.claude/agents/` | `sdd-loop-setup` | Subagentes para Cursor y Claude Code, solo con `--clients`                                                                                              |
| `scripts/agent-loop/`                | `sdd-loop-setup` | Motor: `loop.mjs`, `tdd.mjs`, `check.mjs`, `audit.mjs`, `stop-gate.mjs`, `planning.mjs`, `config.mjs` y sus módulos auxiliares, `PROMPT.md`             |
| `scripts/commit-guard/`              | `sdd-loop-setup` | Escáner de secretos de los hooks (`commit-scan.mjs`) y la búsqueda de `gitleaks` (`find-gitleaks.mjs`)                                                  |
| `.githooks/pre-commit`, `pre-push`   | `sdd-loop-setup` | Solo si el proyecto no tiene otro sistema de hooks; se activan con `--enable-hooks` (ver [secretos](#política-de-secretos-en-los-agentes))              |
| `scripts/list-workspaces.mjs`        | `sdd-loop-setup` | Lista los paquetes de un monorepo npm para `checks.workspaces`; opcional si el proyecto usa otro comando                                                |
| `openspec/schemas/sdd-lite/`         | `sdd-loop-setup` | Esquema reducido `proposal` → `tasks`                                                                                                                   |
| `docs/sdd-loop/`                     | `sdd-loop-setup` | Esta guía, con `arnes-y-loop.md` y la infografía; los agentes la consultan                                                                              |
| `.sdd/config.json`                   | `sdd-loop-setup` | Configuración del proyecto (ver abajo); se crea una vez, se versiona y nunca se sobrescribe                                                             |
| `.sdd/setup-manifest.json`           | `sdd-loop-setup` | Hashes de lo copiado; se versiona                                                                                                                       |
| `openspec/config.yaml`               | `sdd-loop-setup` | La crea `openspec init` (que ejecuta el setup) y el setup fija `schema: sdd-lite`; admite las reglas del proyecto para las tareas                       |
| Skills `openspec-*`                  | `openspec init`  | Las genera OpenSpec para cada IDE (ver [OpenSpec](#openspec)); las usan los perfiles y este arnés no las copia                                          |

Los nombres de los perfiles son fijos: el orquestador delega por nombre y la
auditoría clasifica las sesiones por ellos. El perfil que lanza el loop es el de la
clave `agent`, y como los agentes viven en el proyecto se llaman igual en todos los IDE
(sin prefijo). Desde esta versión es `sdd-loop`: un perfil liviano que el setup arma
con el encabezado de `templates/loop/` más `PROMPT.md`, para que cada vuelta cargue
solo sus instrucciones y no los 21 KB de planificación de `sdd-orquestador` (el
orquestador es más de la mitad del gasto del loop). Un proyecto con `agent:
"sdd-orquestador"` sigue funcionando: cámbialo a `sdd-loop` para ahorrar.

### Configuración: `.sdd/config.json`

JSON cerrado: una clave desconocida, un campo faltante o un valor con formato inválido
detienen el loop y el mensaje nombra el campo. Los comandos son código que el loop
ejecuta en un shell: la configuración se versiona y se confía como un `package.json`;
no la leas de un checkout no confiable.

| Clave                 | Obligatoria | Formato                                                           | Para qué sirve                                                                                                                       |
| --------------------- | ----------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `version`             | Sí          | El número `1`                                                     | Versión del formato                                                                                                                  |
| `agent`               | Sí          | `agente` o `plugin:agente`, sin espacios                          | Perfil que ejecuta cada vuelta (`copilot --agent`); `sdd-loop` cuando los agentes viven en el proyecto                               |
| `schema`              | Sí          | Nombre de esquema sin espacios (`sdd-lite`)                       | Esquema OpenSpec reducido: con él la revisión independiente se exige solo donde hay marca                                            |
| `loopEnvVar`          | Sí          | Mayúsculas, termina en `_LOOP` (`SDD_AGENT_LOOP`)                 | El loop la fija en `1` en sus sesiones; el hook y las órdenes de vuelta manual la leen                                               |
| `environmentBranches` | Sí          | Lista no vacía de ramas, sin repetidos ni `HEAD`                  | Ramas donde el loop no trabaja ni confirma                                                                                           |
| `baseRef`             | Sí          | Referencia git válida (`origin/main`)                             | Base contra la que `check.mjs full` compara lo cambiado                                                                              |
| `checks`              | Sí          | Objeto con los comandos de abajo                                  | Comandos de verificación del proyecto                                                                                                |
| `allowedShell`        | No          | Lista no vacía de prefijos de comando, sin comillas ni paréntesis | Comandos de terminal que la sesión puede ejecutar además de `node`, `git`, `openspec` y los de lectura                               |
| `restrictedPaths`     | No          | Lista no vacía de prefijos de ruta relativos, sin `.` ni `..`     | Rutas propias del proyecto que el loop no confirma, además de las genéricas                                                          |
| `deltaReviewModel`    | No          | Identificador de modelo sin espacios (`claude-sonnet-5.5`)        | Modelo del revisor desde la segunda pasada, que solo revisa el delta (ver [revisión](#una-vuelta))                                   |
| `sessionEnv`          | No          | Lista no vacía de nombres de variables de entorno                 | Variables con forma de secreto que la sesión del modelo sí recibe (ver [entorno de la sesión](#política-de-secretos-en-los-agentes)) |
| `checks.audit`        | No          | Comando de una línea                                              | Auditoría de dependencias que `check.mjs full` ejecuta al cierre (por ejemplo `npm audit --audit-level high`)                        |
| `environment.check`   | No          | Objeto `{ "check": "<comando>" }`                                 | Comprueba que el entorno esté listo (ver [contrato](#contrato-de-environmentcheck))                                                  |
| `qa.instanceCommand`  | No          | Objeto `{ "instanceCommand": "<comando>" }`                       | Gestiona la instancia que usa QA (ver [contrato](#qa-de-interfaz-qainstancecommand))                                                 |

Los comandos de `checks`, de una sola línea. `format`/`formatFix` y `types`/`typesFull`
son opcionales y van en pares: si falta uno del par, la configuración es inválida; si
faltan los dos, el chequeo informa el paso como omitido.

| Comando       | Obligatorio | Marcadores                                    | Qué ejecuta                                                                             |
| ------------- | ----------- | --------------------------------------------- | --------------------------------------------------------------------------------------- |
| `test`        | Sí          | —                                             | Pruebas por ruta: el loop le añade las rutas (`<test> <rutas>`) en el rojo y el verde   |
| `testRelated` | Sí          | `{files}` opcional                            | Pruebas relacionadas con los archivos cambiados; sin `{files}`, la suite del paquete    |
| `types`       | No          | —                                             | Comprobación de tipos incremental, en cada vuelta con cambios                           |
| `typesFull`   | No          | —                                             | Comprobación de tipos completa, al cierre                                               |
| `build`       | Sí          | —                                             | Compilación completa, al cierre                                                         |
| `workspaces`  | Sí          | —                                             | Lista los paquetes: una línea JSON por paquete con `name` y `location` (la raíz es `.`) |
| `lint`        | Sí          | `{files}` obligatorio; `{workspace}` opcional | Lint de un paquete con `{workspace}`, o de la raíz una sola vez sin él                  |
| `format`      | No          | `{files}`                                     | Lista los archivos que incumplen el formato                                             |
| `formatFix`   | No          | `{files}`                                     | Corrige el formato de los archivos                                                      |

Reglas de los comandos:

- Sin opciones con la forma `--opcion=valor` en `test` ni en `testRelated`: la sesión
  del loop las deniega (Copilot CLI 1.0.118) y los agentes copian esos comandos desde
  la evidencia. Usa `--opcion valor`.
- Cada comando que los agentes deban ejecutar tiene que estar permitido por
  `allowedShell` (por prefijo) o ser de `node`, `git` u `openspec`. Un gestor de
  paquetes necesita su subcomando: `npm test` es válido; `npm` solo, no.
- `allowedShell` y `environment.check` no son una barrera de seguridad: `node` puede
  ejecutar cualquier cosa. Evitan acciones por descuido; la garantía es la auditoría.
- `{files}` se reemplaza por rutas relativas separadas por espacios. Solo se admiten
  rutas con letras, dígitos, `_`, `@`, `.`, `/`, `-`, `[` y `]`; cualquier otro carácter
  (espacios, `;`, `&`, `|`, `$`, comillas, acento grave, `*`, `?`, `%`, `!`, `^`, `\`)
  rechaza la vuelta con «Rutas no admitidas». Las rutas con corchetes (rutas dinámicas
  como `src/pages/blog/[slug].astro`) se pasan entre comillas dobles para que `sh` no
  las expanda como comodín; el resto se pasa sin comillas, como antes.

Ejemplo para un monorepo con npm y Jest: es lo que genera `sdd-loop-setup` para ese
caso (la plantilla). `npm` no
imprime los paquetes en el formato que pide `workspaces`; el script
`scripts/list-workspaces.mjs`, que copia la misma skill, lo resuelve (admite rutas
literales y patrones `dir/*`; con patrones más complejos, declara tu propio comando).
`--passWithNoTests` evita que Jest falle cuando ningún archivo cambiado tiene pruebas
relacionadas.

```json
{
  "version": 1,
  "agent": "sdd-orquestador",
  "schema": "sdd-lite",
  "loopEnvVar": "SDD_AGENT_LOOP",
  "environmentBranches": ["main"],
  "baseRef": "origin/main",
  "checks": {
    "test": "npm test --",
    "testRelated": "npm test -- --findRelatedTests --passWithNoTests {files}",
    "types": "npx tsc --noEmit",
    "typesFull": "npx tsc --noEmit --incremental false",
    "build": "npm run build",
    "workspaces": "node scripts/list-workspaces.mjs",
    "lint": "npm run lint --workspace {workspace} -- {files}",
    "format": "npx prettier --list-different {files}",
    "formatFix": "npx prettier --write {files}"
  },
  "allowedShell": ["npm test", "npm run lint", "npx tsc", "npx prettier"]
}
```

Para un paquete único con Vitest, ESLint y sin Prettier ni TypeScript, el setup genera:

```json
"checks": {
  "test": "npx vitest run",
  "testRelated": "npm run test:related -- {files}",
  "build": "npm run build",
  "workspaces": "node scripts/list-workspaces.mjs",
  "lint": "npm run lint -- {files}"
},
"allowedShell": ["npx vitest", "npm run test:related", "npm run lint"]
```

y agrega a `package.json` el script `"test:related": "vitest related --run"` si falta
(Vitest no admite `--findRelatedTests`).

Para comprobar una configuración sin lanzar nada:

```
node -e "import('./scripts/agent-loop/config.mjs').then(m => m.loadConfig())"
```

No imprime nada si es válida; si no, nombra cada campo inválido.

### Rutas restringidas

El loop no confirma cambios en estas rutas, que la guarda de cada vuelta comprueba sin
distinguir mayúsculas:

- Genéricas: `package.json`, los bloqueos de dependencias (`yarn.lock`,
  `package-lock.json`, `pnpm-lock.yaml`, `npm-shrinkwrap.json`, `bun.lock*`), los
  archivos `.env*`, `openspec/`, `specs/`, `.github/`, `.sdd/`, `scripts/agent-loop/` y
  la configuración de tsconfig, ESLint, Prettier, Jest, Vitest, Vite y Playwright.
- Del proyecto: los prefijos de `restrictedPaths` (por ejemplo `.yarnrc`, `infra/`).

### Hook de cierre

`.github/hooks/agent-loop.json` registra `node scripts/agent-loop/stop-gate.mjs` en el
evento `agentStop`. Un hook de proyecto se lanza con el proyecto como directorio de
trabajo (verificado con Copilot CLI 1.0.128). Si la sesión es del loop (la variable de
`loopEnvVar` vale `1`), tiene cambios sin confirmar y el chequeo de la vuelta falla, le
devuelve el fallo una
sola vez para que lo corrija antes de terminar; lo que quede lo resuelve la auditoría
del loop. No actúa dentro de los subagentes ni sin una configuración válida. Una
sesión normal de Copilot no se ve afectada.

### Instrucciones del proyecto

El orquestador y los demás perfiles leen las instrucciones que el cliente ya carga
(por ejemplo `.github/copilot-instructions.md`) y los documentos que ellas señalen.
Esas instrucciones son del proyecto y definen lo que el arnés no fija:

- los **escaladores** que obligan al carril documentado;
- las reglas de ingeniería y de revisión que el revisor aplica;
- el idioma y el tono de las respuestas;
- la convención de ramas y de seguimiento de tareas;
- las reglas de QA de interfaz (navegadores, temas, idiomas, accesibilidad).

Si no existen, los perfiles aplican lo que ellos mismos definen. El
formato de las confirmaciones sí lo fija el arnés: `<tipo>: [<rama>] <descripción>`,
con un tipo convencional (`build`, `chore`, `ci`, `docs`, `feat`, `fix`, `perf`,
`refactor`, `revert`, `style`, `test`), la rama de origen exacta y un asunto de hasta
100 caracteres.

### Contrato de `environment.check`

Comando que sale con código 0 si el entorno está listo y, si no, imprime el motivo en
la salida estándar o de error. El loop lo ejecuta con un límite de 120 s antes de la
primera vuelta, solo después de comprobar la rama y el árbol limpio, y nunca en
`--manual-record`. Un comando que no termina a tiempo cuenta como entorno no listo y
la corrida termina en `error` con ese motivo.

### QA de interfaz (`qa.instanceCommand`)

Comando que gestiona la instancia de la aplicación que usa `sdd-qa`. Es opcional: sin
él, QA no puede acreditar una instancia y reporta el bloqueo. Subcomandos:

| Subcomando                             | Salida                                                                                                                                                                                                          |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `<comando> status`                     | Una línea JSON con `accion`; con `reutilizar` incluye `appUrl`. Código de salida 2 con `ajena` y `bloqueada`, 0 en los demás casos                                                                              |
| `<comando> start`                      | Inicia la instancia de este worktree. Imprime una línea JSON: `{"accion":"iniciada","pid":…,"id":…}` (código 0) o `{"accion":"no_iniciada","motivo":…}` (código 2)                                              |
| `<comando> stop --pid <pid> --id <id>` | Detiene solo la instancia que inició el mismo `pid` e `id`. Imprime un mensaje de texto; código 0 si la detuvo, 1 si no pudo acreditarla o detenerla, 2 si el marcador es ilegible o los puertos no son válidos |

Lee siempre el JSON de `status`, también cuando el código de salida es 2: ahí viene el
motivo. Valores de `accion` y lo que hace QA con cada uno:

| `accion`     | Significado                                                    | QA                                                              |
| ------------ | -------------------------------------------------------------- | --------------------------------------------------------------- |
| `reutilizar` | La instancia es de este worktree y responde                    | Usa únicamente el `appUrl` devuelto                             |
| `levantar`   | No hay instancia                                               | La inicia con `start`, anota `pid` e `id` y repite `status`     |
| `esperar`    | La instancia de este worktree aún no responde (sin `appUrl`)   | Espera y repite `status` hasta un tope; si no responde, reporta |
| `ajena`      | Los puertos los ocupa una instancia de otro worktree o proceso | No la usa ni la detiene; reporta el bloqueo                     |
| `bloqueada`  | No se puede acreditar la propiedad                             | No actúa; reporta el motivo                                     |

QA detiene al final solo la instancia que inició, con el `pid` y el `id` que anotó.

### Esquema `sdd-lite`

`openspec/schemas/sdd-lite/` define dos artefactos: `proposal` (objetivo, alcance, carril,
specs con las palabras textuales de la persona, decisiones solo si hay escalador, y
supuestos) y `tasks` (tareas verificables y registro de evidencia). Se activa con
`schema: sdd-lite` en `openspec/config.yaml` y con la misma clave `schema` de
`.sdd/config.json`; cambiarlo en un solo lado hace que el loop y OpenSpec discrepen.
Con otros esquemas el loop mantiene la revisión independiente en cada tarea.

La última tarea es de integración: su vuelta hace la revisión de cierre y el chequeo
completo lo ejecuta el controlador al terminarla, una sola vez; va exenta de TDD
(`(exento TDD: integración sin código nuevo)`) y lleva la revisión de cierre. La QA de
interfaz no es una tarea del loop, porque exige que una persona inicie sesión y
detendría la corrida: se describe en el `## Registro` y se ejecuta después, con la
evidencia en `loop/qa.md`.

**Refuerzo de pruebas de comportamiento ya implementado.** Una tarea que solo refuerza
o migra pruebas de algo que ya funciona no tiene estado rojo. Si las instrucciones del
proyecto (en este repositorio, la constitución) admiten esa omisión solo con la
renuncia de un mantenedor, la tarea lleva
`(exento TDD: refuerzo de pruebas de comportamiento ya implementado; renuncia del mantenedor)`,
la renuncia se registra en el `## Registro` y la evidencia sustituta es la mutación:
cada aserción nueva debe fallar al romper la implementación (otro tamaño, destino o
texto), el código se restaura y las mutaciones se anotan. El arnés no decide la
renuncia: solo define cómo se pide y qué evidencia la sustituye.

El orquestador registra cada mutación con `tdd.mjs mutation` (ver las fases de una
vuelta): el comando aplica el cambio, ejecuta las pruebas cambiadas, restaura el
archivo y guarda en la evidencia la descripción, el archivo y el hash de las pruebas;
rechaza una mutación que sobrevive o un fallo que no es de aserción. `guard` exige al
menos una mutación y que las pruebas no cambiaran desde la última, y la auditoría
muestra `Mutaciones: N` y señala la anomalía `refuerzo_sin_mutaciones` si faltan.

Las reglas de `openspec/config.yaml` son del proyecto: indica en ellas los comandos de
verificación que su sesión acepta (los de `checks.test` y `allowedShell`).

### Supuestos del motor

- Los archivos de tooling propios del proyecto viven en `scripts/**/*.{js,mjs,cjs}` y sus
  pruebas en `scripts/**/*.test.{js,mjs,cjs}`: `check.mjs` las ejecuta con `node --test`
  (todas en `full`, solo las relacionadas en `task`). No pasan por `lint` ni por
  `testRelated`.
- `workspaces` devuelve el formato de `yarn workspaces list --json` (una línea JSON por
  paquete); la raíz (`"location":"."`) se ignora cuando hay otros paquetes. Si no
  devuelve ninguno (proyecto de un solo paquete), la raíz es el único paquete: el lint y
  las pruebas relacionadas corren sobre los archivos cambiados de la raíz. En ese caso
  `checks.lint` no lleva `{workspace}` (la raíz no tiene nombre de paquete); si lo lleva,
  el lint se informa como omitido.
- El sensor rojo reconoce como fallo por aserción la salida de Jest, Vitest y
  `node --test` (`AssertionError`, `ERR_ASSERTION`, `expect(...)`). Un error de sintaxis,
  un módulo que no se encuentra o una suite que no corre no cuenta como rojo válido.
- PowerShell se usa solo en Windows; en Linux y macOS el motor usa bash.

### Compatibilidad

| Aspecto            | Admitido                                    | Cómo lo resuelve el setup                                                                |
| ------------------ | ------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Rama por defecto   | `main`, `master` u otra con `--base-branch` | `origin/HEAD`, luego `origin/main`/`origin/master`, luego la rama actual; si no, la pide |
| Paquetes           | Monorepo (`workspaces`) o paquete único     | Lint por paquete con `{workspace}` o lint de raíz sin él                                 |
| Runner de pruebas  | Jest, Vitest, `node --test`                 | Por el script `test`, las dependencias y `jest.config.*`/`vitest.config.*`; si no, Jest  |
| Formato            | Prettier opcional                           | Sin Prettier omite `format`/`formatFix` y avisa                                          |
| Tipos              | TypeScript opcional                         | Sin `typescript` como dependencia directa omite `types`/`typesFull` y avisa              |
| Gestor de paquetes | npm en las plantillas; Yarn o pnpm editando | Los comandos generados usan `npm`; ajústalos y su `allowedShell` si usas otro            |
| Sistema operativo  | Windows, Linux y macOS                      | —                                                                                        |

## Piezas

| Pieza                               | Función                                                                                         |
| ----------------------------------- | ----------------------------------------------------------------------------------------------- |
| `sdd-orquestador.agent.md`          | Orquestador: planifica con la persona; en el loop elige la tarea, delega, registra y confirma   |
| `sdd-tester.agent.md`               | Fase roja: pruebas desde los escenarios del cambio                                              |
| `sdd-programador.agent.md`          | Fase verde: implementación mínima, sin tocar las pruebas                                        |
| `sdd-revisor.agent.md`              | Revisión contra requisitos y reglas del proyecto; solo lectura                                  |
| `sdd-qa.agent.md`                   | QA de interfaz posterior al loop                                                                |
| `loop.mjs`                          | Controlador: relanza una sesión por tarea, aplica topes y audita cada vuelta                    |
| `PROMPT.md`                         | Instrucción de una vuelta para el orquestador                                                   |
| `tdd.mjs`                           | Evidencia de rojo y de verde, guardas, veredicto de revisión y bloqueos                         |
| `runlog.mjs`                        | Redacta y acota lo que se guarda en el registro y en la evidencia                               |
| `trace.mjs`                         | Deriva de la salida de la sesión la traza de agentes de cada vuelta                             |
| `audit.mjs`                         | Informe de auditoría de una tarea o del cambio completo (registro, evidencia, `tasks.md` y git) |
| `audit-agent-loop` (skill)          | Skill que ejecuta `audit.mjs` y lo completa con el historial de sesiones                        |
| `check.mjs`                         | Chequeo único: `task` por vuelta y `full` al cierre                                             |
| `stop-gate.mjs` y `agent-loop.json` | Devuelve el chequeo en rojo a una sesión del loop que intenta terminar                          |
| `config.mjs`                        | Carga y valida `.sdd/config.json`                                                               |
| `planning.mjs`                      | Localiza la carpeta de planificación y comprueba una rama antes de cambiar                      |
| `paths.mjs` y `exec.mjs`            | Comparación de rutas y ejecución de git y PowerShell para los demás módulos                     |

La memoria del loop es el propio cambio OpenSpec: `tasks.md` para el progreso y la
carpeta `loop/` (`run-log.jsonl`, `evidence.json`, `qa.md`) para la evidencia. Son
archivos locales; no se versionan.

## Una vuelta

1. El orquestador toma la primera tarea pendiente.
2. El autor de pruebas escribe las pruebas; `tdd.mjs red` exige que fallen por su
   aserción y las registra. Una tarea marcada `(exento TDD: <motivo>)` omite este paso.
3. El programador implementa; `tdd.mjs green` ejecuta las pruebas registradas en el
   rojo y guarda que pasan; `tdd.mjs guard` comprueba que las pruebas no cambiaron
   y que no se tocaron rutas restringidas; `check.mjs task` da el veredicto.
4. El revisor compara con los requisitos y las reglas del proyecto; `tdd.mjs review`
   registra su veredicto. En un cambio `sdd-lite` solo actúa en las tareas con la
   marca `(revisión independiente: <motivo>)` (las que tocan un escalador) y, en la
   última, con la marca `cierre`, sobre el diff completo del cambio; en las demás se
   omite. Con otros esquemas actúa en cada tarea. El controlador compara las marcas
   antes y después de la vuelta: quitarlas o cambiarlas la rechaza.
   Solo los incumplimientos de la tarea, de un requisito o escenario
   del cambio o de las reglas del proyecto dan `observaciones`, y cada uno se registra
   con su cita (`--finding "[Requisito|Escenario|Regla: …] <texto>"`): sin cita no es
   un incumplimiento. Los riesgos que ningún
   requisito pide se guardan como notas (`--notes`) en la evidencia y no bloquean:
   los decide la persona al verificar el cambio.

   Para que la revisión converja y cueste poco:

   - **Decisiones ya tomadas.** Las observaciones que la persona resolvió se escriben,
     una por línea, en la sección `## Decisiones de revisión` de `tasks.md`.
     `tdd.mjs review-context` las entrega y el orquestador se las pasa al revisor, que
     no las vuelve a plantear. Las agrega la persona, no una vuelta del loop.
   - **Pasadas sobre el delta.** Cada revisión guarda el árbol de trabajo revisado
     (con lo no confirmado y los archivos nuevos) y sus incumplimientos. Desde la
     segunda pasada el revisor recibe esos incumplimientos y solo lo que cambió desde
     ese árbol (`tdd.mjs review-diff`), y responde si cada uno se corrigió o quedó
     aceptado; con `deltaReviewModel` se usa un modelo más barato. Retomar una vuelta
     (volver a registrar el rojo o la exención) conserva esa pasada como contexto,
     pero el veredicto anterior deja de valer.
   - **Tope de dos pasadas.** El registro acepta como máximo dos pasadas seguidas sin
     decisión de la persona; la tercera se rechaza. Entonces el orquestador registra
     un único bloqueo con todos los incumplimientos pendientes y una línea propuesta
     para cada uno, que la persona copia a `## Decisiones de revisión` antes de
     relanzar. Un bloqueo reinicia la cuenta.

5. El orquestador marca la tarea y crea una confirmación. Una tarea exenta de TDD que
   solo verifica y no cambia nada (como la integración) no crea confirmación: la
   auditoría la acepta con el árbol limpio.
6. El controlador audita la vuelta sin confiar en el orquestador. Si algo no cuadra,
   la corrida termina en `bloqueado`. Una tarea no exenta no se cierra sin la
   evidencia del verde posterior a su rojo.

## Comandos

Desde la raíz del worktree de trabajo:

```
node scripts/agent-loop/loop.mjs --change <cambio> --dry-run
node scripts/agent-loop/loop.mjs --change <cambio>
node scripts/agent-loop/loop.mjs --change <cambio> --max-turns 3 --max-credits 150
node scripts/agent-loop/loop.mjs --change <cambio> --max-total-credits 600
```

`--dry-run` valida las precondiciones y muestra la siguiente tarea sin lanzar
sesiones. El cambio se indica siempre, en kebab-case: no se deduce de la rama. Entre las
precondiciones está que `baseRef` resuelva a un commit (`git rev-parse --verify`); si
no, el loop no arranca y el mensaje sugiere la rama detectada.

| Opción                | Por defecto        | Significado                                                                                           |
| --------------------- | ------------------ | ----------------------------------------------------------------------------------------------------- |
| `--max-turns`         | 10                 | Vueltas como máximo                                                                                   |
| `--no-progress`       | 2                  | Vueltas seguidas sin avance antes de terminar en `estancado`                                          |
| `--turn-timeout-min`  | 30                 | Minutos por vuelta (90 como mínimo en la tarea de cierre); al excederlos se intenta detener la sesión |
| `--max-credits`       | 300                | Créditos de Copilot por vuelta (1 crédito = 0,01 USD; mínimo 30)                                      |
| `--max-total-credits` | 1000               | Créditos de toda la corrida; no puede ser menor que `--max-credits` (mínimo 30)                       |
| `--model`             | `claude-haiku-5.5` | Modelo del orquestador en las sesiones del loop                                                       |
| `--planning-root`     | automática         | Carpeta de planificación, si no se puede determinar sola                                              |

El tope de la corrida es estricto: antes de lanzar una vuelta, el loop comprueba que
los créditos ya consumidos más `--max-credits` (el peor caso de esa vuelta) no superen
`--max-total-credits`; si los superan, termina en `creditos_agotados` e informa lo
consumido. Una vuelta sin consumo conocido (por ejemplo, una sesión interrumpida) cuenta
con `--max-credits`. El consumo es por corrida: al relanzar, empieza de nuevo en cero.
El tope no impide la verificación de cierre cuando no quedan tareas pendientes.

Fases de una vuelta. Las ejecuta el orquestador, en este orden y una por llamada;
`<carpeta>` es la carpeta del cambio:

```
node scripts/agent-loop/tdd.mjs red --change-dir <carpeta> --task <id>
node scripts/agent-loop/tdd.mjs green --change-dir <carpeta> --task <id>
node scripts/agent-loop/tdd.mjs mutation --change-dir <carpeta> --task <id> --file <ruta> --find "<texto>" --replace "<texto>" --description "<qué rompe>"   # solo refuerzos de pruebas exentos
node scripts/agent-loop/tdd.mjs guard --change-dir <carpeta> --task <id>
node scripts/agent-loop/tdd.mjs review-context --change-dir <carpeta> --task <id>
node scripts/agent-loop/tdd.mjs review-diff --change-dir <carpeta> --task <id> [--full]   # --full: primera pasada de un cierre, desde la base
node scripts/agent-loop/tdd.mjs review --change-dir <carpeta> --task <id> --verdict <aprobado|observaciones> --rounds <n> [--finding "[Escenario: …] <texto>"]... [--notes "<riesgos>"]
node scripts/agent-loop/tdd.mjs block --change-dir <carpeta> --task <id> --reason "<pregunta>"
```

`red` y `green` ejecutan las pruebas con el comando `checks.test` de la configuración
(o `node --test <rutas>` para las pruebas de tooling) y guardan el comando en
`loop/evidence.json`.

Chequeo, también a pedido de la persona:

```
node scripts/agent-loop/check.mjs task
node scripts/agent-loop/check.mjs full
node scripts/agent-loop/check.mjs full --base origin/main
```

Un proyecto puede exponerlos como scripts de su gestor de paquetes (por ejemplo
`check:task` y `check:full`); el arnés usa siempre la forma con `node`.

- `task` comprueba los archivos cambiados respecto del último commit: formato, lint de
  los paquetes, comprobación de tipos incremental (en cada vuelta con cambios, también
  si son solo documentación o tooling) y pruebas relacionadas.
- El formato sigue la regla "no empeorar": un archivo nuevo debe cumplirlo; uno que ya
  existía solo se exige si lo cumplía en la base. El chequeo nombra los archivos
  heredados que no exige.
- `full` comprueba lo cambiado en la rama respecto de `baseRef` (formato, lint y
  pruebas relacionadas), todas las pruebas del tooling, la comprobación de tipos completa
  y el build. Reemplaza la rutina manual previa a publicar. `--base` cambia la base para
  una rama que partió de otra. Si la base no existe, rechaza con
  `RECHAZADO (falló: entorno)` y la corrección sugerida, sin llegar a `git merge-base`.
- Los chequeos opcionales que faltan en la configuración (`format`, `types`) aparecen
  como `– <paso> omitido: <motivo>` y no rechazan.
- Ambos corren en secuencia, se detienen en el primer fallo y terminan con una sola
  línea `CHEQUEO <modo>: APROBADO` o `RECHAZADO (falló: <comprobación>)`.

## Carpeta de planificación

- La planificación se elige con `--planning-root` si se indica; de lo contrario,
  se usa el `openspec/config.yaml` del worktree actual. Si no existe, se utiliza
  una única raíz heredada y se informa; si hay varias o ninguna, se detiene.
  La rama activa no selecciona el cambio OpenSpec. Para continuar usando un change
  de otra raíz, indícala explícitamente; la configuración nueva no migra
  automáticamente los archivos:

  ```
  node scripts/agent-loop/planning.mjs root
  node scripts/agent-loop/loop.mjs --change <cambio> --planning-root <ruta> --dry-run
  ```

- OpenSpec debe estar disponible en `PATH`; si falta, el loop informa el requisito
  y se detiene sin instalarlo ni crear planificación.

- Antes de cambiar de rama, comprueba las rutas de planificación que rastrea la
  rama destino. Git sobrescribe sin avisar los archivos ignorados. La guarda admite
  la configuración compartida si ya está rastreada en la carpeta actual. Revisa
  también `git status --short --branch` y `git worktree list` para identificar
  cambios locales y ramas ya activas; no fuerces ni descartes trabajo:

  ```
  node scripts/agent-loop/planning.mjs check-branch <rama>
  ```

- Antes de eliminar un worktree, identifica sus planes, datos y recursos, y decide
  cómo conservarlos. No se copian, migran ni borran automáticamente; la limpieza
  de recursos requiere autorización específica.

## Modelos por rol

Los modelos de frontera se reservan para planificar y auditar; la ejecución iterativa
usa modelos más económicos. Los sensores son scripts y no consumen modelo. Valores por
defecto de los perfiles incluidos; cada proyecto los ajusta en su perfil:

| Rol                                      | Modelo                                     | Dónde se cambia                             |
| ---------------------------------------- | ------------------------------------------ | ------------------------------------------- |
| Orquestador en planificación interactiva | Claude Sonnet 5.5 (Opus 5.5 a elección)    | `sdd-orquestador.agent.md`                  |
| Orquestador dentro de una vuelta         | `claude-haiku-5.5`                         | `--model` del controlador                   |
| Autor de pruebas                         | `claude-sonnet-5.5`                        | `sdd-tester.agent.md`                       |
| Programador                              | `claude-haiku-5.5`                         | `sdd-programador.agent.md`                  |
| Revisor                                  | `gpt-6.2-sol` (delta: `claude-sonnet-5.5`) | `sdd-revisor.agent.md` y `deltaReviewModel` |
| QA                                       | `claude-sonnet-5.5`                        | `sdd-qa.agent.md`                           |

El perfil `sdd-orquestador` declara Sonnet 5.5 como modelo preferido, sin exigirlo: para
una planificación compleja elige Opus 5.5 en el selector de modelo del chat; la elección
se mantiene durante esa conversación. Las vueltas del loop no cambian: usan el `--model`
del controlador, no el del perfil.

**Opus 5.5 para planificar** cambios medianos o grandes: en una corrida real la
planificación costó 28 créditos y el loop 620, y la mayor parte del gasto del loop fueron
correcciones (autor de pruebas que adivinó archivos o nombres, revisiones repetidas). Un
plan con tareas precisas (archivos, prueba, comando y nombres exportados, como pide el
esquema) ahorra más de lo que cuesta el modelo de planificación.

El perfil del orquestador declara el modelo por su nombre visible (`'Claude Sonnet 5.5'`) y
los subagentes por su identificador (`claude-haiku-5.5`). Si un cliente no reconoce el
formato, usa su modelo por omisión sin avisar: compruébalo en el selector de VS Code y en
`creditosPorAgente` del registro de corridas.

Cada entrada de `run-log.jsonl` guarda los créditos de la vuelta y su reparto por
agente (`creditos`, `creditosPorAgente`): sirve para ajustar esta tabla con datos.

Esos créditos no incluyen a quien lanza y supervisa el loop. En una corrida real,
supervisarlo desde un chat con el modelo de frontera costó más de diez veces lo que
costaron las propias vueltas, porque cada llamada del chat envía todo su historial.
Para evitarlo:

- abre un chat por fase (propuesta y requisitos, implementación, verificación
  y QA): un chat que acumula horas de historial encarece cada llamada;
- lanza `node scripts/agent-loop/loop.mjs --change <cambio>` desde una terminal y
  sigue el avance en `loop/run-log.jsonl` o con el informe de `audit.mjs`; o
- si lo supervisas desde un chat, espera entre consultas (una vuelta tarda entre 10 y
  40 minutos) y consulta con `tail` o resúmenes breves, sin cargar la salida completa
  de una vuelta ni del chequeo. Vuelve al modelo de planificación solo para resolver
  un bloqueo.

### Dónde se va el consumo (medido) y cómo reducirlo

En una corrida real (galería de 10 tareas, 620 créditos en vueltas) el reparto fue:

| Concepto                                         | Créditos | Parte |
| ------------------------------------------------ | -------: | ----: |
| Orquestador dentro de la vuelta (`main`)         |      340 |   55% |
| Autor de pruebas (`SDD Tester`)                  |      215 |   35% |
| Revisor (`SDD Revisor`, tres cierres rechazados) |       56 |    9% |
| Programador (`SDD Programador`)                  |       10 |    2% |
| De ellos, en vueltas fallidas o rechazadas       |      262 |   42% |

El tiempo de una vuelta (5 a 13 minutos) es casi todo sesión del modelo; el chequeo del
controlador, sin contar la sesión, añadió 1 a 2 minutos. Palancas, de más a menos efecto:

- **Que el cierre no se rechace en bucle.** Tres cierres rechazados costaron 165
  créditos: cada tarea de refuerzo añadida para corregir observaciones generó
  observaciones nuevas sobre sus propias pruebas. El revisor ya trata la solidez de las
  pruebas como riesgo (no incumplimiento) salvo que el escenario no tenga prueba o la
  prueba no pueda fallar, y acepta las decisiones ya tomadas. Acepta o rechaza lo menor en
  `## Decisiones de revisión` en lugar de añadir una tarea de refuerzo por observación.
- **Que el revisor reciba el diff.** Antes, la primera pasada de un cierre dependía de que
  el orquestador armara `git merge-base` y `git diff` a mano; si fallaba, el revisor (que
  solo lee) respondía «no recibió diff» y revisaba a ciegas. Ahora el orquestador usa
  `tdd.mjs review-diff --change-dir <carpeta> --task <id> --full`, que calcula la base
  (`baseRef`) y entrega el diff completo con los archivos nuevos.
- **Que el autor de pruebas acierte a la primera.** Cada invocación extra del autor de
  pruebas cuesta entre 13 y 65 créditos; la causa más repetida fue un cambio posterior
  solo de tipos, que invalida el rojo. El autor ahora comprueba `checks.types` antes de
  entregar.
- **Menos re-ejecuciones del chequeo.** El orquestador ejecuta `check.mjs task` una vez,
  cuando `green` y `guard` aprueban, no tras cada corrección. En un monorepo grande el
  chequeo de una tarea tarda hasta 9 minutos (formato 13 s, lint 102 s, tipos 151 s,
  pruebas 261 s).
- **Tiempo del cierre.** Antes se verificaba tres veces: el orquestador ejecutaba
  `check.mjs full` en la sesión (~16 min), el controlador el de tarea tras la vuelta
  (~9 min) y otra vez el completo al cerrar (~16 min): una prueba con un solo README tardó
  55 minutos. Ahora la vuelta de cierre solo hace la revisión (registro `chequeo:
"cierre"`) y el controlador ejecuta el completo como autoridad; la vuelta
  manual conserva el chequeo de tarea. La vuelta de cierre tiene como mínimo 90 minutos
  aunque `--turn-timeout-min` sea menor (una vuelta con el tope por defecto de 30 minutos
  se cortó y dejó trabajo parcial).
- **Chequeo completo antes de pagar la revisión de cierre.** Antes de lanzar la sesión de
  la tarea con la marca `cierre`, el controlador ejecuta `check.mjs full` (registro
  `tipo: "cierre"`, `fase: "previa"`); si falla, no lanza la sesión y termina `bloqueado`
  con el diagnóstico. En khatu-2829 la revisión de cierre se pagó en vueltas cuyo chequeo
  después caía. El resultado y el árbol de git (`HEAD^{tree}`) al que corresponde quedan en
  `cierre` de `loop/evidence.json`; al terminar la vuelta, el completo se repite solo si
  el árbol cambió (una vuelta que solo tocó la planificación lo reutiliza). Si la vuelta
  de cierre confirma código, el completo corre dos veces.
- **Modelo del orquestador en la vuelta.** Es un rol mecánico (delega, ejecuta comandos y
  registra) y era el mayor gasto individual. Desde la prueba E2 el controlador usa
  `claude-haiku-5.5` por defecto: con el mismo cambio pequeño (un README más el cierre),
  el orquestador gastó 3,2 créditos frente a 25,6 con Sonnet, el total bajó de 51 a 22
  créditos y la duración de 55 a 20 minutos, sin vueltas fallidas. La calidad la sostienen
  el revisor y el chequeo del controlador: en esa prueba, el revisor de cierre detectó una
  sección mal ubicada y el programador la corrigió. Es una sola muestra; si un cambio con
  más lógica rehace vueltas, vuelve a `--model claude-sonnet-5.5` y compara
  `creditosPorAgente`.
- **Revisión del delta.** Con Haiku en el orquestador, el revisor pasa a ser el mayor
  gasto (18 de 22 créditos en esa prueba, dos pasadas). La configuración inicial usa
  `deltaReviewModel: "claude-sonnet-5.5"`: la primera pasada sigue con el revisor
  declarado y solo las pasadas sobre el delta usan el modelo más barato.
- **Topes.** `--max-credits` y `--max-total-credits` acotan una corrida; si ya no quedan
  créditos y todas las tareas están marcadas, `loop.mjs --change <cambio>` cierra con el
  chequeo completo local, sin sesión de modelo.
- **Memoria de la máquina.** Por defecto jest lanza un trabajador por núcleo. Con poca
  RAM libre (Windows con la compresión de memoria alta) las pruebas se vuelven mucho más
  lentas y fallan por el tope de 5 s de jest, no por un error del código; cierra
  navegadores y el chat de otros proyectos durante una corrida larga. Un proyecto grande
  puede limitar los trabajadores en `checks.test` y `checks.testRelated` (por ejemplo
  `--maxWorkers 2`, con espacio: la sesión deniega `--opcion=valor`).
- **Reintento único de pruebas cortadas por tiempo.** Si todos los fallos de las pruebas
  de `check.mjs` son timeouts (`Exceeded timeout of N ms` de Jest o
  `Test timed out in N ms` de Vitest), el chequeo vuelve a ejecutar una sola vez esos
  archivos de prueba con `checks.test` (paso `pruebas:reintento`) antes de rechazar. Un
  fallo de aserción, una suite que no carga, los `Unhandled Errors` de Vitest o un
  archivo que no se puede ubicar rechazan sin reintento.

## Estados

| Estado              | Código | Significado                                                                                                                                             |
| ------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `completado`        | 0      | No quedan tareas y la verificación de cierre aprobó                                                                                                     |
| `sin_trabajo`       | 0      | No había tareas pendientes y el cierre ya estaba aprobado                                                                                               |
| `error`             | 1      | Precondición incumplida: sin `--change`, rama de entorno, árbol sucio, entorno no listo, otro loop en el cambio; o sesión sin cuota o sin autenticación |
| `bloqueado`         | 2      | Auditoría o cierre rechazado, tarea escalada o parada no confirmada                                                                                     |
| `estancado`         | 3      | Vueltas seguidas sin avance                                                                                                                             |
| `agotado`           | 4      | Se alcanzó el tope de vueltas con tareas pendientes                                                                                                     |
| `creditos_agotados` | 5      | Se alcanzó el tope de créditos de la corrida con tareas pendientes                                                                                      |

Al terminar, el controlador muestra el estado, las vueltas usadas y las tareas
completadas, bloqueadas y pendientes y, si la corrida hizo trabajo, el **informe de
auditoría del cambio** (el mismo de `audit.mjs --change <cambio>`) con una indicación
para la QA de interfaz. No lo muestra en una simulación ni cuando falla una
precondición, y una falla al generarlo no cambia el estado de la corrida. Tras resolver
cualquier bloqueo se puede relanzar: continúa desde la primera tarea pendiente.

Al vencer el tiempo de una vuelta, el controlador intenta detener el proceso propio.
En Windows lo hace con `taskkill /T /F` (límite de 15 segundos) y da por detenido el
intento si la raíz desaparece en los 3 segundos siguientes; después de un intento
aceptado, se espera hasta otros 10 segundos por el cierre de la sesión. Si el intento falla o el
cierre no se confirma, la corrida termina `bloqueado`, informa el PID disponible y
no audita la vuelta ni inicia otra. El avance es desconocido (`avance: null`); el
archivo temporal de consumo se conserva porque el proceso podría seguir escribiéndolo.
Antes de relanzar, identifica y verifica el proceso pendiente y sus posibles hijos,
detén únicamente procesos propios cuando corresponda y reconcilia el trabajo parcial.
La salida bloqueada no garantiza que el proceso haya terminado.

Una sesión que termina sin éxito (tiempo agotado, tope de gasto alcanzado o salida
distinta de cero) nunca cuenta como avance aceptado:

- si no dejó cambios, confirmaciones ni casillas marcadas, la vuelta cuenta sin avance
  y el loop sigue (hasta `estancado`);
- si dejó algo de eso, la corrida termina en `bloqueado` y conserva todo tal cual,
  incluso una tarea completa: el loop no descarta ni reescribe trabajo y no inicia otra
  vuelta hasta que la persona lo reconcilie.

El registro de la vuelta guarda `tiempoExcedido` y el código de `salida`; no se asume
que una salida distinta de cero signifique tope de gasto. Con salida distinta de cero
guarda además `diagnosticoSesion`: la `causa` (`cuota`, `limite_tasa`, `autenticacion`
o `desconocido`), deducida del stderr de la sesión y de sus eventos de error, y un
`extracto` redactado (por ejemplo «You have exceeded your monthly quota»). El stderr se
sigue mostrando en la terminal. Con `cuota` o `autenticacion` la corrida termina en
`error`: otra vuelta repetiría el mismo fallo, que no es del código. Una vuelta que
termina bien pero deja cambios sin confirmar y sin tarea completada también termina en
`bloqueado`.

### Un solo loop por cambio

Al pasar las precondiciones, el controlador toma el candado `loop/loop.lock` del cambio
(PID, equipo e inicio) y lo libera al terminar. Si otro loop vivo lo tiene, termina en
`error` sin lanzar vueltas; `--manual-start` también se rechaza. Un candado de un proceso
que ya no existe en el mismo equipo se reemplaza con aviso; uno de otro equipo no se
puede comprobar: si ese loop ya no corre, borra el archivo. Una simulación no toma el
candado. En khatu-2829 dos loops simultáneos del mismo cambio dejaron vueltas con
`salida: 1`, sin créditos ni traza.

## Registro de corridas

Cada vuelta, del loop o manual, agrega una entrada a `loop/run-log.jsonl` del cambio
con los mismos campos; `origen` indica si fue `automatica` o `manual`.

Vuelta manual, con el worktree limpio y sobre la primera tarea pendiente:

```
node scripts/agent-loop/loop.mjs --change <cambio> --manual-start
# fases de la vuelta: rojo, implementación, chequeo, revisión y confirmación
node scripts/agent-loop/loop.mjs --change <cambio> --manual-record
```

`--manual-record` ejecuta la misma auditoría que el loop (guardas, chequeo, revisión,
una confirmación con el formato) y escribe la entrada; si la auditoría rechaza la
vuelta, termina en `bloqueado` con los motivos. El punto de partida queda en
`loop/manual-turn.json`. Ambos comandos son solo para el modo interactivo: dentro de
una sesión lanzada por el controlador terminan en `error` sin guardar el punto de
partida ni escribir el registro, porque esa vuelta ya la audita y registra el
controlador.

- Cada entrada de vuelta automática guarda su `traza`: `agentes` (los agentes
  invocados, en orden y con repeticiones), `orquestadorEdito` (si el orquestador
  editó archivos sin delegar), `ediciones` (hasta 20 rutas, normalizadas respecto del
  worktree; `edicionesOmitidas` cuenta el resto) y `omitido` (`sin_eventos` si la salida
  de la sesión no trae datos suficientes; en ese caso la auditoría de la vuelta no
  cambia). Se deriva de los eventos de la salida de la sesión, se redacta y acota como
  el resto del registro y no guarda la salida cruda. También ve las escrituras por
  terminal con formas conocidas (`Set-Content`, `Add-Content`, `Out-File`,
  `[IO.File]::WriteAllText`, `writeFileSync`, `New-Item -ItemType File`, `Copy-Item`,
  `Move-Item`, `Remove-Item`, `tee`, `sed -i`, redirecciones `>`/`>>`, `git checkout --`,
  `git restore`, `git apply`): las del orquestador quedan en `escriturasTerminal`
  (comando y destino, sin el texto del comando) y cuentan como edición. Las vueltas
  manuales y las entradas anteriores no tienen `traza` y se leen sin error.
- Cada entrada guarda `pruebasCambiadas` (los archivos de prueba que cambió la vuelta,
  según git) y, si hay traza, `archivosSinTraza`: los archivos cambiados que ninguna
  edición trazada de ningún agente explica (una escritura por un script, un
  formateador con `--write`). La planificación (`openspec/`) no cuenta.
- El chequeo completo del controlador agrega una entrada `tipo: "cierre"` con `fase`
  (`previa` o `final`), `commit`, `arbol` y `reutilizado` cuando no se repitió.
- Un chequeo fallido deja en la entrada un `diagnostico` con la comprobación que falló
  (`comprobacion`) y un extracto acotado de su salida (`extracto`). El diagnóstico
  del cierre rechazado se guarda igual. La siguiente vuelta lo lee desde el registro.
- El informe completo de cada pasada de revisión se guarda en
  `loop/revisiones/<tarea>-pasada-<n>.md` y el de cada bloqueo en
  `loop/bloqueos/<tarea>-<fecha>.md` (hasta 100 000 caracteres, redactados). En la
  evidencia, el motivo del bloqueo es un resumen de 300 caracteres que termina con
  `(informe: <ruta>)`; antes se recortaba a 1000 y se perdía el resto. La revisión
  guarda `pasadasTotales` (no se reinicia con un bloqueo); el tope orientativo es 4 y no
  se impone: la auditoría marca la tarea que lo supera.
- Antes de escribir, la salida se redacta (tokens, contraseñas, credenciales en URLs,
  claves y JWT conocidos), se recorta a su cola y se compara con valores opacos largos.
  Si queda uno que podría ser un secreto, `extracto` es `null`, `omitido` indica el
  motivo y el controlador avisa en la terminal: reproduce el chequeo con
  `node scripts/agent-loop/check.mjs task`. La redacción por patrones no garantiza
  detectar todo secreto; por eso no se guarda más que ese extracto. Los textos libres
  de los comandos, denegaciones, motivos y evidencias se redactan y acotan; si contienen
  un valor opaco o exceden el límite se sustituyen por `[OMITIDO]` y se informa. Las
  rutas necesarias para verificar pruebas se rechazan si no pueden guardarse sin riesgo.
  No introduzcas credenciales en las tareas, nombres de archivo ni motivos: la
  detección es heurística y no garantiza que todos los secretos sean reconocidos.
- Si el registro no se puede escribir (disco lleno, permisos), la corrida termina en
  `error` conservando el trabajo y no continúa. Un cierre aprobado que no se pudo
  registrar no se declara `completado`.

## Auditoría de una tarea o del cambio

`audit.mjs` genera un informe de una tarea, o del cambio completo, a partir de
`loop/run-log.jsonl`,
`loop/evidence.json`, el esquema (`.openspec.yaml`) y las marcas de `tasks.md` del
cambio, y el historial de git. Solo lee: no modifica el cambio ni el
repositorio.

```
node scripts/agent-loop/audit.mjs --change <cambio> --task <id>
node scripts/agent-loop/audit.mjs --change <cambio> --task <id> --json
node scripts/agent-loop/audit.mjs --change-dir <carpeta> --task <id>
node scripts/agent-loop/audit.mjs --change <cambio>
```

Sin `--task` el informe es del cambio completo: una fila por tarea de `tasks.md` (y las
del registro que no estén allí) con su estado, vueltas, créditos, si la revisión
independiente era exigida y por qué, el veredicto y las anomalías de esa tarea, más el
total de créditos y cuántas tareas tienen anomalías. Una tarea sin vueltas en el
registro figura como "sin registro del loop" y no se estima. Para el detalle de una
tarea (fases, agentes, créditos por agente, motivos) usa `--task`.

`--change-dir` apunta a la carpeta de un cambio, por ejemplo uno archivado. El informe
de una tarea
muestra las vueltas de la tarea (estado, créditos totales y por agente, agentes
invocados, denegaciones, motivos y comprobación de las que fallaron), las fases con su
orden y fecha (rojo o exención, verde, revisión y confirmación), si la revisión
independiente era exigida y por qué (escalador, cierre o esquema `spec-driven`) o que
no se exigía, y las anomalías: fases
fuera de orden, tarea completada con revisión exigida y sin veredicto, orquestador que
editó archivos (también por terminal), orquestador que editó pruebas, archivos
cambiados sin una edición trazada, revisión sin convergencia (más de 4 pasadas en
total), agentes fuera de orden y vueltas sin traza (con las pruebas que cambiaron, en
una vuelta manual) o sin créditos. De las vueltas fallidas muestra también el error de
la sesión (`diagnosticoSesion`), y de las fases, el informe de la revisión o del
bloqueo. El informe del cambio muestra la verificación de cierre de la evidencia y si
sigue vigente para el árbol actual. La revisión de cierre se registra en la última tarea. El carril
directo no deja registro del loop y no se audita con este
comando. No estima lo que falta. La confirmación se asocia por ventana de
tiempo (el asunto del commit no lleva el identificador de la tarea), por lo que es una
aproximación. Con `--json` la salida es un único JSON con los mismos datos.

La auditoría clasifica a los agentes por sus nombres de perfil (`sdd-orquestador`,
`sdd-tester`, `sdd-programador`, `sdd-revisor`, `sdd-qa`); una traza con otros nombres
no se asigna a un rol.

El skill `audit-agent-loop` ejecuta el comando y, si el cliente ofrece historial de
sesiones, lo completa con el consumo de las sesiones del período de la tarea (por
ejemplo, el de los chats de supervisión), indicando la fuente de cada dato.

### El informe antes y después de la QA de interfaz

La QA de interfaz queda fuera del loop: la hace el agente `sdd-qa` o una persona, y deja
su evidencia en `loop/qa.md` del cambio. El informe del cambio termina con una línea
`QA de interfaz` que indica si esa evidencia existe, cuándo cambió y el «Resultado
global» que la propia evidencia declara (con `--json`, el campo `qa`; el informe no lo
evalúa, y si falta la línea dice «no indicado en la evidencia»). Así se ve en tres
momentos, sin que nadie tenga que acordarse:

| Momento                           | Quién lo muestra                                                                                                |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Al terminar el loop (antes de QA) | `loop.mjs`, tras el resumen de la corrida, con la indicación para la QA                                         |
| Al empezar la QA con `sdd-qa`     | `sdd-qa`, completo y sin resumirlo                                                                              |
| Al terminar la QA con `sdd-qa`    | `sdd-qa`, junto con sus resultados (escenarios, bloqueos, defectos, ruta)                                       |
| QA hecha por una persona          | Ella o el orquestador, tras registrar `loop/qa.md`: `audit.mjs --change <cambio>` o el skill `audit-agent-loop` |

Es el informe determinista de `audit.mjs`: no consume modelo. Los agentes lo muestran
pegando la salida literal en un bloque de código, sin reformular ni resumir. El skill
`audit-agent-loop`
queda para lo que el script no cubre (el consumo de las sesiones de supervisión).

## Guardas

- El loop no publica, no etiqueta, no fusiona y no crea merge requests. Las sesiones
  se lanzan con permisos por lista y sin servidores MCP: se permiten `write`, `node`,
  `git` y `openspec`, los prefijos de `allowedShell` y los comandos de lectura de la
  terminal del sistema (PowerShell en Windows, bash en Linux y macOS, sin `find`, `sed`,
  `awk`, `xargs`, `rm`, `mv` ni `cp`). Se deniegan siempre `git push`, `pull`, `fetch`,
  `reset`, `tag`, `merge`, `rebase`, `cherry-pick`, `revert`, `checkout`, `switch`,
  `restore`, `clean`, `stash`, `remote`, `config` y `worktree`. La lista de bash todavía
  no se ajustó con vueltas reales: un comando denegado no detiene la sesión y queda en
  `denegaciones` del registro de corridas, que es el dato para corregirla. Si la consulta
  de servidores (`copilot mcp list`) falla o su respuesta no se puede interpretar, la
  corrida termina en `error` antes de iniciar la sesión, sin mostrar la configuración.
- Con Copilot CLI 1.0.118 la sesión deniega las opciones con la forma
  `--opcion=valor` aunque el comando esté permitido: `--watchAll=false`,
  `git log --format=%s` y `node --test --test-reporter=spec` se denegaron, y las
  opciones con valor separado por espacio o sin valor se aceptaron. Ampliar la
  regla con `:*` no lo cambia. Por eso la configuración, los perfiles y las tareas usan
  opciones sin `=`. Tras actualizar Copilot CLI, revisa `denegaciones` en el registro
  para confirmar que sigue igual.
- Rutas restringidas, que el loop no confirma: ver [Rutas restringidas](#rutas-restringidas).
- El hook de cierre solo actúa en sesiones lanzadas por el controlador; una sesión
  normal de Copilot no se ve afectada.
- Si una tarea es ambigua, contradice la proposal (o el diseño, con `spec-driven`) o excede los requisitos, el
  orquestador registra el bloqueo y la corrida se detiene para que decida la persona.

## Con VS Code, Copilot CLI y Paseo

| Etapa                                    | Herramienta                                                      |
| ---------------------------------------- | ---------------------------------------------------------------- |
| Propuesta, requisitos y aprobación       | VS Code, con el agente `sdd-orquestador`                         |
| Loop de implementación                   | Terminal (VS Code o Paseo) con `loop.mjs`, que lanza Copilot CLI |
| Seguimiento                              | `run-log.jsonl` del cambio o `audit.mjs`; Paseo como tablero     |
| Vuelta manual                            | VS Code: pedir a `sdd-orquestador` la siguiente tarea del cambio |
| QA de interfaz                           | VS Code, con el agente `sdd-qa` y el navegador integrado         |
| Verificación, sincronización y archivado | VS Code, con los skills de OpenSpec                              |

En Paseo, usa un workspace sobre el worktree de trabajo y el proveedor Copilot en
modo "Agent", nunca "Allow All". El arnés no incluye configuración de Paseo.

## Política de secretos en los agentes

Los agentes que escriben código o pruebas ya llevan la política del escáner de
secretos, para que el riesgo no aparezca en lugar de detectarse al confirmar o subir:

- `sdd-tester` y `sdd-programador` (sección «Secretos y valores sensibles»): no escriben
  credenciales ni cadenas con forma de credencial, usan valores inequívocamente falsos o
  arman el valor por partes en tiempo de ejecución, leen los secretos del entorno y,
  si el escáner bloquea, quitan el valor sin `--no-verify` ni excepciones.
- `sdd-revisor`: comprueba que el diff no agregue valores con forma de credencial.
- El escáner (`gitleaks` en `pre-commit` y `pre-push`, y el pipeline del proyecto) sigue
  siendo la red obligatoria: las instrucciones reducen los falsos positivos y los
  bloqueos, no sustituyen la comprobación.
- **La dependencia del escáner la resuelve el arnés, no cada persona.** `setup.mjs`
  comprueba al terminar que haya `gitleaks` o Docker y lo informa («Escáner de
  secretos»); si falta, la skill de setup pregunta antes de actuar. Con la autorización de
  la persona, `setup.mjs --install-scanner` instala `gitleaks` con `winget` o `scoop`
  (Windows) o `brew` (macOS y Linux); sin gestor disponible indica la instalación manual o
  Docker (y si Docker está instalado pero detenido, que lo inicie). `node
skills/sdd-loop-setup/scanner.mjs check` repite el diagnóstico.
- **Un `gitleaks` recién instalado no está en el `PATH` de las terminales ya abiertas**
  (ni del IDE): el instalador solo actualiza las nuevas. El escáner de este repositorio lo
  busca además en las rutas habituales (carpeta de enlaces y de paquetes de winget, scoop,
  chocolatey, brew, `~/go/bin`) y lo ejecuta por su ruta; antes avisaba «no se escaneó»
  aunque estuviera instalado. Khatu-X aplica la misma búsqueda en su propio escáner
  (`scripts/commit-guard/find-gitleaks.mjs`).
- **Hooks de secretos en el proyecto.** El setup copia el escáner a
  `scripts/commit-guard/` y, si el proyecto no tiene otro sistema de hooks, sus
  `pre-commit` y `pre-push` a `.githooks/` (más `.githooks/* text eol=lf` en
  `.gitattributes`). Activarlos cambia la configuración de git del repositorio, así que
  solo ocurre con la autorización de la persona: `setup.mjs --apply --enable-hooks`
  (o `git config core.hooksPath .githooks`, que cada persona que clone ejecuta una vez).
  Si el proyecto ya usa husky, otro `core.hooksPath` o hooks nativos, no se tocan: el
  setup informa si ya escanean secretos o qué línea agregar
  (`node scripts/commit-guard/commit-scan.mjs staged` y `… push "$1"`).
- **Entorno de la sesión del modelo.** La sesión puede ejecutar `node` y leer su
  entorno, y lo que lee llega al proveedor del modelo. El controlador la lanza sin las
  variables con forma de secreto (tramos `TOKEN`, `SECRET`, `PASSWORD`, `CREDENTIALS`,
  `AUTH`, o pares como `API_KEY` y `ACCESS_KEY`), salvo las de autenticación de Copilot
  (`GITHUB_TOKEN`, `GH_TOKEN`, `COPILOT_GITHUB_TOKEN`) y las que el proyecto liste en
  `sessionEnv` porque sus pruebas las necesitan. Lista solo lo imprescindible.
- **Anonimización del registro y la evidencia.** Además de los secretos, el registro de
  corridas, la evidencia y el informe de auditoría reemplazan el usuario de las rutas
  (`C:\Users\<usuario>`, `/home/<usuario>`), los correos (`<correo>`) y las IP privadas
  (`<ip>`): se comparten en merge requests y chats.
- **Vulnerabilidades de dependencias.** Con `checks.audit` en `.sdd/config.json`,
  `check.mjs full` audita las dependencias en la tarea de cierre (por ejemplo
  `npm audit --audit-level high` o `yarn npm audit --severity high`). No va en los hooks:
  necesita red y, a veces, el registro privado del proyecto.
- **Al planificar.** La proposal y las tareas no llevan credenciales, valores reales de
  configuración (`${VAR}`), datos personales ni URLs internas con credenciales
  (orquestador, sección «Confidencialidad al planificar», y esquema `sdd-lite`).

## Límites conocidos

- Las pruebas del propio arnés (`scripts/**/*.test.mjs`) no se versionan en este
  repositorio: sus valores de prueba simulan credenciales para comprobar la
  redacción, y los escáneres de secretos las marcan como vulnerabilidad. La última
  versión con pruebas es el commit `8e97cb92` de `testing`; al restaurarlas, los
  valores con forma de credencial deben armarse por partes en tiempo de ejecución
  y comprobarse con un escáner de secretos antes de publicarlas.

- En Windows la línea de comandos tiene un límite de longitud: una rama con varios
  cientos de archivos cambiados puede exceder el comando de formato, lint o pruebas.
- El chequeo `full` limita formato, lint y pruebas a lo cambiado en la rama; si la base
  del proyecto ya incumple alguno, el cierre no lo corrige.
- El lint y la comprobación de tipos pueden tardar varios minutos en frío.
- `check.mjs full` aproxima el pipeline remoto del proyecto; no lo garantiza.
- Las políticas de exclusión de contenido de la organización pueden impedir que un
  agente lea archivos locales, como el de entorno. El loop no las evade: la
  preparación del worktree la hace la persona.
- Plataformas: Windows está verificado con vueltas reales; Linux, en parte (pruebas de
  tooling y entradas de solo lectura); macOS no está verificado. Las herramientas de
  cada proyecto (adaptador de QA, instalador) tienen su propia verificación.
- Copilot CLI imprime `unknown field ignored: argument-hint` al cargar los perfiles
  `sdd-orquestador` y `sdd-qa`. Es un campo de los perfiles de VS Code (el texto de
  ayuda del chat) que la CLI no usa; el aviso es inofensivo y no cambia ninguna vuelta.
  Los perfiles lo conservan por VS Code; quien use solo la CLI puede quitarlo.
