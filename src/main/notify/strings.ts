import { defineStrings } from '../../shared/i18n';

/** Words main shows for notifications: the tray's groups and tooltip, the badge's description. */
export const notifyMainStrings = defineStrings({
  en: {
    needsYou: 'Needs you',
    working: 'Working',
    more: (count: number) => `${count} more`,
    summaryWorking: (count: number) => `${count} working`,
    summaryNeedsYou: (count: number) => `${count} needs you`,
    badge: (count: number) => (count === 1 ? '1 thing needs you' : `${count} things need you`),
  },
  es: {
    needsYou: 'Te espera',
    working: 'Trabajando',
    more: (count: number) => (count === 1 ? '1 más' : `${count} más`),
    summaryWorking: (count: number) => `${count} trabajando`,
    summaryNeedsYou: (count: number) => (count === 1 ? '1 te espera' : `${count} te esperan`),
    badge: (count: number) => (count === 1 ? '1 cosa te espera' : `${count} cosas te esperan`),
  },
});
