import { addressKind, type PolicyMode, type SiteRuleKind } from '../../shared/browser';

/**
 * The policy gate in front of every agent action. Pure decisions; asking the
 * person and remembering answers happen in the toolset.
 *
 * - `ask`: every navigation to a new site asks, and every action that
 *   submits, buys, sends, deletes or changes an account asks.
 * - `guided`: an agent's looking never asks: opening any page, reading,
 *   ordinary clicks, a search (main still refuses private network addresses
 *   to agents). In the person's own browser (a Code thread) a new site asks
 *   once, their local servers aside. Acting for the person always asks:
 *   purchases, sending, deletions, account or security changes, forms with
 *   personal or payment data, uploads.
 * - `free`: nothing asks (the interface marks it unrestricted).
 *
 * A site the person blocked is refused in every mode; a site they always
 * allow never asks. On a site the person signed in to in this browser, an
 * action that sends, deletes, buys or changes the account asks in every
 * mode, whatever rule the site has: it acts as the person. So does a script. Only an agent
 * whose level asks nothing (`asksNothing` with `free`) acts there without
 * asking: the person chose that level for it. On WhatsApp and Discord
 * (`asksEverySend`) not even that one: a send, a script or an upload asks
 * there every time.
 */

export type Consequence = 'purchase' | 'send' | 'delete' | 'account' | 'submit' | 'submitSensitive';

export interface GateInput {
  readonly mode: PolicyMode;
  readonly kind: 'navigate' | 'act' | 'upload' | 'evaluate';
  /** The site the call touches; `null` for a page with no web origin. */
  readonly origin: string | null;
  readonly rule: SiteRuleKind | null;
  /** Sites the person already approved in this session. */
  readonly approved: ReadonlySet<string>;
  readonly consequence: Consequence | null;
  /** The page is on a site the person signed in to in this browser. */
  readonly signedIn?: boolean;
  /** An agent whose level asks nothing (`shared/levels.ts`); counts only with `free`. */
  readonly asksNothing?: boolean;
  /** The browser is the person's own (a Code thread's), not an agent's. */
  readonly personal?: boolean;
}

export type GateDecision = 'allow' | 'ask' | 'deny';

/** What acting as the person on a signed-in site always asks before. */
const AS_THE_PERSON: ReadonlySet<Consequence> = new Set(['purchase', 'send', 'delete', 'account']);

export function decide(input: GateInput): GateDecision {
  if (input.rule === 'deny') return 'deny';
  if (asksEachTime(input)) return 'ask';
  if (input.mode === 'free' && input.asksNothing === true) return 'allow';
  if (
    input.kind === 'act' &&
    input.signedIn === true &&
    input.consequence !== null &&
    AS_THE_PERSON.has(input.consequence)
  ) {
    return 'ask';
  }
  // A script can send, delete or buy: on a signed-in site it is never less than those.
  if (input.kind === 'evaluate' && input.signedIn === true) return 'ask';
  if (input.mode === 'free' || input.rule === 'allow') return 'allow';
  switch (input.kind) {
    case 'navigate': {
      // An agent opening a page is looking, not acting: only its careful level asks per site.
      if (input.mode === 'guided' && input.personal !== true) return 'allow';
      if (input.origin === null || input.approved.has(input.origin)) return 'allow';
      // The person's own local servers (a dev server) are the point of a coding browser.
      if (input.mode === 'guided' && isLoopbackOrigin(input.origin)) return 'allow';
      return 'ask';
    }
    case 'act': {
      const c = input.consequence;
      if (c === null) return 'allow';
      if (input.mode === 'ask') return 'ask';
      return c === 'submit' ? 'allow' : 'ask';
    }
    case 'upload':
    case 'evaluate':
      return 'ask';
  }
}

/**
 * Sites whose terms forbid automating a person's own account: WhatsApp and
 * Discord. There a send asks the person every time, whatever the level, the
 * site's rule or an earlier answer, and the answer is never kept for the next
 * one (the toolset gives each its own key). Reading never asks.
 */
