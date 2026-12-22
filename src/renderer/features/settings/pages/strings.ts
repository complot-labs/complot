import { aLaHora, defineStrings } from '../../../../shared/i18n';

/**
 * The words of the Settings pages that draw themselves (accounts, appearance,
 * code, Git, models, shortcuts, system). A table lives here and not in its
 * component so the words guard can read it (src/shared/words-guard.test.ts).
 */

export const accountsPageStrings = defineStrings({
  en: {
    signedOut: 'Signed out',
    unsupported: 'Not supported',
    failed: 'Not working',
    checking: 'Checking…',
    checkFailed: (name: string) => `${name} failed its check`,
    notInstalled: (count: number) =>
      count === 1 ? '1 tool not installed' : `${count} tools not installed`,
    // When the tools and their usage were last read: the refresh beside it is Check again.
    checkedAgo: (text: string) => `Checked ${text} ago`,
    checkedNow: 'Checked just now',
    installWith: 'Install from a terminal:',
    refresh: 'Check again',
    forecast: (clock: string) => `At this pace the limit is reached around ${clock}`,
    noTools: 'No coding tool was found on this computer',
    readFailed: 'The tools could not be read',
    usageFailed: 'Usage could not be read',
    usage: (name: string) => `${name} usage`,
  },
  es: {
    signedOut: 'Sin sesión',
    unsupported: 'No compatible',
    failed: 'No funciona',
    checking: 'Comprobando…',
    checkFailed: (name: string) => `La verificación de ${name} falló`,
    notInstalled: (count: number) =>
      count === 1 ? '1 herramienta sin instalar' : `${count} herramientas sin instalar`,
    checkedAgo: (text: string) => `Verificado hace ${text}`,
    checkedNow: 'Verificado ahora mismo',
    installWith: 'Instalar desde una terminal:',
    refresh: 'Volver a verificar',
    forecast: (clock: string) => `A este ritmo el límite se alcanza ${aLaHora(clock)}`,
    noTools: 'No se encontró ninguna herramienta en este equipo',
    readFailed: 'No se pudieron leer las herramientas',
    usageFailed: 'No se pudo leer el uso',
    usage: (name: string) => `Uso de ${name}`,
  },
});

export const appearancePageStrings = defineStrings({
  en: {
    sampleProse: 'Threads, diffs and terminals read like this',
    sampleCode: 'const total = items.reduce((sum, item) => sum + item.price, 0);',
    fontMissing: 'That font is not installed on this computer',
    customColor: 'Custom color',
    backdropGlow: 'Glow',
    backdropPicture: 'Your picture',
    pictureAnother: 'Choose another',
    pictureRemove: 'Remove',
    pictureUnreadable: 'Complot cannot read that file as a picture',
  },
  es: {
    sampleProse: 'Así se leen los hilos, los diffs y las terminales',
    sampleCode: 'const total = items.reduce((sum, item) => sum + item.price, 0);',
    fontMissing: 'Esa fuente no está instalada en este equipo',
    customColor: 'Color personalizado',
    backdropGlow: 'Resplandor',
    backdropPicture: 'Imagen propia',
    pictureAnother: 'Elegir otra',
    pictureRemove: 'Quitar',
    pictureUnreadable: 'Complot no puede leer ese archivo como imagen',
  },
});

