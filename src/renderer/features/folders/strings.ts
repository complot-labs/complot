import { defineStrings } from '../../../shared/i18n';

/** The words of a folder named in an answer. */
export const folderStrings = defineStrings({
  en: {
    /** What a reader hears on the chip: that it is a folder, and where. */
    folder: (path: string) => `Folder ${path}`,
    notFound: (path: string) => `${path} was not found`,
    openFailed: (name: string, why: string) => `Could not open ${name}: ${why}`,
  },
  es: {
    folder: (path: string) => `Carpeta ${path}`,
    notFound: (path: string) => `No se encontró ${path}`,
    openFailed: (name: string, why: string) => `No se pudo abrir ${name}: ${why}`,
  },
});
