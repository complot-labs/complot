import { defineStrings } from '../../../shared/i18n';

export const terminalStrings = defineStrings({
  en: {
    exited: 'Process exited',
    exitedWithCode: (code: number) => `Process exited with code ${code}`,
    unavailable: 'This terminal is no longer available',
  },
  es: {
    exited: 'El proceso terminó',
    exitedWithCode: (code: number) => `El proceso terminó con el código ${code}`,
    unavailable: 'Esta terminal ya no está disponible',
  },
});