export const codePageStrings = defineStrings({
  en: {
    project: 'Project',
    threads: 'New threads',
    worktreesOf: (name: string) => `Worktrees of ${name}`,
    runIn: 'Run in',
    runInTip: 'A worktree keeps each thread’s changes apart from the others',
    worktree: 'Their own worktree',
    root: 'The project folder',
    baseBranch: 'Start from',
    baseBranchAuto: (branch: string | null) =>
      branch === null ? 'The default branch' : `${branch} (default)`,
    setup: 'Setup script',
    setupHelper: 'Runs in a shell inside each new one',
    setupPlaceholder: 'pnpm install',
    copyFiles: 'Files copied in',
    copyTip: 'Untracked files a worktree needs, as patterns: .env*, config/*.local.json',
    copyPlaceholder: '.env*',
    scripts: 'Run scripts',
    scriptName: 'Name',
    scriptCommand: 'Command',
    addScript: 'Add script',
    removeScript: (name: string) => `Remove “${name}”`,
    detected: 'Found in the project’s package.json',
    useDetected: 'Use the ones found in the project',
    saveFailed: 'Could not be saved',
  },
  es: {
    project: 'Proyecto',
    threads: 'Hilos nuevos',
    worktreesOf: (name: string) => `Worktrees de ${name}`,
    runIn: 'Se ejecutan en',
    runInTip: 'Un worktree mantiene los cambios de cada hilo separados de los demás',
    worktree: 'Un worktree propio',
    root: 'La carpeta del proyecto',
    baseBranch: 'Parten de',
    baseBranchAuto: (branch: string | null) =>
      branch === null ? 'La rama predeterminada' : `${branch} (predeterminada)`,
    setup: 'Script de preparación',
    setupHelper: 'Se ejecuta en un shell al crear cada uno',
    setupPlaceholder: 'pnpm install',
    copyFiles: 'Archivos que se copian',
    copyTip:
      'Archivos sin seguimiento que un worktree necesita, como patrones: .env*, config/*.local.json',
    copyPlaceholder: '.env*',
    scripts: 'Scripts de ejecución',
    scriptName: 'Nombre',
    scriptCommand: 'Comando',
    addScript: 'Agregar script',
    removeScript: (name: string) => `Quitar «${name}»`,
    detected: 'Encontrados en el package.json del proyecto',
    useDetected: 'Usar los encontrados en el proyecto',
    saveFailed: 'No se pudo guardar',
  },
});

export const gitPageStrings = defineStrings({
  en: {
    connect: 'Connect',
    disconnect: 'Disconnect',
    sourceGh: 'With the gh command line',
    sourceGit: 'With Git’s saved sign-in',
    sourceToken: 'With a token',
    token: 'Access token',
    tokenPlaceholder: 'Paste a token',
    cancel: 'Cancel',
    connectFailed: 'Could not connect',
    needsAttention: 'Sign-in stopped working',
    missingScopes: (scopes: string) => `Missing: ${scopes}`,
    readFailed: 'Could not be read',
    noGit: 'Git is not installed',
    notSet: 'Not set',
    saveFailed: 'Could not be saved',
    openFolder: 'Open the folder',
    cleanUp: 'Clean up',
    cleaned: (count: number) =>
      count === 0
        ? 'Nothing to clean up'
        : count === 1
          ? 'Removed 1 worktree'
          : `Removed ${count} worktrees`,
    usage: (size: string, count: number) =>
      count === 1 ? `${size} in 1 worktree` : `${size} in ${count} worktrees`,
    noWorktrees: 'No worktrees yet',
  },
  es: {
    connect: 'Conectar',
    disconnect: 'Desconectar',
    sourceGh: 'Con la línea de comandos gh',
    sourceGit: 'Con la sesión guardada de Git',
    sourceToken: 'Con un token',
    token: 'Token de acceso',
    tokenPlaceholder: 'Pegar un token',
    cancel: 'Cancelar',
    connectFailed: 'No se pudo conectar',
    needsAttention: 'La sesión dejó de funcionar',
    missingScopes: (scopes: string) => `Falta: ${scopes}`,
    readFailed: 'No se pudo leer',
    noGit: 'Git no está instalado',
    notSet: 'Sin definir',
    saveFailed: 'No se pudo guardar',
    openFolder: 'Abrir la carpeta',
    cleanUp: 'Limpiar',
    cleaned: (count: number) =>
      count === 0
        ? 'No hay nada que limpiar'
        : count === 1
          ? 'Se quitó 1 worktree'
          : `Se quitaron ${count} worktrees`,
    usage: (size: string, count: number) =>
      count === 1 ? `${size} en 1 worktree` : `${size} en ${count} worktrees`,
    noWorktrees: 'Todavía no hay worktrees',
  },
});

