# Arnés y loop engineering

Visión conceptual del loop SDD + TDD. Explica qué piezas lo forman y por qué están
separadas así. Para ejecutarlo y para saber qué debe aportar un proyecto, ver la
[guía operativa](./README.md).

![Arnés y loop engineering](./assets/arnes-y-loop.png)

Resumen del plugin para presentarlo (qué resuelve, requisitos, qué incluye, seguridad,
instalación y carriles):

![Plugin sdd-tdd-loop](./assets/plugin-sdd-tdd-loop.png)

## Conceptos

- **Arnés:** todo lo que rodea al modelo y lo mantiene acotado: perfiles de agente,
  instrucciones del proyecto, permisos por lista, hook de cierre, scripts de
  verificación y memoria en archivos. El modelo decide; el arnés limita y comprueba.
- **Loop engineering:** diseñar el ciclo que repite el trabajo: qué hace cada rol,
  en qué orden, con qué evidencia se avanza, cuándo se detiene y cuánto puede gastar.
- **Alcance:** el loop solo implementa y solo sirve al carril documentado: el carril
  directo lo hace el agente en línea y no entra. La propuesta (con requisitos y
  decisiones), las tareas y su aprobación son interactivos y de la persona: ocurren
  antes, en la [planificación previa](#planificación-previa-al-loop).
- **Agnóstico del proyecto:** el arnés no contiene reglas, rutas ni comandos de ningún
  proyecto. Lo propio de cada uno (comandos de chequeo, ramas de entorno, rutas
  restringidas, entorno y QA) se declara en `.sdd/config.json`; los escaladores y las
  reglas de ingeniería, en las instrucciones del proyecto. La
  [guía operativa](./README.md#qué-necesita-un-proyecto) lista todo lo que hay que aportar.

## Qué cambia respecto del modelo de la clase

El loop parte del esquema visto en clase (persona, orquestador, programadores,
sensores, revisor, memoria e investigador). Estas son las diferencias:

| Clase                        | Este arnés                                                                                                                                                                                                                       |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Persona escribe la spec      | La persona describe la necesidad en lenguaje natural; `sdd-orquestador` propone el carril y, en el documentado, genera los dos archivos del esquema `sdd-lite` (`proposal` y `tasks`) que la persona aprueba, en un ida y vuelta |
| Programadores A y B          | Roles secuenciales con prueba primero: autor de pruebas, luego programador                                                                                                                                                       |
| Sensores (`npm run check`)   | Dos compuertas por programa: rojo y verde, más el hook de cierre                                                                                                                                                                 |
| Memoria `features.json`      | El cambio OpenSpec: `tasks.md` y la carpeta local `loop/`                                                                                                                                                                        |
| Orquestador que se declara   | Controlador `loop.mjs` que audita cada vuelta sin confiar en el orquestador                                                                                                                                                      |
| Investigador dentro del loop | Un investigador de solo lectura es opcional y propio del proyecto, y solo interactivo; el loop deshabilita MCP                                                                                                                   |

## Roles

| Pieza                       | Tipo             | Modelo            | Función                                                                                                                                                |
| --------------------------- | ---------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Persona                     | Humana           | —                 | Inicia el flujo: describe la necesidad, confirma el carril, aprueba la proposal y las tareas, lanza el loop y consulta al auditor                      |
| `loop.mjs`                  | Script           | Sin modelo        | Relanza una sesión por tarea, aplica topes y audita cada vuelta                                                                                        |
| `sdd-orquestador`           | Agente           | Claude Sonnet 5.5 | Planifica con OpenSpec junto a la persona en el chat; también ejecuta la vuelta manual                                                                 |
| `sdd-loop`                  | Agente           | Claude Haiku 5.5  | Perfil liviano de cada vuelta automática (encabezado más `PROMPT.md`): toma la primera tarea pendiente, delega cada fase y registra la evidencia       |
| `sdd-tester`                | Agente           | Claude Sonnet 5.5 | Fase roja: pruebas desde los escenarios del cambio                                                                                                     |
| Sensor rojo (`tdd.mjs red`) | Script           | Sin modelo        | Exige que las pruebas fallen por su aserción y registra el rojo                                                                                        |
| `sdd-programador`           | Agente           | Claude Haiku 5.5  | Fase verde: implementación mínima, sin tocar las pruebas                                                                                               |
| Sensor verde                | Script           | Sin modelo        | `tdd.mjs green` y `guard`, `check.mjs task` y hook `stop-gate`                                                                                         |
| `sdd-revisor`               | Agente           | GPT 6.2 Sol       | Revisa contra requisitos y reglas del proyecto una vez al cierre sobre el diff completo y, por tarea, solo en las que tocan un escalador; solo lectura |
| Confirmación                | Git              | Sin modelo        | Una confirmación por tarea con el formato de trazabilidad                                                                                              |
| Memoria                     | Archivos locales | Sin modelo        | `tasks.md`, `loop/run-log.jsonl`, `loop/evidence.json`                                                                                                 |
| `sdd-qa`                    | Agente           | Claude Sonnet 5.5 | Fuera del loop: QA de interfaz; produce evidencia, no aprueba                                                                                          |
| `audit-agent-loop`          | Skill            | El del cliente    | Fuera del loop: ejecuta `audit.mjs` y presenta el informe de una tarea o del cambio completo; solo lectura                                             |

Los modelos de frontera se reservan para planificar y auditar; la ejecución iterativa
usa modelos más económicos. Los sensores son scripts y no consumen modelo. Los
perfiles viven en `.github/agents/` del proyecto (más `.cursor/agents/` y `.claude/agents/`
si instalaste esos clientes) y la skill de auditoría en `.agents/skills/audit-agent-loop/`;
el plugin guarda sus originales en `templates/`.

## Planificación previa al loop

Antes de lanzar el loop, la persona y `sdd-orquestador` trabajan en un ciclo de ida y
vuelta, en un chat interactivo (VS Code) y mediante los skills de OpenSpec. En la
infografía es el par de flechas entre **Persona** y **Orquestador**. El loop no
participa: solo arranca cuando este ciclo termina con la aprobación de la persona.

0. **Clasificación.** Antes de implementar, `sdd-orquestador` hace una única pregunta
   de apertura: propone el carril con su motivo y los escaladores detectados, y la
   persona lo confirma o lo cambia (también puede pedir otra metodología o una
   explicación). Los criterios de cada carril y los escaladores los definen las
   instrucciones del proyecto; sin ellos, el perfil aplica los suyos. En el carril
   **directo** el agente trabaja en línea y no sigue los pasos de abajo ni el loop. Los
   pasos siguientes son el carril **documentado**.
1. **Ida: la especificación.** La persona describe la necesidad en lenguaje natural,
   con texto libre o con las plantillas de intake del proyecto, si las hay, y la clave
   de seguimiento si el proyecto la usa.
2. **Aclaración.** `sdd-orquestador` hace en una sola tanda solo las preguntas
   bloqueantes (máximo cinco) y registra lo desconocido como supuesto o pregunta
   abierta. Si hace falta, explora el problema con `openspec-explore`.
3. **Vuelta: los dos archivos.** `sdd-orquestador` crea el cambio con
   `openspec new change <nombre>` (el esquema predeterminado es `sdd-lite`) y escribe
   `proposal.md` (objetivo, alcance, specs con las palabras textuales de la persona y,
   solo si hay escalador, decisiones) y `tasks.md` (tareas y registro).
4. **Revisión.** La persona revisa los dos archivos. Si hay observaciones o cambia la
   necesidad, `sdd-orquestador` los revisa con `openspec-update-change`, que mantiene
   la coherencia entre ellos y solo escribe lo que la persona confirma, y vuelve a
   presentarlos. El ciclo se repite hasta que la persona aprueba el alcance, los
   requisitos, las decisiones (si las hay) y las tareas.
5. **Aprobación y lanzamiento.** La aprobación es siempre humana: que los archivos
   existan no equivale a aprobarlos. Con el cambio aprobado y sin artefactos faltantes,
   la persona lanza `node scripts/agent-loop/loop.mjs --change <cambio>` desde la
   terminal, o pide una vuelta manual al propio `sdd-orquestador`.

Durante el loop los archivos del cambio no se modifican. Si una tarea es ambigua,
contradice la proposal o excede los requisitos, el orquestador registra el bloqueo y la
corrida se detiene: la persona vuelve a este ciclo, actualiza el cambio y relanza.

Por costo, conviene abrir un chat por fase y cambiar de chat al pasar de la
planificación a la implementación. Para planificaciones complejas se puede elegir
Claude Opus 5.5 en el selector del chat.

## Una vuelta

1. `sdd-loop` (el perfil liviano del orquestador para la vuelta automática; en la vuelta manual, `sdd-orquestador`) toma la primera tarea pendiente de `tasks.md`.
2. `sdd-tester` escribe las pruebas. El **sensor rojo** comprueba que fallan por
   su aserción. Una tarea marcada `(exento TDD: <motivo>)` omite este paso.
3. `sdd-programador` implementa lo mínimo. El **sensor verde** ejecuta las pruebas
   registradas, verifica que no cambiaron ni se tocaron rutas restringidas y corre
   `check.mjs task`. Si falla, los errores vuelven al programador.
4. `sdd-revisor` actúa solo en las tareas con la marca
   `(revisión independiente: <motivo>)`, es decir las que tocan un escalador, y en la
   última, al cierre, sobre el diff completo del cambio. Compara con los requisitos y
   las reglas del proyecto. Solo los
   incumplimientos dan `observaciones` y vuelven al orquestador; los riesgos fuera de
   los requisitos se guardan como notas y no bloquean. Con otros esquemas
   (`spec-driven`) revisa cada tarea.
5. Con el veredicto `aprobado` (cuando la tarea lo exige), el orquestador marca la tarea y crea una sola
   confirmación. Después `loop.mjs` audita la vuelta por programa.
6. Cuando no quedan tareas, se ejecuta `check.mjs full`. Si el cambio tiene interfaz,
   sigue la etapa de `sdd-qa`.

Quien implementa no aprueba su trabajo, el revisor no edita y el orquestador no
escribe código ni pruebas: delega. Una tarea sin marca de revisión termina con las
compuertas de rojo, verde y chequeo; la revisión del cierre cubre el cambio completo.

## Por qué las compuertas van entre las fases

El sensor no es un agente más de la cadena: es una compuerta que se evalúa dos veces
por vuelta. El rojo impide que el programador parta de pruebas que ya pasan o que no
prueban nada; el verde impide que el revisor reciba código que no pasa los chequeos o
que debilitó las pruebas. Por eso el esquema los muestra como nodos separados
entre las fases y no como un bloque único.

## Guardas

- Sesiones con permisos por lista y sin servidores MCP. No publica, etiqueta, fusiona
  ni crea merge requests.
- Rutas restringidas que el loop no confirma: manifiestos y bloqueos de dependencias,
  archivos de entorno, `openspec/`, `specs/`, `.github/`, `.sdd/`, `scripts/agent-loop/`,
  la configuración de lint, formato, tipos y pruebas, y las que el proyecto añada con
  `restrictedPaths`.
- Una tarea no exenta no se cierra sin la evidencia del verde posterior a su rojo.
- Si una tarea es ambigua, contradice la proposal o excede los requisitos, el
  orquestador registra el bloqueo y la corrida se detiene para que decida la persona.
- Topes por defecto: 10 vueltas, 300 créditos por vuelta, 1000 créditos por corrida,
  2 vueltas seguidas sin avance y 30 minutos por vuelta (90 como mínimo en la de cierre).
- La sesión del modelo y los chequeos que lanza el controlador (comando del entorno,
  chequeo de tarea y completo) reciben el entorno sin variables con forma de secreto;
  los chequeos, tampoco la autenticación de Copilot. El filtro es por nombre: reduce la
  exposición, no la garantiza. El registro y la evidencia se anonimizan (secretos,
  usuario de las rutas, correos e IP privadas).
- Las vueltas no pueden confirmar cambios en el escáner de secretos ni en sus hooks
  (`.gitleaks.toml`, `.husky/`, `.githooks/`, `scripts/commit-guard/`) ni en `.yarn/`.
- Los hooks `pre-commit` y `pre-push` escanean secretos con gitleaks o Docker (los del
  proyecto, o los de `.githooks/` que instala el setup).

## Estados finales

`completado` y `sin_trabajo` terminan bien. `error`, `bloqueado`, `estancado`,
`agotado` y `creditos_agotados` detienen la corrida con trabajo pendiente; se puede
relanzar y continúa desde la primera tarea pendiente. Detalle y códigos de salida en
la [guía operativa](./README.md#estados).

## Memoria y auditoría

La memoria del loop es el propio cambio OpenSpec: `tasks.md` guarda el progreso y
`loop/` guarda el registro de corridas, la evidencia y el informe de QA. Son
archivos locales que no se versionan, y lo que guardan se anonimiza.

El loop imprime el informe de auditoría del cambio al terminar, antes de la QA de
interfaz; `sdd-qa` lo muestra al empezar y al cerrar, junto con sus resultados, y si la
persona hace la QA por su cuenta puede pedirlo de nuevo, ya con la evidencia de
`loop/qa.md`, con `node scripts/agent-loop/audit.mjs --change <cambio>` o con el skill
`audit-agent-loop` (por ejemplo, "audita el loop" o "cuánto costó la tarea 2.1"). El
skill ejecuta `audit.mjs`, que solo lee el registro de corridas, la evidencia, los
archivos del cambio y git. Para una tarea presenta qué hizo cada vuelta, en qué orden,
los créditos por agente, los motivos de las vueltas rechazadas y las anomalías; sin
indicar tarea, resume el cambio completo con una fila por tarea, el total de
créditos y si hay evidencia de QA. Si el cliente ofrece historial de sesiones, lo
completa con el consumo de los chats de supervisión. No escribe en el repositorio.

## Archivos de esta carpeta

| Archivo                                                              | Contenido                                                                                |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| [README.md](./README.md)                                             | Guía operativa: qué necesita un proyecto, comandos, topes, estados, registro y auditoría |
| [assets/arnes-y-loop.png](./assets/arnes-y-loop.png)                 | Infografía 1920×1080                                                                     |
| [assets/arnes-y-loop.html](./assets/arnes-y-loop.html)               | Fuente de la infografía: un SVG generado por script, editable                            |
| [assets/plugin-sdd-tdd-loop.png](./assets/plugin-sdd-tdd-loop.png)   | Infografía de presentación del plugin, 1920×1080                                         |
| [assets/plugin-sdd-tdd-loop.html](./assets/plugin-sdd-tdd-loop.html) | Fuente de la infografía del plugin                                                       |

Para regenerar una imagen tras editar su HTML (Windows, con Edge instalado; cambia el
nombre en las dos rutas para la del plugin):

```powershell
& "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 --window-size=1920,1080 --screenshot="$PWD\docs\assets\arnes-y-loop.png" "file:///$($PWD -replace '\\','/')/docs/assets/arnes-y-loop.html"
```

Si cambian los agentes, los modelos o los topes, actualiza el HTML, la imagen y este
documento junto con la guía operativa. Si cambian los requisitos, el contenido, la
instalación o los controles de seguridad, actualiza también la infografía del plugin.
