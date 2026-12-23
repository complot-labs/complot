# Words

How Complot writes, in English and in Spanish, and the words each coding tool uses. The rules are
held by a test (`src/shared/words-guard.test.ts`); the tool vocabulary lives in one module
(`src/shared/wording.ts`).

## 1. Rules of writing

1. **Sentence case.** A line starts with a capital; nothing else is capitalized except proper
   names (Complot, Code, Agents, Settings, the tools, Windows, Git, GitHub) and acronyms. No ALL
   CAPS, no Title Case.
2. **No final period** on a label, a button, a tooltip or any line that is one sentence. Two
   sentences keep both periods. A line that ends with "…" is still working ("Creating
   worktree…"), and nothing else ends with it: a command that asks for more before it acts
   ("Rename", "Commit", "Import from a file") takes no dots, what it opens says the rest. The
   guard fails three dots on a line that does not start with what is being done.
3. **A number and its unit are a space apart**, the same everywhere: `5 h`, `2 min`, `0.4 s`,
   `1 min 12 s`, `100 %`, `12 MB`. Changing numbers use tabular figures.
4. **No identifiers on screen.** Whatever a tool reports as an id (`xhigh`, `seven_day_deep`,
   `workspace-write`, `browser_open`) is drawn as words by `wording.ts`.
5. **Each tool keeps its own vocabulary** (section 2). The names are written properly and never
   merged, renamed across tools or translated.
6. **Less.** A name has at most four words (five in Spanish). A row has at most one grey line. A
   menu item is an icon and one short label. No introductions. An empty state is one line and at
   most one action.
7. **A piece after a middle dot** continues in lowercase when it continues the statement
   ("62 % · resets 3:45 pm"); a new statement keeps its capital ("The message was not sent ·
   Connection lost").
8. **Errors** say what failed and what to do, without apology and without an exclamation mark.
9. **One word per concept.** Allow / Deny for a request; Stop / Stopped for a turn the person
   ended, Failed for one that broke; Check again for looking at the tools again; Delete for what
   cannot come back, Remove for taking something off a list.
10. **Nothing is said twice.** A row is not named like its card or its page; a reason that only
    repeats the status, or a target that only repeats the action, is not drawn. A settled
    question reads "Answered · Which color? · Blue": the question and the answer, never the
    tool's name for the request ("A question").
11. **A time of day is written one way**, by `clockTime()` in `src/shared/i18n.ts`: as the
    language writes it, the halves of the day in small letters ("3:45 pm", "15:45"). One moment
    is written once on a screen: beside a notice that says "resets 6:00 am" the offer is
    "Continue then", and the scheduled line writes that same moment ("Continuing at 6:00 am"),
    not the minute of grace after it. In Spanish a moment after a verb takes its article from
    `aLaHora()`: "se restablece a las 6:00", "el miércoles a la 1:00", "el 12 de marzo a las 15:45".
    A day in a sentence is written whole, in both languages ("resets Tuesday 1:53 am", "se
    restablece el martes a la 1:53"): "el mar" reads as the sea.
12. **A command does not end in three dots.** Three dots mean work still going on ("Pushing…");
    the guard's `dotsOnACommand()` holds it. The tray's menu names what it ends: "Quit Complot".
13. **A count names what it counts.** The chief's tile counts the rows of the list it opens,
    things that wait for the person, and says so: "2 things need you" / "2 cosas pendientes"
    (the tile's line is short: "2 cosas requieren atención" was cut), never "2 need you", which
    reads as agents. The roster's "Needs you" holds the
    agents those things belong to (`waitsByAgent()` in `src/renderer/features/agents/model.ts`),
    so a number and a group under it never disagree.
14. **What an agent does by itself is one idea said two ways.** Its card is "On its own"; the
    card's one Add asks "At a time" or "When something happens" and then only what that one
    needs. Each row reads as the person would say it: "Every day at 9:00 am · next tomorrow",
    "When it changes · Every second · Checked 3 s ago". The card never sets routines, watches
    and a schedule side by side as three things to learn. A limit is the person's choice and is
    off until set: the form says "No limit: every change is told".

A table of visible text is a `defineStrings({ en, es })` in a file named `strings.ts`; the guard
walks every one of them and every row of the settings schema, and fails on a lowercase start, a
final period on one sentence, two sentences that drop the last period, an all-caps word, an identifier, a Title Case run, a missing Spanish entry, a name
that is too long, an entry it cannot sample or a row named like its card. Its allow-lists (proper
names, acronyms, fragments that continue a line, typed examples) are in
`src/shared/words-guard.ts` and at the top of the test.

## 2. The tools' own words

`presentControls()` in `wording.ts` is the one place where what a driver reports becomes what the
screen says; the host calls it once, in `src/host/sessions/engine/providers.ts`. A control's name is
the app's word in the interface language, each tool's control named as that tool names it
("Effort" / "Esfuerzo" for Claude Code, "Reasoning effort" / "Esfuerzo de razonamiento" for Codex,
"Model" / "Modelo" for all): the driver writes it from its `strings.ts`. The values in it are the
tool's own words and stay as the tool writes them, in every language. Labels were
checked against each installed tool's `--help` text and the interface text in its installed files.
No session was started to read them.

### Claude Code (checked on 2.1.337)

| Control | Id | Label | Checked against |
|---|---|---|---|
| Permission mode | `manual` (`default` in older versions) | Manual | `--permission-mode` choices in `--help`; the mode's title in the installed files |
| | `acceptEdits` | Accept edits | same |
| | `plan` | Plan | same |
| | `auto` | Auto | same |
| | `dontAsk` | Don't ask | same (written "Don't Ask" there; sentence case here) |
| | `bypassPermissions` | Bypass permissions | same (written "Bypass Permissions" there) |
| Effort | `low` `medium` `high` `max` | Low, Medium, High, Max | `--effort` choices in `--help` |
| | `xhigh` | Extra high | the tool gives the id only; the words are the app's |
| Plan (2.1.347) | `pro`, `team`, `enterprise` | Claude Pro, Claude Team, Claude Enterprise | `subscriptionType` in `auth status --json`; the names of claude.com/pricing |
| | `max` with `planTier` `max_5x` / `max_20x` | Claude Max / Claude Ultra | `planTier` tells the 100- and 200-dollar plans apart (`auth status --text` says "Claude Ultra account"); `max` without it names no plan |

### Codex (checked on 0.172.0)

| Control | Id | Label | Checked against |
|---|---|---|---|
| Approval policy | `untrusted` | Untrusted | its app-server protocol (`AskForApproval`); `--help` no longer lists it |
| | `on-request` | On request | `--ask-for-approval` choices in `--help` |
| | `never` | Never | same |
| Sandbox | `read-only` | Read only | `--sandbox` choices in `--help`; "Read Only" in the installed files |
| | `workspace-write` | Workspace write | `--help` |
| | `danger-full-access` | Full access | `--help`; "Full Access" in the installed files |
| Reasoning effort | as reported | Low, Medium, High, Extra high | reported by the tool per model |
| Reasoning effort (0.179.0) | `persistent` | Persistent | a mode, not a level: the tool's name for it in its interface ("Persistent", `/persistent`), reported per model in `model/list`; drawn as a row under the levels with the tool's own sign for it (∞), never as a stop |
| Plan (0.177.4) | `free`, `plus`, `prolite`, `pro`, `promax`, `team`, `business`… | Free, Plus, Pro 100, Pro 200, Pro 500, Business, Enterprise… | the labels of its status screen for each id of its account protocol (`business` is shown as Enterprise, `team` as Business); `unknown` names no plan, any other id is drawn as words |
| Plan window | a 28 to 31 day window | Monthly credits | the tool counts that window in credits, not in messages |

### Grok (checked on 1.0.96)

| Control | Id | Label | Checked against |
|---|---|---|---|
| Permission mode | `ask` | Ask | the mode names in its settings text (they are not reported over its agent protocol) |
| | `auto` | Auto-review | same |
| | `always-approve` | Always approve | same; `--permission-mode` values beyond these three are aliases and are not offered |
| Reasoning effort | as reported | Low, Medium, High, Extra high | the tool's label "Reasoning Effort" and its levels, in sentence case |
| Plan window (1.0.112) | `USAGE_PERIOD_TYPE_WEEKLY`, `…_MONTHLY` | Weekly, Monthly ("Weekly limit" in a sentence) | the row names of its usage screen, "Weekly limit" and "Monthly limit" |
| Plan (1.0.112) | its own words | as given (X Premium, SuperGrok…) | `subscription_tier_display` of its settings, already the maker's name; never renamed |

### Antigravity (checked on 1.4.4)

| Control | Id | Label | Checked against |
|---|---|---|---|
| Mode | `request-review` | Request review | "Request Review" in the installed files |
| | `accept-edits` | Accept edits | `--mode` choices in `--help` |
| | `auto` | Auto | same |
| | `plan` | Plan | same |
| | `dangerously-skip-permissions` | Dangerously skip permissions | the flag of that name in `--help` |
| Effort | as listed | Low, Medium, High, Extra high, Max | the level in each model's name in `agy models`; a level is offered only for a model that lists it (none lists Max on 1.4.4) |
| Plan (1.5.31) | — | none | neither `agy login --status` nor `agy usage --json` names the plan |

### OpenCode (checked on 1.19.0, 1.19.6 and 2.5.1)

| Control | Id | Label | Checked against |
|---|---|---|---|
| Agent | `build`, `plan` | Build, Plan | the agents it lists (`agent list` on 1, `debug agents` on 2, which names them itself) |
| Model | the id it lists | `name` of `models --verbose` on 1 (Big Pickle); on 2 the name its session's model option gives ("OpenCode / Muse Ember 1.1 Free", after the provider), the id written properly until a session named it | `models --verbose` on 1; `models` on 2 lists ids alone (2.5.1) |
| Variant | as reported | as reported, in sentence case | the model's own variants (on 2 only from a session, after the model is chosen) |
| Permissions | — | Ask first, As configured, Free | the app's words over the tool's `edit`, `bash` (2 calls it `shell`) and `external_directory` permissions |
| Model group | the provider id | OpenCode, Anthropic, OpenAI… | the provider names it lists |

### Cursor (checked on 2026.09.02-c22c1a3)

| Control | Id | Label | Checked against |
|---|---|---|---|
| Model | as listed | as listed | `agent models` (an id and a name per line) |
| Mode | `agent`, `plan`, `ask` | Agent, Plan, Ask | the mode names of its agent protocol |
| Permissions | `ask` | Ask first | the app's words for its default, which asks |
| | `force` | Run everything | `--force` in `--help` ("Run Everything") |
| Plan (2026.12.14) | — | none | `agent status --format json` names the person and the team, not the plan |

Model names are proper names and are drawn as the tool gives them, from each tool's own list:
Claude Code's `displayName` at start, Codex's `displayName` in `model/list`, Grok's `name` in a
session's `availableModels`, the name `agy models` and `agent models` print after the id,
OpenCode's as above. The id is only what is sent back to the tool. A model the tool names only by
its id, or in small letters, is written properly by `modelNameFromId()` in `wording.ts`: capitals
for words, acronyms and makers' spellings (GPT, GLM, VL, DeepSeek, MiMo), every number and date
kept exactly (`muse-ember-1.1-free` → "Muse Ember 1.1 Free", `claude-haiku-4-5-20251001` →
"Claude Haiku 4.5 20251001"). The line under a turn uses the name the tool's list gave the model
that answered (`TurnSummary.modelName`).

### The glyph of a value

A menu row is a glyph and one short label. The label is the tool's word; the glyph is the app's
and says what the value does, read from the same module (`valueGlyphs()` in `wording.ts`). The
control in the pill shows the glyph of its current value, and so does the default of that control
in Settings.

| What the value does to asking | Glyph | Values |
|---|---|---|
| Asks before it acts | hand | Claude Code: Manual · Codex: Untrusted · Grok: Ask · Antigravity: Request review · OpenCode: Ask first · Cursor: Ask first |
| Edits files without asking | pencil | Claude Code: Accept edits · Antigravity: Accept edits |
| Plans and changes nothing | checklist | Claude Code: Plan · Antigravity: Plan |
| Decides by itself when to ask | sparkles | Claude Code: Auto · Codex: On request · Grok: Auto-review · Antigravity: Auto |
| Never asks | bolt | every value the tool marks as the one without limits (Bypass permissions, Never, Full access, Always approve, Dangerously skip permissions, Run everything) |

A value that is none of these has no glyph and keeps an empty place in the menu: Claude Code's
"Don't ask" (it refuses what was not allowed beforehand), the sandbox values
that keep a limit, OpenCode's "As configured". The bolt follows the tool's own mark and nothing
else: a value is never drawn as the one that stops asking unless the tool reports it as that, and
one the tool reports as that is never drawn as a careful one.

An effort level does nothing to asking, so its row is a word alone, like a model's.

### Plan windows

A limit's window is named from what the tool reports, never from its id:

| Reported | In the popover | In a sentence |
|---|---|---|
| a five-hour window | 5-hour | 5-hour limit |
| a seven-day window | Weekly | Weekly limit |
| a seven-day window for one model | Weekly · Deep | Weekly limit for Deep |
| a day, a month, a year | Daily, Monthly, Annual | Daily limit, … |
| a month counted in credits | Monthly credits | Monthly credit limit |

### Requests

A request card asks one question and offers its choices in one order, with the app's verbs for
every tool: **Allow** · **Allow for this session** (or **Always allow** followed by what it
covers) · **Deny** (or **Deny and stop** when declining ends the turn). A tool's longer sentences
for the same choices are mapped to these, not copied. Once a request is settled its line starts
with the same verb in the past tense ("Allowed for this session", "Denied and stopped",
"Permitido siempre…": `settledChoice()`); a sentence that is a tool's own is never reworded, it
follows the app's verb ("Allowed · …"). The guard fails a choice that has no past tense. In the mode control and its menu only the
value that stops asking is drawn in the warning tone, and choosing it asks first:
"Sandbox: use “Full access”?" with the button "Use “Full access”", filled in the same warning
tone. Red stays for what is lost.

## 3. Spanish

Neutral Latin American Spanish in the same sentence case. The app does not address a "tú" or an
"usted": actions are infinitives ("Buscar en la configuración", "Elegir un proyecto"), statements
are impersonal ("Se puede reintentar desde Configuración", "Requiere atención"). A message the
person sends to a tool or an agent is written the way a person writes it.

| English | Spanish | Not |
|---|---|---|
| Settings (the dialog) | Configuración | Ajustes |
| AI / Work / System (the headings of Settings' groups of pages) | IA / Trabajo / Sistema | |
| a setting | una opción | un ajuste |
| Automatic (Settings › Models, Names and messages: the first tool that can write them) | Automático | La primera herramienta que pueda |
| Add | Agregar | Añadir |
| Delete | Eliminar | Borrar |
| Remove (from a list) | Quitar | |
| Clear (a field, a list) | Borrar | |
| Clear (a terminal) | Limpiar | |
| Rename | Renombrar | Cambiar el nombre |
| Check, check again | Verificar, volver a verificar | Comprobar |
| Checks (of a pull request) | Verificaciones | Comprobaciones |
| Checks (a project's own, after a turn: Checking, 1 check failed, Checks passed, Send to agent) | Verificaciones (Verificando, 1 verificación falló, Verificaciones aprobadas, Enviar al agente) | Comprobaciones; Chequeos |
| Commit, push (the verbs) | Hacer commit, hacer push | Confirmar, empujar |
| Merge (a pull request) | Fusionar | Mezclar |
| From the project folder (the header's words for uncommitted files that only came with a thread's copy) | De la carpeta del proyecto | Cambios heredados |
| Install and continue (after a hook refused without the dependencies: it installs, then does what was pressed); Always install (in every new copy) | Instalar y continuar; Instalar siempre | Instalar y reintentar |
| Update (a tool, the app) | Actualizar | |
| 0.178.0 available (a tool's new version, in the sidebar's Updates); Update {tool} (its row's own glyph); Update all (the group's label, with more than one) | 0.178.0 disponible; Actualizar {tool}; Actualizar todo | Nueva versión: 0.178.0 |
| Press | Presionar | Pulsar |
| Add a phone (the Device tab, and a phone among the terminals), Remove | Agregar un teléfono, Quitar | Añadir un dispositivo |
| Move beside the terminals, Move to the side panel (a tab of a project's panel) | Mover junto a las terminales, Mover al panel lateral | Desacoplar, Acoplar |
| Add to the terminal (a file, lines, a screenshot, beside a project's terminals) | Agregar a la terminal | Enviar al terminal |
| the voice model (dictation's one model, never named on screen) | el modelo de voz | el modelo de habla |
| Getting voice ready (its first download, on the microphone's strip) | Preparando la voz | Descargando el modelo |
| Sounds (Settings › Voice: the microphone's cues when it starts and stops listening) | Sonidos | Efectos de sonido |
| Acts without asking (the box's foot, for a tool that cannot ask before it acts) | Actúa sin preguntar | No pide aprobación |
| computer / this computer | computadora / este equipo | ordenador |
| Manage | Administrar | Gestionar |
| Allow / Deny / Block | Permitir / Denegar / Bloquear | |
| a request | una solicitud | una petición |
| Needs you | Requiere atención (over a list of several: Requieren atención) | Te necesita |
| 2 things need you (the chief's count of what waits) | 2 cosas pendientes | 2 requieren atención |
| Waiting for you; Needs you (a terminal, in its head) | Espera respuesta | Te espera |
| Stop / Stopped | Detener / Detenido | Interrumpido |
| Fold (a panel, to its pill) | Plegar | Minimizar |
| Unread | Sin leer | No leído |
| Failed | Falló | Se detuvo por un error |
| thread | hilo | |
| Never ask can only be chosen in a thread (Settings › Models, under a tool's control: its values a new thread cannot start with; the tool's own words kept) | Never ask solo se puede elegir dentro de un hilo (several: … solo se pueden elegir …) | Never ask: solo en cada hilo |
| sub-agent; 3 sub-agents (the chip of sub-agents at work, beside the status); Main chat (the way back from one) | subagente; 3 subagentes; Chat principal | sub-agente; Hilo principal |
| Task / Result (what a sub-agent was asked / gave back) | Encargo / Resultado | Tarea (the plan's steps are tareas) |
| 12 steps (a turn's work folded into one line that opens); Show every step (Settings) | 12 pasos; Mostrar cada paso | acciones; Mostrar todos los pasos |
| Continued from OpenCode (a conversation carried over from another tool; the brief folds behind it) | Continúa desde OpenCode | Continuado de |
| Your messages (the map of the scroll at the column's left edge) | Mensajes enviados | Tus mensajes (no tú); Historial |
| Fork (a thread); a fork until its first message names it: Fork of “…” | Bifurcar; Bifurcación de «…» | |
| Earlier sessions (a tool's own sessions in a project, under `/`, continued as a thread); one without a name: Untitled session | Sesiones anteriores; Sesión sin título | Sesiones previas; Historial |
| tool / coding tool | herramienta / herramienta de código | |
| Environment (the cards at the right of a conversation: where a thread runs, its changes, who works, what runs) | Entorno | Ambiente |
| terminal | la terminal | el terminal |
| Solid / Translucent (the material; of the window) | Sólido / Translúcido; Sólida / Translúcida | Transparente |
| Background (a still glow, or one's own picture); Style: Glow / Your picture; Grain (of the glow); Show, Interactive (its two switches) | Fondo; Estilo: Resplandor / Imagen propia; Grano; Mostrar, Interactivo | Fondo de pantalla; Tu imagen |
| its light swells (a click on the background) | aviva su luz | una onda; una ola |
| a limit resets | se restablece | se reinicia |
| an app restarts | se reinicia | |
| Something failed | Algo falló | Algo ha fallado |
| video | video | vídeo |
| quotes | «…» | "…" |
| On its own (what an agent does by itself) | Por su cuenta | Automatizaciones |
| 3 of 6 (how far a plan of the chief got); To check (a result it has not read); Next in line (a task that waits for its owner or for room); Not needed (one it skipped) | 3 de 6; Por revisar; Espera su turno; No hace falta | 50 %; Pendiente de verificación; En cola |
| Give to (a task, to someone else); Add a word (to a task); Stop everything (a plan) | Pasar a; Agregar algo; Detener todo | Reasignar; Comentar; Cancelar plan |
| Started by Vera (a thread of Code an agent started); From Vera (over its message there) | Iniciado por Vera; De Vera | Creado por |
| New team (the teams that are ready to start, and the window they are in) | Nuevo equipo | Plantillas |
| Chat / Terminals (the two views of Code) | Chat / Terminales | Conversaciones; Consolas |
| New terminal; All terminals; Search terminals | Nueva terminal; Todas las terminales; Buscar terminales | Nuevo terminal |
| What are we running in Storefront? (the empty screen of Terminals) | ¿Qué ejecutamos en Storefront? | ¿Qué corremos en Storefront? |
| Install Pi (a tool that is missing, among those that are here) | Instalar Pi | Pi (no instalado) |
| Start Expo and show the phones; Phones (what a terminal serves) | Iniciar Expo y mostrar los teléfonos; Teléfonos | Lanzar Expo; Móviles |
| In control from the phone (an agent's page the person has on their phone, as the window says it) | Control desde el teléfono | Controlado remotamente |
| Phone (the page of Settings that lets one in); Connect a phone; Remove | Teléfono; Conectar un teléfono; Quitar | Móvil; Emparejar; Vincular |
| Now · Needs you · Working · Done (the first screen on the phone) | Ahora · Espera respuesta · Trabajando · Listo | Te necesita; Pendientes |
| Can’t reach Studio PC; Try again | No se llega a Studio PC; Reintentar | Sin conexión |
| Someone at the computer has the page; Another phone has the page; Taken back at the computer (an agent's browser on the phone) | Alguien tiene la página en la computadora; Otro teléfono tiene la página; Se retomó en la computadora | Bloqueada; En uso |
| Read it large / Fit the width (a terminal on the phone) | Leer en grande / Ajustar al ancho | Zoom |
| Allow it only if the phone shows this number | Permitir solo si el teléfono muestra este número | Confirma que el código coincide |
| Show the phones (the hint of Phones) | Mostrar los teléfonos | Ver móviles |
| Asleep (a terminal nothing runs in) · Resume (its tool brings its conversation back) · Start | En reposo · Reanudar · Iniciar | Dormida; Suspendida; Despertar |
| Resuming Claude Code… (a terminal on its way back with its conversation); Starting… (one that begins) | Reanudando Claude Code…; Iniciando… | Cargando; Restaurando |
| Resume when Complot opens (Settings → Terminal) | Retomar al abrir Complot | Restaurar sesiones |
| Untitled conversation; Find a conversation; Nothing to resume (the list of Resume) | Conversación sin título; Buscar una conversación; Nada para reanudar | Sin nombre |
| Hide; Show; Show all (terminals) | Ocultar; Mostrar; Mostrar todas | Minimizar; Restaurar |
| Hidden; 2 hidden terminals; The terminals are hidden | Oculta; 2 terminales ocultas; Las terminales están ocultas | Archivada; En segundo plano |
| Claude Code ended; The shell ended (over its last screen) | Claude Code terminó; La shell terminó | Proceso finalizado |
| Continue as chat / Continue in a terminal (the same conversation, in the other view) | Continuar como chat / Continuar en una terminal | Convertir en chat |
| Even out (terminals of one size again) | Igualar tamaños | Reorganizar |
| Add to the terminal; Drop to add its path | Agregar a la terminal; Soltar para agregar la ruta | |
| What are we building in Storefront? (a new thread's question, naming the chosen project) | ¿Qué construimos en Storefront? | ¿Qué estamos construyendo en Storefront? |
| Where do we start? (the question of a new thread without a project) | ¿Por dónde empezamos? | ¿En qué te ayudo? |
| At a time / When something happens | A una hora / Cuando pase algo | |
| No limit | Sin límite | Ilimitado |
| at 1:44, at 2:10 | a la 1:44, a las 2:10 (`laHora()` gives the article) | a las 1:44 |

Names that stay in English: worktree, pull request, commit, push, merge and rebase as nouns, shell,
sandbox, token, the names of the tools and of their modes.