const EVERY_SEND: ReadonlySet<string> = new Set([
  'web.whatsapp.com',
  'discord.com',
  'ptb.discord.com',
  'canary.discord.com',
]);

export function asksEverySend(origin: string | null): boolean {
  if (origin === null) return false;
  try {
    const url = new URL(origin);
    return url.protocol === 'https:' && EVERY_SEND.has(url.hostname);
  } catch {
    return false;
  }
}

/** A call that asks every time on `asksEverySend`'s sites: a send, a script (it could send), an upload. */
export function asksEachTime(input: Pick<GateInput, 'kind' | 'origin' | 'consequence'>): boolean {
  return (
    asksEverySend(input.origin) &&
    ((input.kind === 'act' && input.consequence === 'send') ||
      input.kind === 'evaluate' ||
      input.kind === 'upload')
  );
}

/**
 * A key that sends what is being written: Control or Meta with Enter on many
 * mail and chat pages, and Enter alone (without Shift) on `asksEverySend`'s
 * sites, whose message box sends on Enter.
 */
export function sendsByKey(key: string, origin: string | null = null): boolean {
  const text = key.trim();
  if (asksEverySend(origin) && /^(enter|return)$/i.test(text)) return true;
  return /(^|\+)\s*(control|ctrl|meta|cmd|command)\s*\+\s*(enter|return)\s*$/i.test(text);
}

export function isLoopbackOrigin(origin: string): boolean {
  try {
    return addressKind(new URL(origin).hostname) === 'loopback';
  } catch {
    return false;
  }
}

// Words on a control that say what it does, in English, Spanish, Portuguese, French, German and
// Italian. Matched as whole words; a heuristic that errs toward asking.
export const words = (list: readonly string[]): RegExp =>
  new RegExp(`(?<![\\p{L}\\p{N}])(${list.join('|')})(?![\\p{L}\\p{N}])`, 'iu');

