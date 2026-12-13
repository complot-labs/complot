import { describe, expect, it } from 'vitest';
import type { ControlFacts } from './policy';
import { isCardHint, paysOrOrders } from './spending';
import { cardRefused, parseBrowserOptions } from './toolset';

const control = (name: string, extra: Partial<ControlFacts> = {}): ControlFacts => ({
  name,
  submits: false,
  fields: [],
  ...extra,
});

describe('the action that moves money', () => {
  it('is recognised by its name, in English and Spanish', () => {
    for (const name of [
      'Place order',
      'Place your order',
      'Pay now',
      'Pay',
      'Confirm purchase',
      'Complete order',
      'Buy now',
      'Place bet',
      'Realizar pedido',
      'Finalizar compra',
      'Confirmar pedido',
      'Pagar ahora',
      'Pagar 42,50 €',
      'Apostar',
      'Comprar ahora',
    ]) {
      expect(paysOrOrders(control(name)), name).toBe(true);
    }
  });

  it('leaves the steps towards paying alone: the page after them asks', () => {
    for (const name of [
      'Add to cart',
      'Checkout',
      'Go to checkout',
      'Continue',
      'Payment methods',
      'Comprar',
      'Añadir al carrito',
      'Ver carrito',
      'Paypal help',
      'Repay schedule',
    ]) {
      expect(paysOrOrders(control(name)), name).toBe(false);
    }
  });

  it('is recognised when its form takes card details, whatever it says', () => {
    expect(
      paysOrOrders(
        control('Continue', {
          submits: true,
          fields: ['cc-number text cardnumber', 'cc-exp text exp', 'cc-csc text cvc'],
        }),
      ),
    ).toBe(true);
    expect(
      paysOrOrders(
        control('Continuar', {
          submits: true,
          fields: ['text numero-tarjeta número de la tarjeta'],
        }),
      ),
    ).toBe(true);
    // A form without card fields that says "Continue" is just a form.
    expect(
      paysOrOrders(control('Continue', { submits: true, fields: ['email email', 'text name'] })),
    ).toBe(false);
  });

  it('is recognised by the page’s own marks, even when it looks harmless', () => {
    expect(paysOrOrders(control('Continue', { marks: 'btn-primary place-order-button' }))).toBe(
      true,
    );
    expect(paysOrOrders(control('Siguiente', { marks: '/checkout/complete' }))).toBe(true);
    expect(paysOrOrders(control('OK', { marks: 'js-submit realizar-pedido' }))).toBe(true);
    expect(paysOrOrders(control('Continue', { marks: 'btn-primary next-step' }))).toBe(false);
  });
});

describe('payment-card fields', () => {
  it('are told by autocomplete, name, id or label, in English and Spanish', () => {
    for (const hint of [
      'cc-number',
      'cc-csc',
      'cc-exp',
      'cardnumber',
      'card-number',
      'card number',
      'cvc',
      'security code',
      'expiry date',
      'número de tarjeta',
      'numero de la tarjeta',
      'código de seguridad',
      'caducidad',
    ]) {
      expect(isCardHint(hint), hint).toBe(true);
    }
    for (const hint of ['email', 'name', 'address-line1', 'postal-code', 'gift card message']) {
      expect(isCardHint(hint), hint).toBe(false);
    }
  });

  it('are refused for an agent everywhere, and for the person only off this computer', () => {
    const field = { autocomplete: '', hints: 'cardnumber card number' };
    expect(cardRefused(field, 'agent:a1', 'https://shop.example')).toBe(true);
    expect(cardRefused(field, 'agent:a1', 'http://127.0.0.1:3000')).toBe(true);
    expect(cardRefused(field, 'person', 'https://shop.example')).toBe(true);
    expect(cardRefused(field, 'person', 'http://127.0.0.1:3000')).toBe(false);
    expect(cardRefused({ autocomplete: 'email', hints: 'email' }, 'agent:a1', null)).toBe(false);
  });
});

describe('the spending option', () => {
  it('is ask, never, or absent', () => {
    expect(parseBrowserOptions({ profile: 'agent:a1', spending: 'ask' }).spending).toBe('ask');
    expect(parseBrowserOptions({ profile: 'agent:a1', spending: 'never' }).spending).toBe('never');
    expect(parseBrowserOptions({ profile: 'person' }).spending).toBeNull();
    expect(() => parseBrowserOptions({ profile: 'agent:a1', spending: 'always' })).toThrow();
  });
});
