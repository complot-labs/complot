/**
 * Money in an agent's browser. The person decides the moment money moves:
 * an agent may make the one final action that places an order, pays,
 * transfers or bets only after the person allowed that purchase (its
 * `request_purchase` card), and never types payment-card details.
 *
 * How the final action is recognised, in this order (any one is enough):
 *
 * 1. Its accessible name, in the languages the app ships: "Place order",
 *    "Pay now", "Confirm purchase", "Realizar pedido", "Pagar ahora",
 *    "Apostar"… Words that only lead towards paying ("Checkout", "Add to
 *    cart", "Comprar" on a product) are not final: the page after them is.
 * 2. The form it submits holds payment-card fields (`cc-*`, card number,
 *    security code): whatever the button says, sending it pays.
 * 3. The page's own marks on the control or its form: an id, a name, a
 *    class, a `data-*` value or the form's action that says it places the
 *    order or pays (`place-order`, `pay-now`, `checkout/complete`,
 *    `realizar-pedido`…). This catches a "Continue" that pays.
 *
 * A heuristic that errs towards asking; an always-allowed site never loosens it.
 */
import type { ControlFacts } from './policy';

/**
 * How an agent may spend money: ask every time (the default), never, or without asking (given
 * to the browser only for an agent whose level asks nothing: `spendingAt` in `shared/levels.ts`).
 */
export type Spending = 'ask' | 'never' | 'without';

/** How long an allowed purchase waits for its one final action. */
export const SPEND_MS = 2 * 60_000;

const words = (list: readonly string[]): RegExp =>
  new RegExp(`(?<![\\p{L}\\p{N}])(${list.join('|')})(?![\\p{L}\\p{N}])`, 'iu');

const FINAL = words([
  // English
  'place order',
  'place my order',
  'place your order',
  'order now',
  'buy now',
  'pay',
  'pay now',
  'pay securely',
  'make payment',
  'submit payment',
  'confirm payment',
  'complete payment',
  'complete purchase',
  'complete order',
  'confirm order',
  'confirm purchase',
  'submit order',
  'place bet',
  'place bets',
  'bet now',
  'send money',
  'transfer money',
  'transfer now',
  'donate now',
  // Spanish
  'realizar pedido',
  'hacer pedido',
  'tramitar pedido',
  'confirmar pedido',
  'finalizar pedido',
  'finalizar compra',
  'completar compra',
  'confirmar compra',
  'comprar ahora',
  'comprar ya',
  'pagar',
  'pagar ahora',
  'realizar pago',
  'confirmar pago',
  'apostar',
  'realizar apuesta',
  'hacer apuesta',
  'enviar dinero',
  'transferir dinero',
  'donar ahora',
]);

/** A page's own marks for the control that places the order or pays. */
const MARKS =
  /(place[-_ ]?order|submit[-_ ]?order|confirm[-_ ]?order|complete[-_ ]?order|pay[-_ ]?now|make[-_ ]?payment|submit[-_ ]?payment|confirm[-_ ]?payment|checkout[-_/ ]?(complete|confirm|submit|pay|place)|complete[-_ ]?purchase|confirm[-_ ]?purchase|place[-_ ]?bet|realizar[-_ ]?pedido|confirmar[-_ ]?pedido|finalizar[-_ ]?compra|confirmar[-_ ]?compra|pagar[-_ ]?ahora)/i;

/** A field for payment-card details, by its `autocomplete`, name, id or label. */
const CARD_HINT =
  /(\bcc-|card.?num|cardnumber|card.?no\b|credit.?card|debit.?card|\bcvc\b|\bcvv|\bcsc\b|security.?code|card.?code|card.?expir|exp.?date|expiry|expiration|n[uú]mero.?de.?(la.?)?tarjeta|tarjeta.?de.?cr[eé]dito|c[oó]digo.?de.?seguridad|caducidad)/i;

/** Whether one of a form's field facts (`autocomplete type name id`) is a payment-card field. */
export function isCardHint(hint: string): boolean {
  return CARD_HINT.test(hint);
}

/** Whether activating this control places an order, pays, transfers or bets. */
export function paysOrOrders(facts: ControlFacts): boolean {
  if (FINAL.test(facts.name)) return true;
  if (facts.submits && facts.fields.some(isCardHint)) return true;
  return MARKS.test(facts.marks ?? '');
}

/**
 * One allowed purchase: the one final action it permits, on that page, for a short time.
 * `tabId: null`, an Allow that came after the call had returned: any tab of that site.
 */
export interface SpendPass {
  readonly tabId: string | null;
  readonly origin: string;
  readonly until: number;
}

/**
 * Whether the one action that pays may go now: `off` when spending is not allowed, `allow`
 * without asking or on the purchase the person allowed (that page, in time), else
 * `askFirst`: the agent asks with request_purchase.
 */
export function spendGate(
  spending: Spending,
  pass: SpendPass | undefined,
  at: { readonly tabId: string; readonly origin: string | null; readonly now: number },
): 'allow' | 'askFirst' | 'off' {
  if (spending === 'never') return 'off';
  if (spending === 'without') return 'allow';
  if (pass === undefined || pass.origin !== at.origin || pass.until < at.now) return 'askFirst';
  return pass.tabId === null || pass.tabId === at.tabId ? 'allow' : 'askFirst';
}

/** What the model is told when a final action is refused. */
export const ASK_FIRST =
  'This places an order or pays. Nothing was clicked. First call request_purchase with the item, the seller and the total exactly as the page shows them; after the person allows it, make this one action.';

export const SPENDING_OFF =
  'Spending is turned off for you: you may not place orders, pay, transfer or bet. Nothing was clicked. Tell the person in one short sentence that you stopped before paying.';

export const NO_CARD_DETAILS =
  'This is a payment-card field. You never type card details: the person types them in Take over, or the shop uses a saved method. Ask the person with ask_person.';
