import { schemaStrings, t } from './strings';
import type { PageGroup, PageId, PageSpec, Words } from './types';

/**
 * The pages of Settings, in navigation order. A page is listed here once and
 * for all; it appears in the dialog only while something fills it (a row of
 * the schema, or a section another feature registered for it).
 */
export const PAGES: readonly PageSpec[] = [
  {
    id: 'general',
    group: 'app',
    icon: 'settings-2',
    label: t('pageGeneral'),
    keywords: { en: ['preferences', 'options'], es: ['preferencias', 'opciones', 'ajustes'] },
  },
  {
    id: 'appearance',
    group: 'app',
    icon: 'palette',
    label: t('pageAppearance'),
    keywords: { en: ['look', 'colors', 'display'], es: ['aspecto', 'colores', 'pantalla'] },
  },
  {
    id: 'shortcuts',
    group: 'app',
    icon: 'keyboard',
    label: t('pageShortcuts'),
    keywords: {
      en: ['keyboard', 'keys', 'keybindings', 'hotkeys'],
      es: ['teclado', 'teclas', 'combinaciones'],
    },
  },
  {
    id: 'notifications',
    group: 'app',
    icon: 'bell',
    label: t('pageNotifications'),
    keywords: { en: ['sounds', 'alerts'], es: ['sonidos', 'avisos'] },
  },
  {
    id: 'phone',
    group: 'app',
    icon: 'smartphone',
    label: t('pagePhone'),
    keywords: {
      en: ['remote', 'iphone', 'android', 'tailscale', 'qr'],
      es: ['remoto', 'celular', 'móvil', 'iphone', 'android', 'tailscale', 'qr'],
    },
  },
  {
    id: 'accounts',
    group: 'ai',
    icon: 'circle-user',
    label: t('pageAccounts'),
    keywords: {
      en: ['usage', 'limits', 'plan', 'sign in', 'subscription', 'quota'],
      es: ['uso', 'límites', 'plan', 'iniciar sesión', 'suscripción', 'cuota'],
    },
  },
  {
    id: 'models',
    group: 'ai',
    icon: 'sparkles',
    label: t('pageModels'),
    keywords: { en: ['effort', 'access', 'permissions'], es: ['esfuerzo', 'acceso', 'permisos'] },
  },
  { id: 'agents', group: 'ai', icon: 'bot', label: t('pageAgents') },
  {
    id: 'apps',
    group: 'ai',
    icon: 'plug',
    label: t('pageApps'),
    keywords: { en: ['connections', 'servers'], es: ['conexiones', 'servidores'] },
  },
  {
    id: 'code',
    group: 'code',
    icon: 'code',
    label: t('pageCode'),
    keywords: { en: ['projects', 'threads'], es: ['proyectos', 'hilos'] },
  },
  {
    id: 'git',
    group: 'code',
    icon: 'git-branch',
    label: t('pageGit'),
    keywords: {
      en: ['github', 'branches', 'worktrees', 'pull requests', 'commits'],
      es: ['github', 'ramas', 'worktrees', 'pull requests', 'commits'],
    },
  },
  {
    id: 'terminal',
    group: 'code',
    icon: 'square-terminal',
    label: t('pageTerminal'),
    keywords: { en: ['shell', 'console'], es: ['shell', 'consola'] },
  },
  {
    id: 'browser',
    group: 'code',
    icon: 'globe',
    label: t('pageBrowser'),
    keywords: { en: ['tabs', 'web', 'sites'], es: ['pestañas', 'web', 'sitios'] },
  },
  {
    id: 'voice',
    group: 'system',
    icon: 'mic',
    label: t('pageVoice'),
    keywords: {
      en: ['dictation', 'microphone', 'speech'],
      es: ['dictado', 'micrófono', 'habla'],
    },
  },
  {
    id: 'privacy',
    group: 'system',
    icon: 'shield',
    label: t('pagePrivacy'),
    keywords: {
      en: ['data', 'export', 'import', 'delete', 'clear'],
      es: ['datos', 'exportar', 'importar', 'borrar', 'limpiar'],
    },
  },
  { id: 'advanced', group: 'system', icon: 'wrench', label: t('pageAdvanced') },
  {
    id: 'about',
    group: 'system',
    icon: 'info',
    label: t('pageAbout'),
    keywords: {
      en: ['version', 'licenses', 'logs', 'diagnostics'],
      es: ['versión', 'licencias', 'registros', 'diagnóstico'],
    },
  },
];

/** The heading of a navigation group: every group after the first, which the dialog opens on. */
export const GROUP_LABELS: Readonly<Partial<Record<PageGroup, Words>>> = {
  ai: (language) => schemaStrings[language].groupAi,
  code: (language) => schemaStrings[language].groupCode,
  system: (language) => schemaStrings[language].groupSystem,
};

export function pageOf(id: PageId): PageSpec {
  const page = PAGES.find((candidate) => candidate.id === id);
  if (page === undefined) throw new Error(`Unknown settings page: ${id}`);
  return page;
}
