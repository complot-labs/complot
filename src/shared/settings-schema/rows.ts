import { LANGUAGES } from '../i18n';
import { minutesWords, pxWords, same, t } from './strings';
import type { CardSpec, OptionSpec, RowContext, RowSpec } from './types';

/** The rows that tune the glow: shown while the background is on and is the glow, not a picture. */
function glowShown(context: RowContext): boolean {
  return (
    context.get('appearance.backdrop') === true &&
    !(
      context.get('appearance.backdropKind') === 'picture' &&
      context.get('appearance.backdropPictureStamp') !== ''
    )
  );
}

/**
 * The rows that ship with the app, page by page. A row stands here only when
 * a declared setting or a real service is behind it; features that arrive
 * later add theirs through `registries/settings-sections.ts`.
 */

const LANGUAGE_NAMES: Readonly<Record<(typeof LANGUAGES)[number], string>> = {
  en: 'English',
  es: 'Español',
};

const minuteOptions = (values: readonly number[], zero: OptionSpec['label']): OptionSpec[] =>
  values.map((value) => ({ value, label: value === 0 ? zero : minutesWords(value) }));

// ------------------------------------------------------------------ general

const generalCards: readonly CardSpec[] = [
  { id: 'language', page: 'general' },
  { id: 'messages', page: 'general', label: t('cardMessages') },
  { id: 'threads', page: 'general', label: t('cardThreads') },
];

const generalRows: readonly RowSpec[] = [
  {
    id: 'language',
    page: 'general',
    card: 'language',
    label: t('language'),
    setting: 'general.language',
    // Each language is named in itself, whatever the interface language is.
    control: {
      kind: 'choice',
      options: LANGUAGES.map((value) => ({ value, label: same(LANGUAGE_NAMES[value]) })),
    },
    keywords: { en: ['english', 'spanish', 'locale'], es: ['inglés', 'español', 'lengua'] },
  },
  {
    id: 'send-key',
    page: 'general',
    card: 'messages',
    label: t('sendKey'),
    setting: 'composer.sendKey',
    tooltip: t('sendKeyTip'),
    control: {
      kind: 'choice',
      options: [
        { value: 'enter', label: t('sendKeyEnter') },
        { value: 'shiftEnter', label: t('sendKeyShiftEnter') },
      ],
    },
    keywords: { en: ['composer', 'new line', 'submit'], es: ['editor', 'línea nueva', 'enviar'] },
  },
  {
    id: 'when-busy',
    page: 'general',
    card: 'messages',
    label: t('whenBusy'),
    setting: 'sessions.whenBusy',
    tooltip: t('whenBusyTip'),
    control: {
      kind: 'choice',
      options: [
        { value: 'queue', label: t('whenBusyQueue') },
        { value: 'steer', label: t('whenBusySteer') },
      ],
    },
    keywords: {
      en: ['queue', 'steer', 'busy', 'working', 'interrupt'],
      es: ['cola', 'intervenir', 'ocupado', 'trabajando'],
    },
  },
  {
    id: 'show-reasoning',
    page: 'general',
    card: 'threads',
    label: t('showReasoning'),
    setting: 'sessions.showReasoning',
    tooltip: t('showReasoningTip'),
    control: { kind: 'toggle' },
    keywords: { en: ['thinking', 'thoughts'], es: ['pensamiento', 'pensar'] },
  },
  {
    id: 'show-steps',
    page: 'general',
    card: 'threads',
    label: t('showSteps'),
    setting: 'sessions.showSteps',
    tooltip: t('showStepsTip'),
    control: { kind: 'toggle' },
    keywords: { en: ['steps', 'tools', 'commands'], es: ['pasos', 'herramientas', 'comandos'] },
  },
];

// --------------------------------------------------------------- appearance

const appearanceCards: readonly CardSpec[] = [
  { id: 'theme', page: 'appearance' },
  { id: 'text', page: 'appearance', label: t('cardText'), component: 'appearance.sample' },
  { id: 'window', page: 'appearance', label: t('cardWindow') },
  { id: 'code', page: 'appearance', label: t('cardCode') },
  { id: 'backdrop', page: 'appearance', label: t('cardBackdrop') },
];

