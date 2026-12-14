import { defineStrings } from '../../shared/i18n';

/** Words the browser domain shows the person: approval requests and their choices. */
export const browserStrings = defineStrings({
  en: {
    openSite: (host: string) => `Open ${host}?`,
    /** A purchase the agent asks to make: the total and the seller, as the page shows them. */
    spendTitle: (total: string, seller: string) => `Pay ${total} to ${seller}?`,
    openSiteDetail: (who: string, url: string) => `${who} wants to open ${url}`,
    act: (verb: string, name: string, host: string) =>
      name === '' ? `${verb} on ${host}?` : `${verb} “${name}” on ${host}?`,
    verbClick: 'Click',
    verbPress: 'Press',
    verbType: 'Type into',
    verbSelect: 'Choose in',
    purchase: 'This looks like a purchase',
    send: 'This looks like it sends a message or posts something',
    delete: 'This looks like it deletes something',
    account: 'This looks like an account or security change',
    submit: 'This submits a form',
    submitSensitive: 'This submits a form with personal or payment data',
    upload: (count: number, host: string) =>
      count === 1 ? `Upload a file to ${host}?` : `Upload ${count} files to ${host}?`,
    uploadDetail: (files: string) => files,
    evaluate: (host: string) => `Run a script on ${host}?`,
    evaluateDetail: (code: string) => code,
    allow: 'Allow',
    allowForSite: 'Always allow on this site',
    deny: 'Deny',
  },
  es: {
    openSite: (host: string) => `¿Abrir ${host}?`,
    spendTitle: (total: string, seller: string) => `¿Pagar ${total} a ${seller}?`,
    openSiteDetail: (who: string, url: string) => `${who} quiere abrir ${url}`,
    act: (verb: string, name: string, host: string) =>
      name === '' ? `¿${verb} en ${host}?` : `¿${verb} “${name}” en ${host}?`,
    verbClick: 'Hacer clic en',
    verbPress: 'Presionar',
    verbType: 'Escribir en',
    verbSelect: 'Elegir en',
    purchase: 'Parece una compra',
    send: 'Parece que envía un mensaje o publica algo',
    delete: 'Parece que elimina algo',
    account: 'Parece un cambio de cuenta o de seguridad',
    submit: 'Envía un formulario',
    submitSensitive: 'Envía un formulario con datos personales o de pago',
    upload: (count: number, host: string) =>
      count === 1 ? `¿Subir un archivo a ${host}?` : `¿Subir ${count} archivos a ${host}?`,
    uploadDetail: (files: string) => files,
    evaluate: (host: string) => `¿Ejecutar un script en ${host}?`,
    evaluateDetail: (code: string) => code,
    allow: 'Permitir',
    allowForSite: 'Permitir siempre en este sitio',
    deny: 'Denegar',
  },
});
