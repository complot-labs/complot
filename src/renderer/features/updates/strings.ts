import { defineStrings } from '../../../shared/i18n';

export const updateStrings = defineStrings({
  en: {
    section: 'Welcome and updates',
    updates: 'Updates',
    notChecked: 'Not checked yet',
    notSetUp: 'Not set up in this build',
    notSetUpTip: 'This copy never looks for updates. A newer version is installed by hand.',
    checkedAt: (when: string) => `Up to date · checked ${when}`,
    checking: 'Looking for an update…',
    downloading: (version: string) => `Downloading ${version}…`,
    downloadingPercent: (version: string, percent: number) =>
      `Downloading ${version} · ${percent} %`,
    ready: (version: string) => `Version ${version} is ready`,
    failed: 'The last check did not work',
    check: 'Check now',
    restart: 'Restart to update',
    restartTip: 'Asks first when something is still working',
    welcome: 'Welcome screen',
    welcomeShow: 'Show again',
    welcomeTip: 'Your tools, your first project and how the app looks, in three short steps',
  },
  es: {
    section: 'Bienvenida y actualizaciones',
    updates: 'Actualizaciones',
    notChecked: 'Aún sin verificar',
    notSetUp: 'No configuradas en esta compilación',
    notSetUpTip: 'Esta copia nunca busca actualizaciones. Una versión nueva se instala a mano.',
    checkedAt: (when: string) => `Al día · verificado ${when}`,
    checking: 'Buscando una actualización…',
    downloading: (version: string) => `Descargando ${version}…`,
    downloadingPercent: (version: string, percent: number) =>
      `Descargando ${version} · ${percent} %`,
    ready: (version: string) => `La versión ${version} está lista`,
    failed: 'La última verificación no funcionó',
    check: 'Buscar ahora',
    restart: 'Reiniciar para actualizar',
    restartTip: 'Pregunta antes si algo sigue en marcha',
    welcome: 'Pantalla de bienvenida',
    welcomeShow: 'Mostrar de nuevo',
    welcomeTip: 'Herramientas, primer proyecto y apariencia, en tres pasos breves',
  },
});
