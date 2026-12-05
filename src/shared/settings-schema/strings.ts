import { defineStrings, type Language } from '../i18n';
import type { Words } from './types';

/**
 * The words of the Settings schema: page names, card labels, row labels,
 * option labels, tooltips and the few helper lines. Words that belong to a
 * tool never appear here: those come from the tool at run time.
 */
export const schemaStrings = defineStrings({
  en: {
    // Pages
    pageGeneral: 'General',
    pageAppearance: 'Appearance',
    pageShortcuts: 'Shortcuts',
    pageNotifications: 'Notifications',
    pageAccounts: 'Accounts',
    pageModels: 'Models',
    pageAgents: 'Agents',
    pageApps: 'Apps',
    pageCode: 'Code',
    pageGit: 'Git',
    pageTerminal: 'Terminal',
    pageBrowser: 'Browser',
    pageVoice: 'Voice',
    pagePrivacy: 'Privacy',
    pageAdvanced: 'Advanced',
    pageAbout: 'About',
    groupAi: 'AI',
    groupCode: 'Code',

    // General
    language: 'Language',
    cardMessages: 'Messages',
    sendKey: 'Send with',
    sendKeyEnter: 'Enter',
    sendKeyShiftEnter: 'Shift+Enter',
    sendKeyTip: 'The other one starts a new line',
    whenBusy: 'A message sent while a turn runs',
    whenBusyQueue: 'Waits',
    whenBusySteer: 'Joins the turn',
    whenBusyTip: 'Joining needs a tool that accepts messages mid-turn; otherwise the message waits',
    cardThreads: 'Threads',
    showReasoning: 'Show reasoning',
    showReasoningTip: 'The thinking a tool reports, as a quiet row that opens',

    // Appearance
    cardTheme: 'Theme',
    theme: 'Theme',
    themeSystem: 'System',
    themeDark: 'Dark',
    themeLight: 'Light',
    accent: 'Accent',
    contrast: 'Contrast',
    contrastTip: 'Strengthens the quiet grays and the hairlines',
    cardText: 'Text',
    font: 'Font',
    fontDefault: 'Geist',
    fontInter: 'Inter',
    fontSystem: 'System',
    fontCustom: 'Installed font',
    fontFamily: 'Font family',
    fontFamilyPlaceholder: 'Name of an installed font',
    textSize: 'Text size',
    cardWindow: 'Window',
    material: 'Window',
    materialSolid: 'Solid',
    materialTranslucent: 'Translucent',
    materialTip: 'Translucent lets the desktop tint the title bar and the sidebar',
    glass: 'Glass',
    glassTip:
      'Menus, bars and the message field are frosted glass. It stays off while Windows has transparency effects turned off',
    reducedMotion: 'Reduce motion',
    motionSystem: 'System',
    motionOn: 'On',
    motionOff: 'Off',
    reducedMotionTip: 'Removes movement and scaling; short fades stay',
    cardCode: 'Code',
    diffPalette: 'Diff colors',
    diffStandard: 'Green and red',
    diffColorblind: 'Blue and orange',
    cardBackdrop: 'Empty thread',
    backdrop: 'Background',
    backdropPicture: 'Picture',
    backdropIntensity: 'Intensity',
    backdropDotSize: 'Dot size',
    backdropColor: 'Dot color',
    backdropInk: 'Ink',
    backdropAccent: 'Accent',
    px: (value: number) => `${value} px`,

    // Models
    cardWriter: 'Writing',
    writer: 'Names and messages are written by',
    writerTip: 'Thread titles, branch names, commit messages and pull request texts',

    // Git
    cardHosting: 'GitHub',
    github: 'GitHub',
    cardIdentity: 'Identity',
    gitName: 'Name',
    gitEmail: 'Email',
    gitIdentityHelper: 'This changes your global Git config.',
    cardBranches: 'Branches',
    branchPrefix: 'Branch prefix',
    branchPrefixPlaceholder: 'none',
    branchPrefixTip: 'Put in front of branches the app creates: you/ gives you/fix-login',
    fetchMinutes: 'Fetch in the background',
    fetchTip: 'For folders with an open thread',
    off: 'Off',
    never: 'Never',
    minutes: (value: number) => `${value} min`,
    hours: (value: number) => `${value} h`,
    cardWorktrees: 'Worktrees',
    worktreeCleanup: 'Remove the worktree of a finished thread',
    cleanupWhenSafe: 'When nothing is lost',
    cleanupNever: 'Never',
    worktreeCleanupTip: 'After its pull request merges or the thread is archived',
    worktreeFolder: 'Worktrees folder',
    cardPullRequests: 'Pull requests',
    mergeMethod: 'Merge method',
    mergeSquash: 'Squash',
    mergeMerge: 'Merge',
    mergeRebase: 'Rebase',
    mergeMethodTip: 'Used when the repository allows it',
    openAsDraft: 'Open pull requests as drafts',
    deleteBranchOnMerge: 'Delete the branch after merging',

    // Browser
    cardTabs: 'Tabs',
    sleepAfter: 'Put unseen tabs to sleep after',
    sleepTip: 'A sleeping tab frees its memory and comes back with its history',
    tabMemory: 'Memory in use',
    cardBrowserAgents: 'Code threads',
    codeTools: 'Let Code threads use the browser',
    codeToolsTip: 'They act in your own browser profile, in tabs you can see',
    codeMode: 'They ask before',
    codeModeAsk: 'Every site and every change',
    codeModeGuided: 'New sites and risky actions',
    codeModeFree: 'Nothing',
    codeModeFreeHelper:
      'Nothing: threads open any site, click, type, buy and send without asking, signed in as you.',

    // Privacy
    cardNetwork: 'What leaves this computer',
    cardSites: 'Site permissions',
    cardData: 'Your data',
    exportSettings: 'Settings file',
    recentModels: 'Recently used models',
    archivedThreads: 'Archived threads',

    // Advanced
    cardSessions: 'Tools',
    idleClose: 'Close an idle tool after',
    idleCloseTip: 'The conversation stays; the tool starts again on the next message',
    cardReset: 'Reset',
    resetAll: 'All settings',

    // About
    version: 'Version',
    runtime: 'Runtime',
    dataFolder: 'Data folder',
    logsFolder: 'Logs',
    licenses: 'Licenses',
    diagnostics: 'Diagnostics',
  },
  es: {
    pageGeneral: 'General',
    pageAppearance: 'Apariencia',
    pageShortcuts: 'Atajos',
    pageNotifications: 'Notificaciones',
    pageAccounts: 'Cuentas',
    pageModels: 'Modelos',
    pageAgents: 'Agentes',
    pageApps: 'Aplicaciones',
    pageCode: 'Código',
    pageGit: 'Git',
    pageTerminal: 'Terminal',
    pageBrowser: 'Navegador',
    pageVoice: 'Voz',
    pagePrivacy: 'Privacidad',
    pageAdvanced: 'Avanzado',
    pageAbout: 'Acerca de',
    groupAi: 'IA',
    groupCode: 'Código',

    language: 'Idioma',
    cardMessages: 'Mensajes',
    sendKey: 'Enviar con',
    sendKeyEnter: 'Enter',
    sendKeyShiftEnter: 'Shift+Enter',
    sendKeyTip: 'La otra empieza una línea nueva',
    whenBusy: 'Un mensaje enviado durante un turno',
    whenBusyQueue: 'Espera',
    whenBusySteer: 'Entra al turno',
    whenBusyTip:
      'Entrar al turno requiere una herramienta que acepte mensajes a mitad de turno; si no, el mensaje espera',
    cardThreads: 'Hilos',
    showReasoning: 'Mostrar el razonamiento',
    showReasoningTip: 'Lo que la herramienta informa que piensa, en una fila discreta que se abre',

    cardTheme: 'Tema',
    theme: 'Tema',
    themeSystem: 'Sistema',
    themeDark: 'Oscuro',
    themeLight: 'Claro',
    accent: 'Acento',
    contrast: 'Contraste',
    contrastTip: 'Refuerza los grises discretos y las líneas finas',
    cardText: 'Texto',
    font: 'Fuente',
    fontDefault: 'Geist',
    fontInter: 'Inter',
    fontSystem: 'Sistema',
    fontCustom: 'Fuente instalada',
    fontFamily: 'Familia de la fuente',
    fontFamilyPlaceholder: 'Nombre de una fuente instalada',
    textSize: 'Tamaño del texto',
    cardWindow: 'Ventana',
    material: 'Ventana',
    materialSolid: 'Sólida',
    materialTranslucent: 'Translúcida',
    materialTip: 'Translúcida deja que el escritorio tiña la barra de título y la barra lateral',
    glass: 'Cristal',
    glassTip:
      'Los menús, las barras y el campo de mensaje son de cristal esmerilado. Queda apagado mientras Windows tenga desactivados los efectos de transparencia',
    reducedMotion: 'Reducir el movimiento',
    motionSystem: 'Sistema',
    motionOn: 'Sí',
    motionOff: 'No',
    reducedMotionTip: 'Quita los desplazamientos y las escalas; quedan fundidos breves',
    cardCode: 'Código',
    diffPalette: 'Colores del diff',
    diffStandard: 'Verde y rojo',
    diffColorblind: 'Azul y naranja',
    cardBackdrop: 'Hilo vacío',
    backdrop: 'Fondo',
    backdropPicture: 'Imagen',
    backdropIntensity: 'Intensidad',
    backdropDotSize: 'Tamaño del punto',
    backdropColor: 'Color de los puntos',
    backdropInk: 'Tinta',
    backdropAccent: 'Acento',
    px: (value: number) => `${value} px`,

    cardWriter: 'Redacción',
    writer: 'Los nombres y mensajes los escribe',
    writerTip: 'Títulos de hilos, nombres de ramas, mensajes de commit y textos de pull request',

    cardHosting: 'GitHub',
    github: 'GitHub',
    cardIdentity: 'Identidad',
    gitName: 'Nombre',
    gitEmail: 'Correo',
    gitIdentityHelper: 'Esto cambia la configuración global de Git.',
    cardBranches: 'Ramas',
    branchPrefix: 'Prefijo de rama',
    branchPrefixPlaceholder: 'ninguno',
    branchPrefixTip: 'Va delante de las ramas que crea la app: tu/ da tu/arreglar-login',
    fetchMinutes: 'Traer cambios en segundo plano',
    fetchTip: 'En las carpetas con un hilo abierto',
    off: 'No',
    never: 'Nunca',
    minutes: (value: number) => `${value} min`,
    hours: (value: number) => `${value} h`,
    cardWorktrees: 'Worktrees',
    worktreeCleanup: 'Quitar el worktree de un hilo terminado',
    cleanupWhenSafe: 'Si no se pierde nada',
    cleanupNever: 'Nunca',
    worktreeCleanupTip: 'Cuando su pull request se fusiona o el hilo se archiva',
    worktreeFolder: 'Carpeta de worktrees',
    cardPullRequests: 'Pull requests',
    mergeMethod: 'Método de fusión',
    mergeSquash: 'Squash',
    mergeMerge: 'Merge',
    mergeRebase: 'Rebase',
    mergeMethodTip: 'Se usa cuando el repositorio lo permite',
    openAsDraft: 'Abrir los pull requests como borrador',
    deleteBranchOnMerge: 'Borrar la rama después de fusionar',

    cardTabs: 'Pestañas',
    sleepAfter: 'Dormir las pestañas que no se ven tras',
    sleepTip: 'Una pestaña dormida libera su memoria y vuelve con su historial',
    tabMemory: 'Memoria en uso',
    cardBrowserAgents: 'Hilos de Código',
    codeTools: 'Los hilos de Código pueden usar el navegador',
    codeToolsTip: 'Actúan en tu propio perfil del navegador, en pestañas que puedes ver',
    codeMode: 'Preguntan antes de',
    codeModeAsk: 'Cada sitio y cada cambio',
    codeModeGuided: 'Sitios nuevos y acciones de riesgo',
    codeModeFree: 'Nada',
    codeModeFreeHelper:
      'Nada: los hilos abren cualquier sitio, hacen clic, escriben, compran y envían sin preguntar, con tu sesión.',

    cardNetwork: 'Qué sale de este equipo',
    cardSites: 'Permisos de sitios',
    cardData: 'Tus datos',
    exportSettings: 'Archivo de ajustes',
    recentModels: 'Modelos usados recientemente',
    archivedThreads: 'Hilos archivados',

    cardSessions: 'Herramientas',
    idleClose: 'Cerrar una herramienta inactiva tras',
    idleCloseTip:
      'La conversación se conserva; la herramienta vuelve a iniciar con el siguiente mensaje',
    cardReset: 'Restablecer',
    resetAll: 'Todos los ajustes',

    version: 'Versión',
    runtime: 'Entorno',
    dataFolder: 'Carpeta de datos',
    logsFolder: 'Registros',
    licenses: 'Licencias',
    diagnostics: 'Diagnóstico',
  },
});

type Plain = {
  [K in keyof (typeof schemaStrings)['en']]: (typeof schemaStrings)['en'][K] extends string
    ? K
    : never;
}[keyof (typeof schemaStrings)['en']];

/** A schema string by key, as `Words`. */
export function t(key: Plain): Words {
  return (language: Language) => schemaStrings[language][key];
}

/** The same word in every language: a product name, a key name. */
export function same(text: string): Words {
  return () => text;
}

export const minutesWords =
  (value: number): Words =>
  (language) =>
    value >= 60 && value % 60 === 0
      ? schemaStrings[language].hours(value / 60)
      : schemaStrings[language].minutes(value);

export const pxWords =
  (value: number): Words =>
  (language) =>
    schemaStrings[language].px(value);
