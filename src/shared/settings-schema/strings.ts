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
    groupCode: 'Work',
    groupSystem: 'System',

    // General
    language: 'Language',
    cardMessages: 'Messages',
    sendKey: 'Send with',
    sendKeyEnter: 'Enter',
    sendKeyShiftEnter: 'Shift+Enter',
    sendKeyTip: 'The other one starts a new line',
    whenBusy: 'While a turn runs',
    whenBusyQueue: 'Waits',
    whenBusySteer: 'Joins the turn',
    whenBusyTip:
      'Joining needs a tool that accepts messages during a turn; otherwise the message waits',
    cardThreads: 'Threads',
    showReasoning: 'Show reasoning',
    showReasoningTip: 'The thinking a tool reports, as a quiet row that opens',
    showSteps: 'Show every step',
    showStepsTip: 'Each step on its own line while a turn works',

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
    textSize: 'Size',
    cardWindow: 'Window',
    material: 'Material',
    materialSolid: 'Solid',
    materialTranslucent: 'Translucent',
    materialTip: 'Translucent frosts the sidebar over the app’s own background',
    glass: 'Glass',
    glassTip:
      'Menus, bars and the message field are frosted glass. It stays off while Windows has transparency effects turned off.',
    reducedMotion: 'Reduce motion',
    motionSystem: 'System',
    motionOn: 'On',
    motionOff: 'Off',
    reducedMotionTip: 'Removes movement and scaling; short fades stay',
    cardCode: 'Code',
    diffPalette: 'Diff colors',
    diffStandard: 'Green and red',
    diffColorblind: 'Blue and orange',
    cardBackdrop: 'Background',
    backdrop: 'Show',
    backdropKind: 'Style',
    backdropInteractive: 'Interactive',
    backdropInteractiveTip: 'A click on the background swells its light there',
    backdropIntensity: 'Intensity',
    backdropDotSize: 'Grain',
    backdropColor: 'Color',
    backdropInk: 'Ink',
    backdropAccent: 'Accent',
    px: (value: number) => `${value} px`,

    // Models
    cardWriter: 'Writing',
    writer: 'Names and messages',
    writerTip: 'Thread titles, branch names, commit messages and pull request texts',

    // Git
    cardHosting: 'GitHub',
    github: 'GitHub',
    cardIdentity: 'Identity',
    gitName: 'Name',
    gitEmail: 'Email',
    gitIdentityHelper: 'This changes your global Git config',
    cardBranches: 'Branches',
    branchPrefix: 'Prefix',
    branchPrefixPlaceholder: 'None',
    branchPrefixTip: 'Put in front of branches the app creates: you/ gives you/fix-login',
    fetchMinutes: 'Fetch in the background',
    fetchTip: 'For folders with an open thread',
    off: 'Off',
    never: 'Never',
    minutes: (value: number) => `${value} min`,
    hours: (value: number) => `${value} h`,
    cardWorktrees: 'Worktrees',
    worktreeCleanup: 'Remove when finished',
    cleanupWhenSafe: 'When nothing is lost',
    cleanupNever: 'Never',
    worktreeCleanupTip: 'After its pull request merges or the thread is archived',
    worktreeFolder: 'Folder',
    cardPullRequests: 'Pull requests',
    mergeMethod: 'Merge method',
    mergeSquash: 'Squash',
    mergeMerge: 'Merge',
    mergeRebase: 'Rebase',
    mergeMethodTip: 'Used when the repository allows it',
    openAsDraft: 'Open as drafts',
    deleteBranchOnMerge: 'Delete branch after merging',

    // Browser
    cardTabs: 'Memory',
    sleepAfter: 'Sleep unseen tabs after',
    sleepTip: 'A sleeping tab frees its memory and comes back with its history',
    tabMemory: 'In use',
    cardBrowserAgents: 'Code threads',
    codeTools: 'Use the browser',
    codeToolsTip: 'They act in your own browser profile, in tabs you can see',
    codeMode: 'Ask before',
    codeModeAsk: 'Every site and change',
    codeModeGuided: 'New sites, risky actions',
    codeModeFree: 'Nothing',
    codeModeFreeHelper:
      'Nothing: threads open any site, click, type, buy and send without asking, signed in as you',

    // Privacy
    cardNetwork: 'What leaves this computer',
    cardSites: 'Site permissions',
    cardData: 'Your data',
    exportSettings: 'Settings file',
    recentModels: 'Recently used models',
    archivedThreads: 'Archived threads',

    // Advanced
    cardSessions: 'Memory',
    idleClose: 'Close idle tools after',
    idleCloseTip: 'The conversation stays; the tool starts again on the next message',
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
    groupCode: 'Trabajo',
    groupSystem: 'Sistema',

    language: 'Idioma',
    cardMessages: 'Mensajes',
    sendKey: 'Enviar con',
    sendKeyEnter: 'Enter',
    sendKeyShiftEnter: 'Shift+Enter',
    sendKeyTip: 'La otra empieza una línea nueva',
    whenBusy: 'Durante un turno',
    whenBusyQueue: 'Espera',
    whenBusySteer: 'Entra al turno',
    whenBusyTip:
      'Entrar al turno requiere una herramienta que acepte mensajes a mitad de turno; si no, el mensaje espera',
    cardThreads: 'Hilos',
    showReasoning: 'Mostrar el razonamiento',
    showReasoningTip: 'Lo que la herramienta informa que piensa, en una fila discreta que se abre',
    showSteps: 'Mostrar cada paso',
    showStepsTip: 'Cada paso en su propia fila mientras un turno trabaja',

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
    textSize: 'Tamaño',
    cardWindow: 'Ventana',
    material: 'Material',
    materialSolid: 'Sólido',
    materialTranslucent: 'Translúcido',
    materialTip: 'Translúcido esmerila la barra lateral sobre el fondo de la app',
    glass: 'Cristal',
    glassTip:
      'Los menús, las barras y el campo de mensaje son de cristal esmerilado. Queda apagado mientras Windows tenga desactivados los efectos de transparencia.',
    reducedMotion: 'Reducir el movimiento',
    motionSystem: 'Sistema',
    motionOn: 'Sí',
    motionOff: 'No',
    reducedMotionTip: 'Quita los desplazamientos y las escalas; quedan fundidos breves',
    cardCode: 'Código',
    diffPalette: 'Colores del diff',
    diffStandard: 'Verde y rojo',
    diffColorblind: 'Azul y naranja',
    cardBackdrop: 'Fondo',
    backdrop: 'Mostrar',
    backdropKind: 'Estilo',
    backdropInteractive: 'Interactivo',
    backdropInteractiveTip: 'Un clic en el fondo aviva su luz en ese punto',
    backdropIntensity: 'Intensidad',
    backdropDotSize: 'Grano',
    backdropColor: 'Color',
    backdropInk: 'Tinta',
    backdropAccent: 'Acento',
    px: (value: number) => `${value} px`,

    cardWriter: 'Redacción',
    writer: 'Nombres y mensajes',
    writerTip: 'Títulos de hilos, nombres de ramas, mensajes de commit y textos de pull request',

    cardHosting: 'GitHub',
    github: 'GitHub',
    cardIdentity: 'Identidad',
    gitName: 'Nombre',
    gitEmail: 'Correo',
    gitIdentityHelper: 'Esto cambia la configuración global de Git',
    cardBranches: 'Ramas',
    branchPrefix: 'Prefijo',
    branchPrefixPlaceholder: 'Ninguno',
    branchPrefixTip: 'Va delante de las ramas que crea la app: ana/ da ana/arreglar-login',
    fetchMinutes: 'Traer cambios en segundo plano',
    fetchTip: 'En las carpetas con un hilo abierto',
    off: 'No',
    never: 'Nunca',
    minutes: (value: number) => `${value} min`,
    hours: (value: number) => `${value} h`,
    cardWorktrees: 'Worktrees',
    worktreeCleanup: 'Quitar al terminar',
    cleanupWhenSafe: 'Si no se pierde nada',
    cleanupNever: 'Nunca',
    worktreeCleanupTip: 'Cuando su pull request se fusiona o el hilo se archiva',
    worktreeFolder: 'Carpeta',
    cardPullRequests: 'Pull requests',
    mergeMethod: 'Método de fusión',
    mergeSquash: 'Squash',
    mergeMerge: 'Merge',
    mergeRebase: 'Rebase',
    mergeMethodTip: 'Se usa cuando el repositorio lo permite',
    openAsDraft: 'Abrir como borrador',
    deleteBranchOnMerge: 'Eliminar la rama al fusionar',

    cardTabs: 'Memoria',
    sleepAfter: 'Dormir las pestañas ocultas tras',
    sleepTip: 'Una pestaña dormida libera su memoria y vuelve con su historial',
    tabMemory: 'En uso',
    cardBrowserAgents: 'Hilos de Código',
    codeTools: 'Usar el navegador',
    codeToolsTip: 'Actúan en el mismo perfil del navegador, en pestañas a la vista',
    codeMode: 'Preguntar antes de',
    codeModeAsk: 'Cada sitio y cada cambio',
    codeModeGuided: 'Sitios nuevos, acciones riesgosas',
    codeModeFree: 'Nada',
    codeModeFreeHelper:
      'Nada: los hilos abren cualquier sitio, hacen clic, escriben, compran y envían sin preguntar, con la sesión abierta',

    cardNetwork: 'Qué sale de este equipo',
    cardSites: 'Permisos de sitios',
    cardData: 'Datos',
    exportSettings: 'Archivo de configuración',
    recentModels: 'Modelos usados recientemente',
    archivedThreads: 'Hilos archivados',

    cardSessions: 'Memoria',
    idleClose: 'Cerrar las herramientas inactivas tras',
    idleCloseTip:
      'La conversación se conserva; la herramienta vuelve a iniciar con el siguiente mensaje',
    resetAll: 'Toda la configuración',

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
