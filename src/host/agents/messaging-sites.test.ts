import { describe, expect, it } from 'vitest';
import { APP_CATALOG, catalogApp, wayOf } from '../../shared/app-catalog';
import { asksEachTime, asksEverySend, decide, type GateInput, sendsByKey } from '../browser/policy';

/**
 * WhatsApp and Discord, used in an agent's own browser: reading is free, and
 * every message sent asks the person, in every mode, each time. Nothing here
 * opens either site.
 */

const WHATSAPP = 'https://web.whatsapp.com';
const DISCORD = 'https://discord.com';

const gate = (over: Partial<GateInput>): GateInput => ({
  mode: 'ask',
  kind: 'act',
  origin: WHATSAPP,
  rule: null,
  approved: new Set(),
  consequence: null,
  ...over,
});

describe('WhatsApp and Discord in the catalog', () => {
  it('are listed among messages, in an agent’s browser, on their own sites', () => {
    const whatsapp = catalogApp('whatsapp');
    const discord = catalogApp('discord');
    expect(whatsapp?.kind).toBe('messages');
    expect(discord?.kind).toBe('messages');
    expect(whatsapp === null ? null : wayOf(whatsapp)).toBe('browser');
    expect(discord === null ? null : wayOf(discord)).toBe('browser');
    expect(whatsapp?.site?.origins).toEqual([WHATSAPP]);
    expect(discord?.site?.origins).toEqual([DISCORD]);
    // Neither has a feed a watch could read unattended.
    expect(whatsapp?.site?.feed ?? null).toBeNull();
    expect(discord?.site?.feed ?? null).toBeNull();
    expect(whatsapp?.watchable).toBe(false);
    expect(discord?.watchable).toBe(false);
    expect(APP_CATALOG.filter((app) => app.id === 'whatsapp' || app.id === 'discord')).toHaveLength(
      2,
    );
  });
});

describe('every send asks on WhatsApp and Discord', () => {
  it('knows the two sites, on https only', () => {
    for (const origin of [
      WHATSAPP,
      DISCORD,
      'https://ptb.discord.com',
      'https://canary.discord.com',
    ]) {
      expect(asksEverySend(origin)).toBe(true);
    }
    for (const origin of [
      'http://web.whatsapp.com',
      'https://www.whatsapp.com',
      'https://discord.example',
      'https://mail.example',
      null,
    ]) {
      expect(asksEverySend(origin)).toBe(false);
    }
  });

  it('asks for a send, a script or an upload in every mode, even for an agent that asks nothing', () => {
    for (const origin of [WHATSAPP, DISCORD]) {
      for (const mode of ['ask', 'guided', 'free'] as const) {
        for (const rule of [null, 'allow'] as const) {
          const over = { origin, mode, rule, asksNothing: true, approved: new Set([origin]) };
          expect(decide(gate({ ...over, consequence: 'send' }))).toBe('ask');
          expect(decide(gate({ ...over, kind: 'evaluate' }))).toBe('ask');
          expect(decide(gate({ ...over, kind: 'upload' }))).toBe('ask');
          expect(asksEachTime({ origin, kind: 'act', consequence: 'send' })).toBe(true);
        }
      }
      // Reading and moving around do not ask in free mode.
      expect(decide(gate({ origin, mode: 'free', kind: 'navigate' }))).toBe('allow');
      expect(decide(gate({ origin, mode: 'free', consequence: null }))).toBe('allow');
      expect(asksEachTime({ origin, kind: 'act', consequence: null })).toBe(false);
      // The person's own refusal still wins.
      expect(decide(gate({ origin, rule: 'deny', consequence: 'send' }))).toBe('deny');
    }
    // Elsewhere the rule is as before.
    expect(
      decide(gate({ origin: 'https://mail.example', mode: 'free', consequence: 'send' })),
    ).toBe('allow');
  });

  it('counts Enter as a send in their message boxes', () => {
    expect(sendsByKey('Enter', WHATSAPP)).toBe(true);
    expect(sendsByKey('Return', DISCORD)).toBe(true);
    expect(sendsByKey('Shift+Enter', WHATSAPP)).toBe(false);
    expect(sendsByKey('Enter', 'https://mail.example')).toBe(false);
    expect(sendsByKey('Enter')).toBe(false);
    expect(sendsByKey('Control+Enter', 'https://mail.example')).toBe(true);
  });
});
