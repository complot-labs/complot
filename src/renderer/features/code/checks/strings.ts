import { defineStrings } from '../../../../shared/i18n';

/** The project's own checks: the piece on a turn's footer, its detail, and the project's card. */
export const checksStrings = defineStrings({
  en: {
    checking: 'Checking',
    passed: 'Checks passed',
    failed: (count: number) => (count === 1 ? '1 check failed' : `${count} checks failed`),
    slow: (count: number) =>
      count === 1 ? '1 check took too long' : `${count} checks took too long`,
    openChecks: 'Open the checks',
    sendToAgent: 'Send to agent',
    sent: 'Sent to agent',
    runTests: 'Run tests',

    checks: 'Checks',
    runAgain: 'Run again',
    stop: 'Stop',
    close: 'Close',
    statusPassed: 'Passed',
    statusFailed: 'Failed',
    statusSlow: 'Took too long',
    statusStopped: 'Stopped',
    statusWaiting: 'Waiting',
    statusRunning: 'Running',
    exitCode: (code: number) => `Exit code ${code}`,
    noOutput: 'It printed nothing',
    earlierLines: (count: number) =>
      count === 1 ? '1 earlier line' : `${count.toLocaleString('en')} earlier lines`,
    copyOutput: 'Copy output',
    moreLines: (count: number) => (count === 1 ? '1 more line' : `${count} more lines`),
    fewerLines: 'Fewer lines',

    card: 'Checks',
    useFound: 'Use the ones found in the project',
    tests: 'Tests',
    addCheck: 'Add check',
    checkName: 'Name',
    checkCommand: 'Command',
    removeCheck: (name: string) => `Remove “${name}”`,
    testsAfterTurn: 'Run tests after each turn',
    testsAfterTurnTip:
      'A test may write to a database or take minutes. Off, tests run with one press on the turn.',
    sendFailures: 'Send failures to the agent',
    sendFailuresTip:
      'A failed check goes to the thread’s agent by itself, at most twice per message you send. Each one is a turn of your plan.',
  },
  es: {
    checking: 'Verificando',
    passed: 'Verificaciones aprobadas',
    failed: (count: number) =>
      count === 1 ? '1 verificación falló' : `${count} verificaciones fallaron`,
    slow: (count: number) =>
      count === 1 ? '1 verificación tardó demasiado' : `${count} verificaciones tardaron demasiado`,
    openChecks: 'Abrir las verificaciones',
    sendToAgent: 'Enviar al agente',
    sent: 'Enviado al agente',
    runTests: 'Ejecutar pruebas',

    checks: 'Verificaciones',
    runAgain: 'Volver a ejecutar',
    stop: 'Detener',
    close: 'Cerrar',
    statusPassed: 'Aprobada',
    statusFailed: 'Falló',
    statusSlow: 'Tardó demasiado',
    statusStopped: 'Detenida',
    statusWaiting: 'En espera',
    statusRunning: 'En curso',
    exitCode: (code: number) => `Código de salida ${code}`,
    noOutput: 'No mostró nada',
    earlierLines: (count: number) =>
      count === 1 ? '1 línea anterior' : `${count.toLocaleString('es')} líneas anteriores`,
    copyOutput: 'Copiar la salida',
    moreLines: (count: number) => (count === 1 ? '1 línea más' : `${count} líneas más`),
    fewerLines: 'Menos líneas',

    card: 'Verificaciones',
    useFound: 'Usar las encontradas en el proyecto',
    tests: 'Pruebas',
    addCheck: 'Agregar verificación',
    checkName: 'Nombre',
    checkCommand: 'Comando',
    removeCheck: (name: string) => `Quitar «${name}»`,
    testsAfterTurn: 'Ejecutar pruebas después de cada turno',
    testsAfterTurnTip:
      'Una prueba puede escribir en una base de datos o tardar minutos. Desactivado, las pruebas se ejecutan desde el turno.',
    sendFailures: 'Enviar las fallas al agente',
    sendFailuresTip:
      'Una verificación que falla va sola al agente del hilo, como mucho dos veces por cada mensaje enviado. Cada una es un turno del plan.',
  },
});
