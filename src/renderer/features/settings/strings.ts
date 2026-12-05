import { defineStrings } from '../../../shared/i18n';

/** Words of the dialog itself. Each page keeps its own next to its components. */
export const settingsStrings = defineStrings({
  en: {
    title: 'Settings',
    openSettings: 'Open settings',
    close: 'Close',
    pages: 'Pages',
    search: 'Search settings',
    searchResults: 'Results',
    noResults: (query: string) => `Nothing matches "${query}"`,
    on: 'On',
    off: 'Off',
    empty: 'Empty',
    retry: 'Try again',
    refresh: 'Check again',
    updated: 'Updated',
    paletteGroup: 'Settings',
  },
  es: {
    title: 'Configuración',
    openSettings: 'Abrir configuración',
    close: 'Cerrar',
    pages: 'Páginas',
    search: 'Buscar en la configuración',
    searchResults: 'Resultados',
    noResults: (query: string) => `Nada coincide con «${query}»`,
    on: 'Activado',
    off: 'Desactivado',
    empty: 'Vacío',
    retry: 'Reintentar',
    refresh: 'Volver a verificar',
    updated: 'Actualizado',
    paletteGroup: 'Configuración',
  },
});
