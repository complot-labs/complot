import { defineStrings } from '../../../../shared/i18n';
import type { StartProblem } from './lifecycle';

/** The Terminal tab's words. A shell's own label and a script's name are never translated. */
export const terminalTabStrings = defineStrings({
  en: {
    notStarted: 'No shell is running in this tab',
    start: 'Start terminal',
    starting: 'Starting the terminal…',
    run: 'Run a script',
    running: 'Running',
    split: 'Split',
    splitRight: 'Split right',
    splitDown: 'Split down',
    closePane: 'Close pane',
    resizePanes: 'Resize the panes',
    find: 'Find in terminal',
    expand: 'Expand terminal',
    showChat: 'Show the chat',
    newWith: 'New terminal with',
    chooseShell: 'Choose a shell',
    rename: 'Rename',
    renameLabel: 'Terminal name',
    clear: 'Clear',
    sendSelection: 'Send selection to message',
    kill: 'Kill',
    restart: 'Restart',
    close: 'Close',
    stop: 'Stop',
    closeTitle: 'Close this terminal?',
    closePaneTitle: 'Close this pane?',
    killTitle: 'Stop this terminal?',
    stopScriptTitle: (name: string) => `Stop ${name}?`,
    stillRunning: (command: string) => `“${command}” is still running and will be stopped`,
    runningIn: (terminal: string) =>
      `A command is still running in “${terminal}” and will be stopped`,
    commandsRunning: 'Two commands are still running and will be stopped',
    bothRunning: (first: string, second: string) =>
      `“${first}” and “${second}” are still running and will be stopped`,
    exited: 'Exited',
    exitedWithCode: (code: number) => `Exited with code ${code}`,
    notTyped: (command: string) =>
      `“${command}” was not typed: a command is running in this terminal`,
    openInBrowser: 'Open in the browser',
    dismiss: 'Dismiss',
    tryAgain: 'Try again',
    useDefaultShell: 'Use the default shell',
    problem: (kind: StartProblem) =>
      ({
        folder: 'The terminal could not start: its folder no longer exists',
        shell: 'The terminal could not start: this shell is not installed',
        noShell: 'The terminal could not start: no shell was found on this computer',
        tooMany: 'The terminal could not start: too many are open. Close one first.',
        spawn: 'The terminal could not start: the shell did not launch',
        other: 'The terminal could not start',
      })[kind],
  },
  es: {
    notStarted: 'No hay ningún shell abierto en esta pestaña',
    start: 'Iniciar terminal',
    starting: 'Iniciando la terminal…',
    run: 'Ejecutar un script',
    running: 'En ejecución',
    split: 'Dividir',
    splitRight: 'Dividir a la derecha',
    splitDown: 'Dividir hacia abajo',
    closePane: 'Cerrar el panel',
    resizePanes: 'Cambiar el tamaño de los paneles',
    find: 'Buscar en la terminal',
    expand: 'Expandir la terminal',
    showChat: 'Mostrar el chat',
    newWith: 'Nueva terminal con',
    chooseShell: 'Elegir un shell',
    rename: 'Renombrar',
    renameLabel: 'Nombre de la terminal',
    clear: 'Limpiar',
    sendSelection: 'Enviar la selección al mensaje',
    kill: 'Terminar',
    restart: 'Reiniciar',
    close: 'Cerrar',
    stop: 'Detener',
    closeTitle: '¿Cerrar esta terminal?',
    closePaneTitle: '¿Cerrar este panel?',
    killTitle: '¿Detener esta terminal?',
    stopScriptTitle: (name: string) => `¿Detener ${name}?`,
    stillRunning: (command: string) => `«${command}» sigue en ejecución y se detendrá`,
    runningIn: (terminal: string) => `Un comando sigue en ejecución en «${terminal}» y se detendrá`,
    commandsRunning: 'Dos comandos siguen en ejecución y se detendrán',
    bothRunning: (first: string, second: string) =>
      `«${first}» y «${second}» siguen en ejecución y se detendrán`,
    exited: 'Terminó',
    exitedWithCode: (code: number) => `Terminó con el código ${code}`,
    notTyped: (command: string) =>
      `«${command}» no se escribió: hay un comando en ejecución en esta terminal`,
    openInBrowser: 'Abrir en el navegador',
    dismiss: 'Descartar',
    tryAgain: 'Reintentar',
    useDefaultShell: 'Usar el shell predeterminado',
    problem: (kind: StartProblem) =>
      ({
        folder: 'La terminal no pudo iniciarse: su carpeta ya no existe',
        shell: 'La terminal no pudo iniciarse: este shell no está instalado',
        noShell: 'La terminal no pudo iniciarse: no se encontró ningún shell en este equipo',
        tooMany:
          'La terminal no pudo iniciarse: hay demasiadas abiertas. Hay que cerrar una primero.',
        spawn: 'La terminal no pudo iniciarse: el shell no arrancó',
        other: 'La terminal no pudo iniciarse',
      })[kind],
  },
});

/**
 * What closing would stop, in words: one command, or the two of a split tab.
 * `named` is false when a label is only the terminal's name (the shell could
 * not tell what runs): the words then say that a command runs, not which.
 */
export function lostWords(
  s: {
    stillRunning(command: string): string;
    bothRunning(first: string, second: string): string;
    runningIn(terminal: string): string;
    readonly commandsRunning: string;
  },
  labels: readonly string[],
  named = true,
): string {
  const [first, second] = labels;
  if (first === undefined) return '';
  if (second === undefined) return named ? s.stillRunning(first) : s.runningIn(first);
  return named ? s.bothRunning(first, second) : s.commandsRunning;
}