const appearanceRows: readonly RowSpec[] = [
  {
    id: 'theme',
    page: 'appearance',
    card: 'theme',
    label: t('theme'),
    setting: 'appearance.theme',
    control: { kind: 'custom', component: 'appearance.theme', layout: 'stack' },
    defaultText: t('themeSystem'),
    keywords: {
      en: ['dark', 'light', 'system', 'mode', 'night'],
      es: ['oscuro', 'claro', 'sistema', 'modo', 'noche'],
    },
  },
  {
    id: 'accent',
    page: 'appearance',
    card: 'theme',
    label: t('accent'),
    setting: 'appearance.accent',
    control: { kind: 'custom', component: 'appearance.accent' },
    defaultText: same('Mono'),
    keywords: {
      en: ['color', 'mono', 'blue', 'violet', 'green', 'amber', 'coral', 'rose', 'teal', 'custom'],
      es: ['color', 'mono', 'azul', 'violeta', 'verde', 'ámbar', 'coral', 'rosa', 'turquesa'],
    },
  },
  {
    id: 'contrast',
    page: 'appearance',
    card: 'theme',
    label: t('contrast'),
    setting: 'appearance.contrast',
    tooltip: t('contrastTip'),
    control: { kind: 'slider', min: -2, max: 2, step: 1, readout: 'signed' },
    keywords: { en: ['legibility', 'gray'], es: ['legibilidad', 'gris'] },
  },
  {
    id: 'font',
    page: 'appearance',
    card: 'text',
    label: t('font'),
    setting: 'appearance.font',
    control: {
      kind: 'choice',
      look: 'select',
      options: [
        { value: 'default', label: t('fontDefault') },
        { value: 'inter', label: t('fontInter') },
        { value: 'system', label: t('fontSystem') },
        { value: 'custom', label: t('fontCustom') },
      ],
    },
    keywords: { en: ['typeface', 'typography'], es: ['tipografía', 'letra'] },
  },
  {
    id: 'font-family',
    page: 'appearance',
    card: 'text',
    label: t('fontFamily'),
    setting: 'appearance.fontFamily',
    control: { kind: 'custom', component: 'appearance.fontFamily' },
    visible: (context) => context.get('appearance.font') === 'custom',
  },
  {
    id: 'text-size',
    page: 'appearance',
    card: 'text',
    label: t('textSize'),
    setting: 'appearance.textSize',
    control: { kind: 'slider', min: 85, max: 125, step: 5, readout: 'percent', apply: 'release' },
    keywords: { en: ['zoom', 'scale', 'bigger', 'smaller'], es: ['zoom', 'escala', 'grande'] },
  },
  {
    id: 'window',
    page: 'appearance',
    card: 'window',
    label: t('material'),
    setting: 'appearance.material',
    tooltip: t('materialTip'),
    control: {
      kind: 'choice',
      options: [
        { value: 'solid', label: t('materialSolid') },
        { value: 'translucent', label: t('materialTranslucent') },
      ],
    },
    keywords: {
      en: ['material', 'transparency', 'frosted', 'blur', 'sidebar', 'depth'],
      es: ['material', 'transparencia', 'esmerilado', 'desenfoque', 'barra lateral', 'profundidad'],
    },
  },
  {
    id: 'glass',
    page: 'appearance',
    card: 'window',
    label: t('glass'),
    setting: 'appearance.glass',
    tooltip: t('glassTip'),
    control: { kind: 'toggle' },
    keywords: {
      en: ['liquid', 'glass', 'blur', 'translucent', 'transparency', 'frosted', 'menus'],
      es: ['líquido', 'cristal', 'vidrio', 'desenfoque', 'translúcido', 'transparencia', 'menús'],
    },
  },
  {
    id: 'reduced-motion',
    page: 'appearance',
    card: 'window',
    label: t('reducedMotion'),
    setting: 'appearance.reducedMotion',
    tooltip: t('reducedMotionTip'),
    control: {
      kind: 'choice',
      options: [
        { value: 'system', label: t('motionSystem') },
        { value: 'on', label: t('motionOn') },
        { value: 'off', label: t('motionOff') },
      ],
    },
    keywords: { en: ['animation', 'animations'], es: ['animación', 'animaciones'] },
  },
  {
    id: 'diff-colors',
    page: 'appearance',
    card: 'code',
    label: t('diffPalette'),
    setting: 'appearance.diffPalette',
    control: {
      kind: 'choice',
      options: [
        { value: 'standard', label: t('diffStandard') },
        { value: 'colorblind', label: t('diffColorblind') },
      ],
    },
    keywords: {
      en: ['color-blind', 'colorblind', 'added', 'removed', 'changes'],
      es: ['daltonismo', 'añadido', 'quitado', 'cambios'],
    },
  },
  {
    id: 'backdrop',
    page: 'appearance',
    card: 'backdrop',
    label: t('backdrop'),
    setting: 'appearance.backdrop',
    control: { kind: 'toggle' },
    keywords: {
      en: ['glow', 'wallpaper', 'living', 'picture', 'image', 'photo'],
      es: ['resplandor', 'fondo de pantalla', 'vivo', 'imagen', 'foto'],
    },
  },
  {
    id: 'backdrop-kind',
    page: 'appearance',
    card: 'backdrop',
    label: t('backdropKind'),
    setting: 'appearance.backdropKind',
    control: { kind: 'custom', component: 'appearance.backdropKind', layout: 'stack' },
    visible: (context) => context.get('appearance.backdrop') === true,
    keywords: {
      en: ['glow', 'picture', 'image', 'photo', 'wallpaper', 'your picture'],
      es: ['resplandor', 'imagen', 'foto', 'tu imagen', 'fondo de pantalla'],
    },
  },
  {
    id: 'backdrop-interactive',
    page: 'appearance',
    card: 'backdrop',
    label: t('backdropInteractive'),
    setting: 'appearance.backdropInteractive',
    tooltip: t('backdropInteractiveTip'),
    control: { kind: 'toggle' },
    visible: glowShown,
    keywords: {
      en: ['swell', 'click', 'press'],
      es: ['clic', 'presionar'],
    },
  },
  {
    id: 'backdrop-intensity',
    page: 'appearance',
    card: 'backdrop',
    label: t('backdropIntensity'),
    setting: 'appearance.backdropIntensity',
    control: { kind: 'slider', min: 10, max: 100, step: 5, readout: 'percent' },
    visible: glowShown,
  },
  {
    id: 'backdrop-dot-size',
    page: 'appearance',
    card: 'backdrop',
    label: t('backdropDotSize'),
    setting: 'appearance.backdropDotSize',
    control: {
      kind: 'choice',
      // The stored 3, 4 or 5 draws a grain of 2, 3 or 4 px: the label says what is drawn.
      options: [3, 4, 5].map((value) => ({ value, label: pxWords(value - 1) })),
    },
    visible: glowShown,
  },
  {
    id: 'backdrop-color',
    page: 'appearance',
    card: 'backdrop',
    label: t('backdropColor'),
    setting: 'appearance.backdropColor',
    control: {
      kind: 'choice',
      options: [
        { value: 'ink', label: t('backdropInk') },
        { value: 'accent', label: t('backdropAccent') },
      ],
    },
    // In Mono the accent is the ink: there is nothing to choose.
    visible: (context) => glowShown(context) && context.get('appearance.accent') !== 'mono',
  },
];

