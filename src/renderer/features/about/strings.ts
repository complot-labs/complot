import { defineStrings } from '../../../shared/i18n';

/** Settings › About: the notices of what the app ships that others wrote. */
export const aboutStrings = defineStrings({
  en: {
    packages: (count: number) => `Built with ${count} open-source packages`,
    other: 'Fonts, speech models and the C runtime',
    noFile: (license: string) =>
      license === ''
        ? 'This package ships no license file and declares no license'
        : `This package ships no license file. It declares ${license}.`,
    failed: 'The notices could not be read',
  },
  es: {
    packages: (count: number) => `Hecha con ${count} paquetes de código abierto`,
    other: 'Fuentes, modelos de voz y el runtime de C',
    noFile: (license: string) =>
      license === ''
        ? 'Este paquete no incluye un archivo de licencia ni declara una licencia'
        : `Este paquete no incluye un archivo de licencia. Declara ${license}.`,
    failed: 'No se pudieron leer los avisos',
  },
});
