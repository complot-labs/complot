import { defineStrings } from '../../shared/i18n';

/** The few words this domain writes into a thread itself. */
export const codeHostStrings = defineStrings({
  en: {
    /** Why a message did not go: the thread's worktree was removed and could not be made again. */
    folderNotMade: 'This thread’s folder could not be made again',
    setupFailed: (exitCode: number | null) =>
      exitCode === null
        ? 'The setup script did not finish. The worktree may be missing what it installs.'
        : `The setup script failed (exit code ${exitCode}). The worktree may be missing what it installs.`,
    changesLeft: (count: number) =>
      count === 1
        ? 'One uncommitted file of the project folder was too large to bring into this copy'
        : `${count} uncommitted files of the project folder were too large to bring into this copy`,
    /** A message written while the copy was made, refused after the first one went. */
    notSent: (words: string) => `This message was not sent: ${words}`,
  },
  es: {
    folderNotMade: 'No se pudo volver a crear la carpeta de este hilo',
    setupFailed: (exitCode: number | null) =>
      exitCode === null
        ? 'El script de preparación no terminó. Puede que al worktree le falte lo que instala.'
        : `El script de preparación falló (código de salida ${exitCode}). Puede que al worktree le falte lo que instala.`,
    changesLeft: (count: number) =>
      count === 1
        ? 'Un archivo sin confirmar de la carpeta del proyecto era demasiado grande para traerlo a esta copia'
        : `${count} archivos sin confirmar de la carpeta del proyecto eran demasiado grandes para traerlos a esta copia`,
    notSent: (words: string) => `Este mensaje no se envió: ${words}`,
  },
});