// ------------------------------------------- shortcuts, accounts, models, code

const liveCards: readonly CardSpec[] = [
  { id: 'list', page: 'shortcuts', component: 'shortcuts.list' },
  { id: 'tools', page: 'accounts', component: 'accounts.tools' },
  { id: 'defaults', page: 'models', component: 'models.defaults' },
  { id: 'writer', page: 'models', label: t('cardWriter') },
  { id: 'executables', page: 'models', component: 'models.executables' },
  {
    id: 'project',
    page: 'code',
    component: 'code.project',
    visible: (context) => context.has('projects'),
  },
];

const modelsRows: readonly RowSpec[] = [
  {
    id: 'writer',
    page: 'models',
    card: 'writer',
    label: t('writer'),
    setting: 'sessions.writerProvider',
    tooltip: t('writerTip'),
    control: { kind: 'custom', component: 'models.writer' },
    keywords: {
      en: ['titles', 'commit messages', 'branch names', 'pull request'],
      es: ['títulos', 'mensajes de commit', 'nombres de ramas'],
    },
  },
];

// ---------------------------------------------------------------------- git

const gitCards: readonly CardSpec[] = [
  { id: 'hosting', page: 'git' },
  { id: 'identity', page: 'git', label: t('cardIdentity') },
  { id: 'branches', page: 'git', label: t('cardBranches') },
  { id: 'worktrees', page: 'git', label: t('cardWorktrees') },
  // A project's own worktree settings, behind the page's scope switch.
  {
    id: 'project',
    page: 'git',
    component: 'git.project',
    visible: (context) => context.has('repositories'),
  },
  { id: 'pull-requests', page: 'git', label: t('cardPullRequests') },
];