export const modelsPageStrings = defineStrings({
  en: {
    startWith: 'New threads start with',
    tools: 'Tools',
    notReady: (name: string) => `${name} is not ready`,
    toAccounts: 'Accounts',
    defaultsTip:
      'What a new thread starts with: the values you used last. Starting a thread with others changes them.',
    perThread: (names: string, _count: number) => `${names} can only be chosen in a thread`,
    readFailed: 'The choices could not be read',
    saveFailed: 'The choice could not be saved',
    writerAuto: 'Automatic',
    path: 'Where it is',
    pathOf: (name: string) => `Path to ${name}`,
    pathAuto: 'Found automatically',
    pathTip: 'Leave it empty to let the app find the tool',
  },
  es: {
    startWith: 'Los hilos nuevos empiezan con',
    tools: 'Herramientas',
    notReady: (name: string) => `${name} no está lista`,
    toAccounts: 'Cuentas',
    defaultsTip:
      'Con qué empieza un hilo nuevo: los valores usados la última vez. Empezar un hilo con otros los cambia.',
    perThread: (names: string, count: number) =>
      count === 1
        ? `${names} solo se puede elegir dentro de un hilo`
        : `${names} solo se pueden elegir dentro de un hilo`,
    readFailed: 'No se pudieron leer las opciones',
    saveFailed: 'No se pudo guardar la opción',
    writerAuto: 'Automático',
    path: 'Dónde está',
    pathOf: (name: string) => `Ruta de ${name}`,
    pathAuto: 'Se busca automáticamente',
    pathTip: 'Vacío, la app encuentra la herramienta',
  },
});

export const shortcutsPageStrings = defineStrings({
  en: {
    filter: 'Filter shortcuts',
    findByKeys: 'Find by pressing keys',
    pressKeys: 'Press keys',
    none: 'None',
    record: (name: string) => `Change the keys for “${name}”`,
    recordTip: 'Click, then press the keys. Backspace leaves it without keys.',
    conflicts: (count: number) => (count === 1 ? '1 conflict' : `${count} conflicts`),
    conflict: 'Conflict',
    // A name inside a line, in the marks of the language.
    named: (name: string) => `“${name}”`,
    alsoUsedBy: (names: string) => `Also used by ${names}`,
    usedBy: (keys: string, names: string) => `${keys} is used by ${names}`,
    replace: 'Replace',
    keep: 'Cancel',
    needsModifier: 'Add Ctrl or Alt: a plain key would stop you from typing it',
    altGrTypes: (character: string) =>
      `On this keyboard AltGr with this key types ${character}. The shortcut takes that away.`,
    altGrUnknown: 'Ctrl+Alt is the AltGr key on many keyboards: this may take a character away',
    resetAll: 'Reset all',
    resetAllTitle: 'Reset every shortcut?',
    resetAllBody: 'Every shortcut goes back to the keys it came with',
    everywhere: 'Everywhere',
    inCode: 'In Code',
    inAgents: 'In Agents',
    nothing: 'No shortcut matches',
    list: 'Shortcuts',
  },
  es: {
    filter: 'Filtrar atajos',
    findByKeys: 'Buscar presionando teclas',
    pressKeys: 'Presionar las teclas',
    none: 'Ninguno',
    record: (name: string) => `Cambiar las teclas de «${name}»`,
    recordTip: 'Hacer clic y presionar las teclas. Retroceso lo deja sin teclas.',
    conflicts: (count: number) => (count === 1 ? '1 conflicto' : `${count} conflictos`),
    conflict: 'Conflicto',
    named: (name: string) => `«${name}»`,
    alsoUsedBy: (names: string) => `También lo usa ${names}`,
    usedBy: (keys: string, names: string) => `${keys} lo usa ${names}`,
    replace: 'Reemplazar',
    keep: 'Cancelar',
    needsModifier: 'Agregar Ctrl o Alt: una tecla sola impediría escribirla',
    altGrTypes: (character: string) =>
      `En este teclado AltGr con esta tecla escribe ${character}. El atajo lo impide.`,
    altGrUnknown: 'Ctrl+Alt es la tecla AltGr en muchos teclados: puede impedir un carácter',
    resetAll: 'Restablecer todo',
    resetAllTitle: '¿Restablecer todos los atajos?',
    resetAllBody: 'Cada atajo vuelve a las teclas con las que venía',
    everywhere: 'En todas partes',
    inCode: 'En Código',
    inAgents: 'En Agentes',
    nothing: 'Ningún atajo coincide',
    list: 'Atajos',
  },
});

