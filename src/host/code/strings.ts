import { defineStrings } from '../../shared/i18n';

/** The few words this domain writes into a thread itself. */
export const codeHostStrings = defineStrings({
  en: {
    setupFailed: (exitCode: number | null) =>
      exitCode === null
        ? 'The setup script did not finish. The worktree may be missing what it installs.'
        : `The setup script failed (exit code ${exitCode}). The worktree may be missing what it installs.`,
  },
  es: {
    setupFailed: (exitCode: number | null) =>
      exitCode === null
        ? 'El script de preparación no terminó. Puede que al worktree le falte lo que instala.'
        : `El script de preparación falló (código de salida ${exitCode}). Puede que al worktree le falte lo que instala.`,
  },
});
