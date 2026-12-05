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
    empty: 'empty',
    retry: 'Try again',
    refresh: 'Refresh',
    updated: 'Updated',
    paletteGroup: 'Settings',
  },
  es: {
    title: 'Ajustes',
    openSettings: 'Abrir ajustes',
    close: 'Cerrar',
    pages: 'Páginas',
    search: 'Buscar en ajustes',
    searchResults: 'Resultados',
    noResults: (query: string) => `Nada coincide con «${query}»`,
    on: 'Activado',
    off: 'Desactivado',
    empty: 'vacío',
    retry: 'Reintentar',
    refresh: 'Actualizar',
    updated: 'Actualizado',
    paletteGroup: 'Ajustes',
  },
});