const gitRows: readonly RowSpec[] = [
  {
    id: 'github',
    page: 'git',
    card: 'hosting',
    label: t('github'),
    control: { kind: 'custom', component: 'git.github' },
    keywords: {
      en: ['connect', 'token', 'account', 'sign in', 'hosting'],
      es: ['conectar', 'token', 'cuenta', 'iniciar sesión'],
    },
  },
  {
    id: 'name',
    page: 'git',
    card: 'identity',
    label: t('gitName'),
    helper: t('gitIdentityHelper'),
    control: { kind: 'custom', component: 'git.identityName' },
    keywords: { en: ['author', 'user.name', 'commits'], es: ['autor', 'user.name', 'commits'] },
  },
  {
    id: 'email',
    page: 'git',
    card: 'identity',
    label: t('gitEmail'),
    control: { kind: 'custom', component: 'git.identityEmail' },
    keywords: { en: ['author', 'user.email', 'mail'], es: ['autor', 'user.email', 'email'] },
  },
  {
    id: 'branch-prefix',
    page: 'git',
    card: 'branches',
    label: t('branchPrefix'),
    setting: 'git.branchPrefix',
    tooltip: t('branchPrefixTip'),
    control: { kind: 'text', placeholder: t('branchPrefixPlaceholder'), mono: true },
  },
  {
    id: 'fetch',
    page: 'git',
    card: 'branches',
    label: t('fetchMinutes'),
    setting: 'git.fetchMinutes',
    tooltip: t('fetchTip'),
    control: {
      kind: 'choice',
      look: 'select',
      options: minuteOptions([0, 1, 3, 5, 15, 30, 60], t('off')),
    },
    keywords: { en: ['interval', 'pull', 'sync'], es: ['intervalo', 'sincronizar', 'fetch'] },
  },
  {
    id: 'worktree-cleanup',
    page: 'git',
    card: 'worktrees',
    label: t('worktreeCleanup'),
    setting: 'git.worktreeCleanup',
    tooltip: t('worktreeCleanupTip'),
    control: {
      kind: 'choice',
      options: [
        { value: 'whenSafe', label: t('cleanupWhenSafe') },
        { value: 'never', label: t('cleanupNever') },
      ],
    },
    keywords: { en: ['cleanup', 'delete', 'archive'], es: ['limpieza', 'borrar', 'archivar'] },
  },
  {
    id: 'worktrees-folder',
    page: 'git',
    card: 'worktrees',
    label: t('worktreeFolder'),
    control: { kind: 'custom', component: 'git.worktrees', layout: 'stack' },
    keywords: {
      en: ['size', 'disk', 'space', 'clean up', 'location'],
      es: ['tamaño', 'disco', 'espacio', 'limpiar', 'ubicación'],
    },
  },
  {
    id: 'merge-method',
    page: 'git',
    card: 'pull-requests',
    label: t('mergeMethod'),
    setting: 'hosting.mergeMethod',
    tooltip: t('mergeMethodTip'),
    control: {
      kind: 'choice',
      options: [
        { value: 'squash', label: t('mergeSquash') },
        { value: 'merge', label: t('mergeMerge') },
        { value: 'rebase', label: t('mergeRebase') },
      ],
    },
  },
  {
    id: 'open-as-draft',
    page: 'git',
    card: 'pull-requests',
    label: t('openAsDraft'),
    setting: 'hosting.openAsDraft',
    control: { kind: 'toggle' },
  },
  {
    id: 'delete-branch',
    page: 'git',
    card: 'pull-requests',
    label: t('deleteBranchOnMerge'),
    setting: 'hosting.deleteBranchOnMerge',
    control: { kind: 'toggle' },
  },
];

