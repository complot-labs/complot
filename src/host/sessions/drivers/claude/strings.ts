import { defineStrings } from '../../../../shared/i18n';

/** The few words the Claude driver writes itself: reasons, choice labels and the names of its controls. */
export const claudeStrings = defineStrings({
  en: {
    notInstalled: 'Claude Code is not installed. Install it, then check again.',
    overrideMissing: (path: string) => `The path set in Settings does not exist: ${path}`,
    signedOut: 'Claude Code is not signed in',
    checkFailed: (detail: string) => `Claude Code did not answer: ${detail}`,
    limitsApiKey: 'Claude Code reports its usage only when signed in with a Claude plan',
    limitsOtherProvider: 'Claude Code does not report its usage for this type of account',
    limitsNone: 'Claude Code does not report its usage for this account',
    usageUnread: 'Claude Code did not give its usage report',
    autoOff: 'Auto mode is turned off in your Claude Code settings',
    autoModel: 'This model does not support auto mode',
    // The controls' names; their values are the tool's own words.
    model: 'Model',
    effort: 'Effort',
    permissionMode: 'Permission mode',
    allow: 'Allow',
    allowAlways: (rules: string) => `Always allow ${rules}`,
    allowMode: (mode: string) => `Allow and switch to ${mode}`,
    allowDirectories: (dirs: string) => `Always allow access to ${dirs}`,
    deny: 'Deny',
    planApprove: 'Start',
    planKeep: 'Keep planning',
    planTitle: 'Plan',
    denied: 'The person declined this action',
    interrupted: 'The person stopped the turn',
    compacted: 'The conversation was compacted to free context',
    limitReached: 'The usage limit was reached',
    processExited: (code: string) => `Claude Code exited (${code})`,
    /** Why a turn nobody watched was ended. */
    silent: (minutes: number) =>
      `Claude Code said nothing for ${minutes === 1 ? '1 minute' : `${minutes} minutes`}`,
  },
  es: {
    notInstalled: 'Claude Code no está instalado. Instalarlo y volver a verificar.',
    overrideMissing: (path: string) => `La ruta indicada en Configuración no existe: ${path}`,
    signedOut: 'Claude Code no tiene la sesión iniciada',
    checkFailed: (detail: string) => `Claude Code no respondió: ${detail}`,
    limitsApiKey: 'Claude Code informa de su uso solo con la sesión iniciada en un plan de Claude',
    limitsOtherProvider: 'Claude Code no informa de su uso con este tipo de cuenta',
    limitsNone: 'Claude Code no informa de su uso con esta cuenta',
    usageUnread: 'Claude Code no entregó su informe de uso',
    autoOff: 'El modo auto está desactivado en la configuración de Claude Code',
    autoModel: 'Este modelo no admite el modo auto',
    model: 'Modelo',
    effort: 'Esfuerzo',
    permissionMode: 'Modo de permisos',
    allow: 'Permitir',
    allowAlways: (rules: string) => `Permitir siempre ${rules}`,
    allowMode: (mode: string) => `Permitir y cambiar a ${mode}`,
    allowDirectories: (dirs: string) => `Permitir siempre el acceso a ${dirs}`,
    deny: 'Denegar',
    planApprove: 'Empezar',
    planKeep: 'Seguir planificando',
    planTitle: 'Plan',
    denied: 'La persona rechazó esta acción',
    interrupted: 'La persona detuvo el turno',
    compacted: 'La conversación se compactó para liberar contexto',
    limitReached: 'Se alcanzó el límite de uso',
    processExited: (code: string) => `Claude Code terminó (${code})`,
    silent: (minutes: number) =>
      `Claude Code no dijo nada en ${minutes === 1 ? '1 minuto' : `${minutes} minutos`}`,
  },
});

export type ClaudeStrings = (typeof claudeStrings)['en'];