const PURCHASE = words([
  'buy',
  'buy now',
  'purchase',
  'pay',
  'pay now',
  'checkout',
  'check out',
  'place order',
  'order now',
  'complete order',
  'confirm order',
  'subscribe',
  'upgrade',
  'donate',
  'add funds',
  'comprar',
  'compra',
  'pagar',
  'finalizar compra',
  'realizar pedido',
  'confirmar pedido',
  'suscribirse',
  'suscribirme',
  'suscríbete',
  'donar',
  // Portuguese
  'compre',
  'fazer pedido',
  'finalizar pedido',
  'encomendar',
  'assinar',
  'assine',
  'doar',
  // French
  'acheter',
  'achetez',
  'payer',
  '^commander$',
  'commander maintenant',
  'passer (?:la |ma )?commande',
  '(?:valider|confirmer|finaliser) (?:la |ma )?commande',
  "s['’]abonner",
  'abonnez-vous',
  'faire un don',
  // German
  'kaufen',
  'bezahlen',
  '^zahlen$',
  'jetzt zahlen',
  'bestellen',
  'zur kasse',
  'abonnieren',
  'spenden',
  // Italian
  'acquista',
  'acquistare',
  'paga',
  'pagare',
  'ordina ora',
  "(?:effettua|invia|conferma|completa) (?:l['’])?ordine",
  'abbonati',
  'dona ora',
  'fai una donazione',
]);
const DELETE = words([
  'delete',
  'remove',
  'erase',
  'discard',
  'destroy',
  'unsubscribe',
  'close account',
  'deactivate',
  'move to (?:the )?(?:trash|bin)',
  'eliminar',
  'borrar',
  'quitar',
  'descartar',
  'desactivar',
  'darse de baja',
  'darme de baja',
  'mover a la papelera',
  // Portuguese
  'excluir',
  'apagar',
  'remover',
  'deletar',
  'desativar',
  'cancelar (?:a )?(?:inscrição|subscrição|assinatura)',
  'encerrar (?:a )?conta',
  // French
  'supprimer',
  'effacer',
  'retirer',
  'enlever',
  'désactiver',
  'désabonner',
  'fermer le compte',
  '(?:mettre à|déplacer vers) la corbeille',
  // German
  'löschen',
  'entfernen',
  'verwerfen',
  'deaktivieren',
  'abbestellen',
  'kündigen',
  'konto schließen',
  'in den papierkorb',
  // Italian
  'elimina',
  'eliminare',
  'cancella',
  'cancellare',
  'rimuovi',
  'rimuovere',
  'scarta',
  'disattiva',
  'disattivare',
  'disiscriviti',
  "(?:chiudi|chiudere) (?:l['’])?account",
  'sposta nel cestino',
]);
/** What a control beside a box says when it sends what is written in the box. */
const WRITTEN = [
  'send',
  'post',
  'publish',
  'reply',
  'comment',
  'enviar',
  'publicar',
  'responder',
  'comentar',
  // Portuguese
  'mandar',
  'postar',
  // French
  'envoyer',
  'publier',
  'répondre',
  'commenter',
  // German
  'senden',
  'absenden',
  'abschicken',
  'verschicken',
  'posten',
  'veröffentlichen',
  'antworten',
  'kommentieren',
  // Italian
  'invia',
  'inviare',
  'pubblica',
  'pubblicare',
  'rispondi',
  'rispondere',
  'commenta',
  'commentare',
];
const SEND_WRITTEN = words(WRITTEN);
const SEND = words([
  ...WRITTEN,
  'share',
  'invite',
  'compartir',
  'invitar',
  'compartilhar',
  'partilhar',
  'convidar',
  'partager',
  'inviter',
  'teilen',
  'einladen',
  'condividi',
  'condividere',
  'invita',
  'invitare',
]);
const ACCOUNT = words([
  'change password',
  'reset password',
  'update password',
  'new password',
  'two-factor',
  '2fa',
  'security',
  'delete account',
  'change email',
  'transfer',
  'cambiar contraseña',
  'restablecer contraseña',
  'contraseña',
  'seguridad',
  'transferir',
  'cambiar correo',
  // Portuguese
  'senha',
  'segurança',
  '(?:excluir|apagar|eliminar) (?:a )?conta',
  '(?:alterar|mudar) (?:o )?e-?mail',
  // French
  'mot de passe',
  'sécurité',
  'supprimer (?:le |mon )?compte',
  "(?:changer|modifier) l['’](?:adresse )?e-?mail",
  'virement',
  // German
  'passwort',
  'kennwort',
  'sicherheit',
  'konto löschen',
  'e-?mail(?:-adresse)? ändern',
  'überweisen',
  'überweisung',
  // Italian
  '(?:cambia|modifica|reimposta) (?:la )?password',
  'nuova password',
  'sicurezza',
  "elimina (?:l['’])?account",
  "(?:cambia|modifica) (?:l['’])?e-?mail",
  'trasferisci',
  'bonifico',
]);

/** Field facts that make a form "personal or payment data". */
const SENSITIVE_FIELD =
  /(password|passwd|cc-|card|cvc|cvv|csc|iban|account.?number|routing|tel|phone|email|e-mail|address|postal|zip|bday|birth|ssn|national|passport|one-time-code|contraseña|tarjeta|teléfono|telefono|correo|dirección|direccion|nacimiento|senha|cartão|cartao|endereço|endereco|nascimento|mot.?de.?passe|carte.?(bancaire|de.?cr[eé]dit)|téléphone|adresse|courriel|naissance|passwort|kennwort|kreditkarte|kartennummer|geburt|postleitzahl|carta.?di.?credito|indirizzo|nascita)/i;