// ------------------------------------------------------------------ browser

const browserCards: readonly CardSpec[] = [
  { id: 'tabs', page: 'browser', label: t('cardTabs') },
  { id: 'agents', page: 'browser', label: t('cardBrowserAgents') },
];

const browserRows: readonly RowSpec[] = [
  {
    id: 'sleep-after',
    page: 'browser',
    card: 'tabs',
    label: t('sleepAfter'),
    setting: 'browser.sleepAfterMinutes',
    tooltip: t('sleepTip'),
    control: {
      kind: 'choice',
      look: 'select',
      options: minuteOptions([5, 15, 30, 60, 0], t('never')),
    },
    keywords: { en: ['memory', 'unload', 'suspend'], es: ['memoria', 'descargar', 'suspender'] },
  },
  {
    id: 'memory',
    page: 'browser',
    card: 'tabs',
    label: t('tabMemory'),
    control: { kind: 'custom', component: 'browser.memory' },
    keywords: { en: ['ram', 'cpu'], es: ['ram', 'cpu'] },
  },
  {
    id: 'code-tools',
    page: 'browser',
    card: 'agents',
    label: t('codeTools'),
    setting: 'browser.codeTools',
    tooltip: t('codeToolsTip'),
    control: { kind: 'toggle' },
    keywords: { en: ['agent', 'automation'], es: ['agente', 'automatización'] },
  },
  {
    id: 'code-mode',
    page: 'browser',
    card: 'agents',
    label: t('codeMode'),
    setting: 'browser.codeMode',
    control: {
      kind: 'choice',
      look: 'select',
      options: [
        { value: 'ask', label: t('codeModeAsk') },
        { value: 'guided', label: t('codeModeGuided') },
        { value: 'free', label: t('codeModeFree'), helper: t('codeModeFreeHelper') },
      ],
    },
    visible: (context) => context.get('browser.codeTools'),
    keywords: { en: ['permission', 'approve', 'policy'], es: ['permiso', 'aprobar', 'política'] },
  },
];

// ------------------------------------------------ privacy, advanced, about

const systemCards: readonly CardSpec[] = [
  { id: 'network', page: 'privacy', component: 'privacy.statement' },
  { id: 'sites', page: 'privacy', label: t('cardSites'), component: 'privacy.sites' },
  { id: 'data', page: 'privacy', label: t('cardData') },
  { id: 'tools', page: 'advanced', label: t('cardSessions') },
  { id: 'reset', page: 'advanced' },
  // The page opens with the app's mark beside its name, right above the version.
  { id: 'identity', page: 'about', component: 'about.identity' },
  { id: 'app', page: 'about' },
  { id: 'folders', page: 'about' },
  { id: 'more', page: 'about' },
];