export const systemPageStrings = defineStrings({
  en: {
    // Browser
    memoryValue: (megabytes: number, tabs: number) =>
      tabs === 1 ? `${megabytes} MB in 1 tab` : `${megabytes} MB in ${tabs} tabs`,
    // Privacy
    factApp: 'The app',
    factAppLine: 'Sends nothing about you or how you use it. No analytics, no account.',
    factTools: 'Coding tools',
    factToolsLine: 'Run on this computer and talk to their own services, with your accounts',
    factGit: 'Git and GitHub',
    factGitLine:
      'Git fetches and pushes to your remotes. GitHub is asked about pull requests only while connected.',
    factBrowser: 'Browser',
    factBrowserLine: 'Loads the sites you or a thread open',
    noSites: 'No site has a rule yet; its first request creates one',
    allow: 'Allow',
    deny: 'Block',
    forget: (origin: string) => `Forget ${origin}`,
    sitesFailed: 'The site rules could not be read',
    exportFile: 'Export',
    importFile: 'Import',
    imported: (count: number) =>
      count === 1 ? '1 setting imported' : `${count} settings imported`,
    importFailed: 'That file is not a settings file of this app',
    clear: 'Clear',
    archivedCount: (count: number) => (count === 1 ? '1 thread' : `${count} threads`),
    deleteAll: 'Delete all',
    deleteArchivedTitle: (count: number) =>
      count === 1 ? 'Delete 1 archived thread?' : `Delete ${count} archived threads?`,
    deleteArchivedBody:
      'Their conversations, and the worktrees they made, are removed from this computer. This cannot be undone.',
    // Advanced
    resetAll: 'Reset',
    resetAllTitle: 'Reset every setting?',
    resetAllBody:
      'Every setting goes back to what it was when the app was installed. Accounts, projects and threads stay.',
    resetDone: 'Settings reset',
    nothingToReset: 'Nothing has been changed',
    // About
    openFolder: 'Open the folder',
    copyPath: 'Copy the path',
    copyDiagnostics: 'Copy diagnostics',
    development: 'development build',
  },
  es: {
    memoryValue: (megabytes: number, tabs: number) =>
      tabs === 1 ? `${megabytes} MB en 1 pestaña` : `${megabytes} MB en ${tabs} pestañas`,
    factApp: 'La app',
    factAppLine: 'No envía nada sobre quién la usa ni cómo. Sin analíticas, sin cuenta.',
    factTools: 'Herramientas de código',
    factToolsLine:
      'Se ejecutan en este equipo y hablan con sus propios servicios, con las cuentas de cada una',
    factGit: 'Git y GitHub',
    factGitLine:
      'Git trae de los remotos configurados y hace push a ellos. A GitHub solo se le pregunta por pull requests mientras está conectado.',
    factBrowser: 'Navegador',
    factBrowserLine: 'Carga los sitios abiertos a mano o por un hilo',
    noSites: 'Ningún sitio tiene una regla todavía; su primera solicitud la crea',
    allow: 'Permitir',
    deny: 'Bloquear',
    forget: (origin: string) => `Olvidar ${origin}`,
    sitesFailed: 'No se pudieron leer las reglas de sitios',
    exportFile: 'Exportar',
    importFile: 'Importar',
    imported: (count: number) =>
      count === 1 ? '1 opción importada' : `${count} opciones importadas`,
    importFailed: 'Ese archivo no es un archivo de configuración de esta app',
    clear: 'Borrar',
    archivedCount: (count: number) => (count === 1 ? '1 hilo' : `${count} hilos`),
    deleteAll: 'Eliminar todos',
    deleteArchivedTitle: (count: number) =>
      count === 1 ? '¿Eliminar 1 hilo archivado?' : `¿Eliminar ${count} hilos archivados?`,
    deleteArchivedBody:
      'Sus conversaciones, y los worktrees que crearon, se quitan de este equipo. No se puede deshacer.',
    resetAll: 'Restablecer',
    resetAllTitle: '¿Restablecer toda la configuración?',
    resetAllBody:
      'Cada opción vuelve a como estaba al instalar la app. Las cuentas, los proyectos y los hilos se quedan.',
    resetDone: 'Configuración restablecida',
    nothingToReset: 'No se ha cambiado nada',
    openFolder: 'Abrir la carpeta',
    copyPath: 'Copiar la ruta',
    copyDiagnostics: 'Copiar el diagnóstico',
    development: 'compilación de desarrollo',
  },
});
