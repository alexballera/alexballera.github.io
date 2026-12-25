---
name: audit-agent-loop
description: >
  Audita una tarea del loop SDD + TDD o el cambio completo: qué hizo cada vuelta, en
  qué orden, cuántos créditos gastó cada agente, por qué fallaron las vueltas
  rechazadas y si hubo anomalías (fases fuera de orden, orquestador que editó código).
  Usar cuando la persona diga: "audita el loop", "audit agent loop", "cuánto costó la
  tarea 2.1", "cuánto costó el cambio", "por qué se gastaron tantos créditos", "qué
  hizo el loop en esta tarea", "audita antes de la QA", "audita después de la QA",
  "muéstrame el informe del loop", o pida entender el gasto o los fallos de una corrida
  del loop.
---

# audit-agent-loop

Genera el informe de una tarea del loop, o del cambio completo, con
`scripts/agent-loop/audit.mjs` y, si el cliente lo permite, lo completa con el consumo
de las sesiones del período. El script calcula; este skill lo ejecuta, lo presenta y
no lo reinterpreta.

El loop ya imprime el informe del cambio al terminar (antes de la QA de interfaz) y
`sdd-qa` lo muestra al cerrar. Usa este skill cuando la persona lo pida antes o después
de la QA, sobre todo si hizo la QA por su cuenta y registró la evidencia en
`loop/qa.md`: el informe del cambio indica si esa evidencia existe y cuándo cambió.
Al mostrarlo, pega la salida literal del comando en un bloque de código, sin
reformular ni resumir.

## Entradas

- El cambio OpenSpec (`<cambio>`) y, para el detalle de una tarea, su identificador
  (`<id>`, por ejemplo `2.1`). Sin identificador, el informe es del cambio completo.
  Si no está claro cuál de los dos quiere la persona, pregúntalo: no lo deduzcas de la
  rama.
- Para un cambio archivado, la ruta de su carpeta (`--change-dir <ruta>`).

## Pasos

1. Ejecuta desde la raíz del repositorio y lee la salida JSON:

   ```bash
   node scripts/agent-loop/audit.mjs --change <cambio> --task <id> --json
   ```

   Para un cambio archivado:

   ```bash
   node scripts/agent-loop/audit.mjs --change-dir <ruta> --task <id> --json
   ```

   Para el cambio completo, el mismo comando sin `--task`: una fila por tarea con su
   estado, créditos, revisión exigida, veredicto y anomalías; las tareas sin vueltas
   figuran como "sin registro del loop".

   Si el comando falla, muestra su mensaje (tarea sin registros, cambio sin
   `loop/run-log.jsonl`) y detente: no inventes un informe.

2. Presenta el informe en español neutro: vueltas con su estado, créditos totales y
   por agente, fases con su orden y fecha, veredicto del revisor, si la revisión
   independiente era exigida y por qué (escalador, cierre o esquema `spec-driven`) o que
   no se exigía, denegaciones, motivos y comprobación de las vueltas fallidas, créditos
   de las vueltas fallidas y anomalías. Una tarea con revisión exigida que aparece
   completada sin veredicto es una anomalía; una tarea sin marca en `sdd-lite` sin
   fase de revisión es lo esperado, no una omisión. Para leer el informe en texto,
   ejecuta el mismo comando sin `--json`.

3. Si el cliente ofrece historial de sesiones (por ejemplo `session_store_sql` en
   Copilot CLI), completa el informe con el consumo de las sesiones del período de la
   tarea: desde la primera `fecha` de sus vueltas hasta el último commit de la fase
   `confirmacion`. Consulta solo metadatos de consumo (identificador, agente, modelo,
   créditos o tokens, número de turnos, fechas), con filtros por período, y rotula cada
   dato con su fuente. Así se atribuye el gasto de los chats que no son vueltas del
   loop, como la supervisión desde un chat.

   Si el cliente no ofrece historial, presenta solo el informe del script e indica que
   no pudo completarlo con el historial de sesiones.

## Reglas

- Indica la fuente de cada dato: registro del loop (`loop/run-log.jsonl`), evidencia
  (`loop/evidence.json`), git o historial de sesiones del cliente.
- No estimes lo que no esté: una vuelta manual no tiene créditos ni traza; dilo.
- No leas el contenido de las conversaciones, solo metadatos de consumo.
- No envíes datos a servicios de terceros ni públicos.
- No guardes el informe en el repositorio ni en los archivos del cambio; es de
  lectura. Si la persona quiere conservarlo, que lo copie ella.
- La confirmación se asocia a la tarea por ventana de tiempo (el asunto del commit no
  lleva el identificador de la tarea): es una aproximación y no cambia veredictos.
- La traza no ve las ediciones hechas con comandos de terminal (`node -e`,
  redirecciones).
- La revisión de cierre se registra en la última tarea del cambio (`sdd-lite`):
  audita esa tarea para ver su veredicto sobre el diff completo; en las demás no
  aparece. El script informa una tarea por vez con `--task`, o el resumen de todas con
  una fila por tarea sin `--task`.
- El carril directo no deja registro del loop (no hay `loop/run-log.jsonl` ni
  evidencia): para ese trabajo solo se puede consultar el historial de sesiones del
  cliente, con las mismas reglas de arriba, y el script no aplica.