const systemRows: readonly RowSpec[] = [
  {
    id: 'settings-file',
    page: 'privacy',
    card: 'data',
    label: t('exportSettings'),
    control: { kind: 'custom', component: 'privacy.settingsFile' },
    keywords: { en: ['export', 'import', 'backup'], es: ['exportar', 'importar', 'copia'] },
  },
  {
    id: 'recent-models',
    page: 'privacy',
    card: 'data',
    label: t('recentModels'),
    // No `setting` here: the row's own Clear button is the reset, and a reset glyph beside the
    // name would say it twice.
    control: { kind: 'custom', component: 'privacy.recentModels' },
    visible: (context) => Object.keys(context.get('composer.recentModels')).length > 0,
    keywords: { en: ['clear', 'history'], es: ['limpiar', 'historial'] },
  },
  {
    id: 'archived-threads',
    page: 'privacy',
    card: 'data',
    label: t('archivedThreads'),
    control: { kind: 'custom', component: 'privacy.archivedThreads' },
    visible: (context) => context.has('archived-threads'),
    keywords: { en: ['delete', 'clear', 'conversations'], es: ['borrar', 'conversaciones'] },
  },
  {
    id: 'idle-close',
    page: 'advanced',
    card: 'tools',
    label: t('idleClose'),
    setting: 'sessions.idleCloseMinutes',
    tooltip: t('idleCloseTip'),
    control: {
      kind: 'choice',
      look: 'select',
      options: minuteOptions([1, 5, 10, 30, 60, 0], t('never')),
    },
    keywords: { en: ['session', 'process', 'memory'], es: ['sesión', 'proceso', 'memoria'] },
  },
  {
    id: 'reset-all',
    page: 'advanced',
    card: 'reset',
    label: t('resetAll'),
    control: { kind: 'custom', component: 'advanced.resetAll' },
    keywords: { en: ['defaults', 'restore'], es: ['valores por defecto', 'restaurar'] },
  },
  {
    id: 'version',
    page: 'about',
    card: 'app',
    label: t('version'),
    control: { kind: 'custom', component: 'about.version' },
    keywords: { en: ['build', 'release'], es: ['compilación'] },
  },
  {
    id: 'runtime',
    page: 'about',
    card: 'app',
    label: t('runtime'),
    control: { kind: 'custom', component: 'about.runtime', layout: 'stack' },
    keywords: { en: ['electron', 'chromium', 'node', 'sqlite'], es: ['electron', 'chromium'] },
  },
  {
    id: 'data-folder',
    page: 'about',
    card: 'folders',
    label: t('dataFolder'),
    control: { kind: 'custom', component: 'about.dataFolder' },
    keywords: { en: ['storage', 'database', 'open folder'], es: ['almacenamiento', 'abrir'] },
  },
  {
    id: 'logs',
    page: 'about',
    card: 'folders',
    label: t('logsFolder'),
    control: { kind: 'custom', component: 'about.logsFolder' },
    keywords: { en: ['log files', 'open folder'], es: ['archivos de registro', 'abrir'] },
  },
  {
    id: 'licenses',
    page: 'about',
    card: 'more',
    label: t('licenses'),
    control: { kind: 'custom', component: 'about.licenses', layout: 'stack' },
    keywords: { en: ['open source', 'fonts', 'dependencies'], es: ['código abierto', 'fuentes'] },
  },
  {
    id: 'diagnostics',
    page: 'about',
    card: 'more',
    label: t('diagnostics'),
    control: { kind: 'custom', component: 'about.diagnostics' },
    keywords: { en: ['copy', 'report', 'support'], es: ['copiar', 'informe', 'soporte'] },
  },
];

/**
 * Every card, in page order. APPEND-ONLY for features that ship with the app:
 * add your list at the end, keep the others as they are.
 */
export const CARDS: readonly CardSpec[] = [
  ...generalCards,
  ...appearanceCards,
  ...liveCards,
  ...gitCards,
  ...browserCards,
  ...systemCards,
];

/** Every row. APPEND-ONLY, like `CARDS`. */
export const ROWS: readonly RowSpec[] = [
  ...generalRows,
  ...appearanceRows,
  ...modelsRows,
  ...gitRows,
  ...browserRows,
  ...systemRows,
];
