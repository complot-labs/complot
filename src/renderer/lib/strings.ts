import { defineStrings } from '../../shared/i18n';

/**
 * What a person reads when the app asked its own engine for something and no answer came: every
 * part of the interface that shows a failure's reason shows these, never the name of the call.
 */
export const hostStrings = defineStrings({
  en: {
    timeout: 'This is taking too long. Try again.',
    disconnected: 'The app’s engine restarted. Try again.',
  },
  es: {
    timeout: 'Está tardando demasiado. Intentar de nuevo.',
    disconnected: 'El motor de la app se reinició. Intentar de nuevo.',
  },
});
