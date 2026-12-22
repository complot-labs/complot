import { describe, expect, it } from 'vitest';
import { defaultSettings, type SettingsSnapshot } from '../../../shared/settings';
import { CARDS, type CardSpec, PAGES, ROWS, type RowSpec } from '../../../shared/settings-schema';
import {
  type BlockComponent,
  buildModel,
  type CustomComponent,
  cardShown,
  type ModelInput,
  modelEntries,
  modelProblems,
  rowContext,
  rowShown,
  shownPages,
} from './model';
import type { SettingsSection } from './section';

const Control: CustomComponent = () => null;
const Block: BlockComponent = () => null;
const useNoReset = () => null;
const words = (text: string) => () => text;

/** The real schema, with a stand-in for every component it names. */
function schemaInput(sections: readonly SettingsSection[] = []): ModelInput {
  const controls: Record<string, CustomComponent> = {};
  const blocks: Record<string, BlockComponent> = {};
  for (const row of ROWS)
    if (row.control.kind === 'custom') controls[row.control.component] = Control;
  for (const card of CARDS) if (card.component !== undefined) blocks[card.component] = Block;
  return { pages: PAGES, cards: CARDS, rows: ROWS, controls, blocks, sections };
}

const context = (settings: Partial<SettingsSnapshot> = {}, facts: Record<string, boolean> = {}) =>
  rowContext({ ...defaultSettings(), ...settings }, facts);

const pageIds = (input: ModelInput, facts: Record<string, boolean> = {}) =>
  shownPages(buildModel(input), context({}, facts)).map((page) => page.spec.id);

describe('the schema as a model', () => {
  it('is sound', () => {
    expect(modelProblems(schemaInput())).toEqual([]);
  });

  it('shows no page that nothing fills: a slot stays out of the navigation', () => {
    const shown = pageIds(schemaInput());
    for (const slot of ['notifications', 'agents', 'apps', 'terminal', 'voice'] as const) {
      expect(shown).not.toContain(slot);
    }
    expect(shown.slice(0, 3)).toEqual(['general', 'appearance', 'shortcuts']);
    expect(shown.at(-1)).toBe('about');
  });

  it('keeps the pages in the order of the schema whatever fills them', () => {
    const shown = pageIds(schemaInput(), { projects: true });
    const order = PAGES.map((page) => page.id).filter((id) => shown.includes(id));
    expect(shown).toEqual(order);
  });

  it('closes a page with its last card, after the ones features register there', () => {
    const section: SettingsSection = {
      id: 'limits',
      page: 'advanced',
      label: words('Limits'),
      rows: [{ id: 'one', label: words('One'), control: { kind: 'custom', Component: Control } }],
    };
    const page = buildModel(schemaInput([section])).pages.find((one) => one.spec.id === 'advanced');
    expect(page?.cards.map((card) => card.id)).toEqual(['tools', 'limits', 'reset']);
  });

  it('leaves out a row or a card whose component the build does not have', () => {
    const input = schemaInput();
    const bare: ModelInput = { ...input, controls: {}, blocks: {} };
    const model = buildModel(bare);
    const rows = model.pages.flatMap((page) => page.cards.flatMap((card) => card.rows));
    expect(rows.some((row) => row.spec.control.kind === 'custom')).toBe(false);
    expect(model.pages.flatMap((page) => page.cards).some((card) => card.Component !== null)).toBe(
      false,
    );
    // And the tests would say so.
    expect(modelProblems(bare).length).toBeGreaterThan(0);
  });
});