export interface ControlFacts {
  /** The control's accessible name (what the person reads on it). */
  readonly name: string;
  /** What else the page calls it: what it shows under a label of its own, a tooltip. */
  readonly also?: readonly string[];
  /** A control with no words at all: the marks of the control and of its drawing, lowercased. */
  readonly icon?: string;
  /** Activating it submits a form. */
  readonly submits: boolean;
  /** `autocomplete type name id` of each field of that form, lowercased. */
  readonly fields: readonly string[];
  /**
   * The page's own marks on the control and its form (id, name, class, `data-*`
   * values, the form's action), lowercased: what `spending.ts` reads.
   */
  readonly marks?: string;
}

/** Words as they are compared: accents in one form, nothing in them that does not show. */
export function plain(text: string): string {
  return text
    .normalize('NFC')
    .replace(/\u00AD|\u200B|\u200C|\u200D|\u2060|\uFEFF/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Every way the page names a control, the name first. */
export function namesOf(facts: ControlFacts): string[] {
  return [facts.name, ...(facts.also ?? [])].map(plain).filter((name) => name !== '');
}

/** What activating a control is likely to do, or `null` when it looks ordinary. */
export function classify(facts: ControlFacts): Consequence | null {
  const names = namesOf(facts);
  // A control that says nothing (a drawing alone) is told by the page's marks on it.
  const says = names.length > 0 ? names : [facts.icon ?? ''];
  const any = (list: RegExp): boolean => says.some((name) => list.test(name));
  if (any(ACCOUNT)) return 'account';
  if (any(PURCHASE)) return 'purchase';
  if (any(DELETE) || (names.length === 0 && TRASH.test(facts.icon ?? ''))) return 'delete';
  if (any(SEND)) return 'send';
  if (!facts.submits) return null;
  return facts.fields.some((field) => SENSITIVE_FIELD.test(field)) ? 'submitSensitive' : 'submit';
}

/** A place where what is dropped is thrown away. */
export const TRASH = words([
  'trash',
  'bin',
  'recycle bin',
  'papelera',
  'basura',
  'lixeira',
  'lixo',
  'corbeille',
  'poubelle',
  'papierkorb',
  'cestino',
]);

/** A field that searches, by how the page names it: its first word, or no word of a message. */
const SEARCHES = [
  'search',
  'find',
  'filter',
  'buscar',
  'busca',
  'búsqueda',
  'filtrar',
  'pesquisar',
  'pesquisa',
  'procurar',
  'rechercher',
  'recherche',
  'chercher',
  'filtrer',
  'suchen',
  'suche',
  'durchsuchen',
  'filtern',
  'cerca',
  'cercare',
  'ricerca',
  'filtra',
];
const SEARCH = words(SEARCHES);
const SEARCH_FIRST = new RegExp(`^[^\\p{L}\\p{N}]*(${SEARCHES.join('|')})(?![\\p{L}\\p{N}])`, 'iu');

/** A box for a message, by how the page names it. */
const MESSAGE = words([
  'messages?',
  'msg',
  'chat',
  'dm',
  'replies',
  'comments?',
  'mensajes?',
  'respuesta',
  'comentarios?',
  'mensagem',
  'mensagens',
  'resposta',
  'comentários?',
  'réponse',
  'commentaires?',
  'nachricht(?:en)?',
  'antwort',
  'kommentare?',
  'messaggi[oi]?',
  'risposta',
  'commenti?o?',
]);

/** Whether the page names a field as one that searches. */
export function namedSearch(names: readonly string[]): boolean {
  const said = names.map(plain);
  return (
    said.some((name) => SEARCH_FIRST.test(name)) ||
    (said.some((name) => SEARCH.test(name)) && !said.some((name) => MESSAGE.test(name)))
  );
}

/** Whether the page names a field, or marks it, as one where a message is written. */
export function namedMessage(names: readonly string[], marks: string): boolean {
  return MESSAGE.test(marks) || names.map(plain).some((n) => MESSAGE.test(n) || SEND.test(n));
}

/** Whether a control beside a field sends what is written in it. */
export function sendsWritten(name: string): boolean {
  return SEND_WRITTEN.test(plain(name));
}
