import { defineStrings } from '../../../../shared/i18n';

/** The Device tab's words. A phone's name and the server's own words are never translated. */
export const deviceStrings = defineStrings({
  en: {
    device: 'Device',
    looksFor: 'Looks for an Expo app here: the expo package and an app config',
    notRunning: 'The dev server is not running',
    start: 'Start',
    starting: 'Starting the dev server…',
    building: 'Building the app…',
    showTerminal: 'Show terminal',
    noWeb: 'Web support is not installed',
    installWeb: 'Install web support',
    rotate: 'Rotate',
    darkAppearance: 'Dark appearance',
    lightAppearance: 'Light appearance',
    reload: 'Reload',
    noInsets: 'This engine cannot tell the app its safe areas',
    startFailed: 'The dev server could not start',
  },
  es: {
    device: 'Dispositivo',
    looksFor: 'Busca una app de Expo aquí: el paquete expo y una configuración de app',
    notRunning: 'El servidor de desarrollo no está en marcha',
    start: 'Iniciar',
    starting: 'Iniciando el servidor de desarrollo…',
    building: 'Compilando la app…',
    showTerminal: 'Mostrar la terminal',
    noWeb: 'El soporte web no está instalado',
    installWeb: 'Instalar soporte web',
    rotate: 'Girar',
    darkAppearance: 'Apariencia oscura',
    lightAppearance: 'Apariencia clara',
    reload: 'Recargar',
    noInsets: 'Este motor no puede indicarle a la app sus áreas seguras',
    startFailed: 'No se pudo iniciar el servidor de desarrollo',
  },
});