describe('what a feature registers', () => {
  const voice: SettingsSection = {
    id: 'voice',
    label: words('Dictation'),
    rows: [
      {
        id: 'language',
        label: words('Spoken language'),
        control: { kind: 'custom', Component: Control },
      },
    ],
  };

  it('fills its page, which then appears where the schema puts it', () => {
    const without = pageIds(schemaInput());
    const withVoice = pageIds(schemaInput([voice]));
    expect(without).not.toContain('voice');
    expect(withVoice).toContain('voice');
    expect(withVoice.indexOf('voice')).toBeLessThan(withVoice.indexOf('privacy'));
  });

  it('is found by the search, with its page', () => {
    const model = buildModel(schemaInput([voice]));
    const keys = modelEntries(model, context()).map((entry) => entry.key);
    expect(keys).toContain('voice');
    expect(keys).toContain('voice/language');
  });

  it('can place a card on another page', () => {
    const section: SettingsSection = { ...voice, id: 'voice-sounds', page: 'general' };
    const model = buildModel(schemaInput([section]));
    const general = model.pages.find((page) => page.spec.id === 'general');
    expect(general?.cards.map((card) => card.id)).toContain('voice-sounds');
    expect(pageIds(schemaInput([section]))).not.toContain('voice');
  });

  it('never draws a setting twice: the schema’s row wins', () => {
    const taken = ROWS.find((row) => row.setting !== undefined) as RowSpec;
    const section: SettingsSection = {
      id: 'copy',
      page: taken.page,
      label: words('Copy'),
      rows: [
        {
          id: 'again',
          label: words('The same setting again'),
          setting: taken.setting as NonNullable<RowSpec['setting']>,
          control: { kind: 'toggle' },
        },
      ],
    };
    const model = buildModel(schemaInput([section]));
    const rows = model.pages.flatMap((page) => page.cards.flatMap((card) => card.rows));
    expect(rows.filter((row) => row.spec.setting === taken.setting)).toHaveLength(1);
    expect(model.pages.flatMap((page) => page.cards).some((card) => card.id === 'copy')).toBe(
      false,
    );
  });

  it('draws a component of its own under its rows, or alone under its label', () => {
    const model = buildModel(schemaInput([{ ...voice, Component: Block }]));
    const cards = model.pages.find((page) => page.spec.id === 'voice')?.cards ?? [];
    expect(cards.map((card) => card.id)).toEqual(['voice', 'voice:own']);
    expect(cards[1]?.label).toBeNull();
    const alone = buildModel(schemaInput([{ ...voice, rows: [], Component: Block }]));
    const only = alone.pages.find((page) => page.spec.id === 'voice')?.cards ?? [];
    expect(only).toHaveLength(1);
    expect(only[0]?.label?.('en')).toBe('Dictation');
  });

  it('adds its own search entries', () => {
    const entries = () => [
      {
        key: 'voice/model/x',
        kind: 'live' as const,
        page: 'voice' as const,
        row: null,
        title: words('X'),
      },
    ];
    const model = buildModel(schemaInput([{ ...voice, entries }]));
    expect(model.sectionEntries.flatMap((source) => [...source()])).toHaveLength(1);
  });

  it('gives a custom row the reset other rows have: by the setting it names, or its own', () => {
    const section: SettingsSection = {
      ...voice,
      rows: [
        {
          id: 'mouse',
          label: words('Mouse button'),
          setting: 'voice.mouseButton',
          defaultText: words('None'),
          control: { kind: 'custom', Component: Control },
        },
        {
          id: 'keys',
          label: words('Shortcut'),
          useReset: useNoReset,
          control: { kind: 'custom', Component: Control },
        },
      ],
    };
    const rows = buildModel(schemaInput([section]))
      .pages.flatMap((page) => page.cards.flatMap((card) => card.rows))
      .filter((row) => row.spec.page === 'voice');
    const mouse = rows.find((row) => row.spec.id === 'mouse');
    expect(mouse?.spec.setting).toBe('voice.mouseButton');
    expect(mouse?.spec.defaultText?.('en')).toBe('None');
    expect(rows.find((row) => row.spec.id === 'keys')?.useReset).toBe(useNoReset);
  });
});

describe('rows that depend on something', () => {
  it('appear and disappear with it, and their search entries with them', () => {
    const model = buildModel(schemaInput());
    const dependent = model.pages
      .flatMap((page) => page.cards.flatMap((card) => card.rows))
      .filter((row) => row.spec.visible !== undefined);
    expect(dependent.length).toBeGreaterThan(0);
    for (const row of dependent) {
      const shown = rowShown(row, context());
      const key = `${row.spec.page}/${row.spec.id}`;
      const found = modelEntries(model, context()).some((entry) => entry.key === key);
      expect(found).toBe(shown);
    }
  });

  it('take their page with them when they were all it had', () => {
    // Code holds only a project's settings: without a project there is no page.
    expect(pageIds(schemaInput())).not.toContain('code');
    expect(pageIds(schemaInput(), { projects: true })).toContain('code');
  });

  it('hide a card with nothing to show', () => {
    const card: CardSpec = { id: 'only', page: 'general' };
    const row: RowSpec = {
      id: 'hidden-row',
      page: 'general',
      card: 'only',
      label: words('Hidden'),
      control: { kind: 'custom', component: 'x' },
      visible: (ctx) => ctx.has('never'),
    };
    const model = buildModel({
      pages: PAGES,
      cards: [card],
      rows: [row],
      controls: { x: Control },
      blocks: {},
      sections: [],
    });
    const built = model.pages.find((page) => page.spec.id === 'general')?.cards[0];
    expect(built).toBeDefined();
    if (built !== undefined) {
      expect(cardShown(built, context())).toBe(false);
      expect(cardShown(built, context({}, { never: true }))).toBe(true);
    }
    expect(shownPages(model, context())).toEqual([]);
  });
});
