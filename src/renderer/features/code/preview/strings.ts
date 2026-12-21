import { defineStrings } from '../../../../shared/i18n';

/** The preview's words. A project's own name and its script's command are never translated. */
export const previewStrings = defineStrings({
  en: {
    preview: 'Preview',
    showPreview: 'Show the preview',
    newPreview: 'New in the preview',
    notRunning: 'The dev server is not running',
    start: 'Start',
    starting: 'Starting the dev server…',
    showTerminal: 'Show terminal',
    startFailed: 'The dev server could not start',
    autoPreview: 'Show previews automatically',
    autoPreviewHint: 'When a turn makes or changes a page, the side panel shows it',
  },
  es: {
    preview: 'Vista previa',
    showPreview: 'Mostrar la vista previa',
    newPreview: 'Novedades en la vista previa',
    notRunning: 'El servidor de desarrollo no está en marcha',
    start: 'Iniciar',
    starting: 'Iniciando el servidor de desarrollo…',
    showTerminal: 'Mostrar la terminal',
    startFailed: 'No se pudo iniciar el servidor de desarrollo',
    autoPreview: 'Mostrar las vistas previas automáticamente',
    autoPreviewHint: 'Cuando un turno crea o cambia una página, el panel lateral la muestra',
  },
});
