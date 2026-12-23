import { describe, expect, it } from 'vitest';
import { addressKind, normalizeAddress } from '../../shared/browser';
import { parseChord } from './keys';
import {
  findNodes,
  namePressables,
  type PageNode,
  paginate,
  renderOutline,
  type Viewport,
} from './outline';
import { buildTree, type CdpAxNode, type CdpSnapshot, snapshotFacts } from './page-model';
import { classify, decide, type GateInput } from './policy';
import { parseBrowserOptions, tidyText } from './toolset';

const ax = (
  nodeId: string,
  role: string,
  name: string,
  childIds: string[] = [],
  extra: Partial<CdpAxNode> = {},
): CdpAxNode => ({
  nodeId,
  role: { value: role },
  name: { value: name },
  childIds,
  backendDOMNodeId: Number(nodeId),
  ...extra,
});

/** A login form: heading, email, password (filled), a button below the fold. */
function loginPage(): { nodes: CdpAxNode[]; snapshot: CdpSnapshot } {
  const nodes: CdpAxNode[] = [
    ax('1', 'RootWebArea', 'Sign in', ['2', '3', '4', '5', '6']),
    ax('2', 'heading', 'Welcome back', ['20'], {
      properties: [{ name: 'level', value: { value: 1 } }],
    }),
    ax('3', 'textbox', 'Email', [], { value: { value: 'someone@example.test' } }),
    ax('4', 'textbox', 'Password', [], { value: { value: '•••••••' } }),
    ax('5', 'textbox', 'Card number', [], { value: { value: '4111 1111 1111 1111' } }),
    ax('6', 'button', 'Continue'),
    ax('20', 'StaticText', 'Welcome back'),
  ];
  for (const node of nodes) {
    if (node.nodeId !== '1') (node as { parentId?: string }).parentId = '1';
  }
  const strings = [
    'INPUT',
    'type',
    'password',
    'name',
    'cardnumber',
    'BUTTON',
    'H1',
    'email',
    'text',
  ];
  const snapshot: CdpSnapshot = {
    strings,
    documents: [
      {
        frameId: -1,
        nodes: {
          nodeName: [6, 0, 0, 0, 5],
          backendNodeId: [2, 3, 4, 5, 6],
          attributes: [[], [1, 7], [1, 2], [3, 4, 1, 8], []],
        },
        layout: {
          nodeIndex: [0, 1, 2, 3, 4],
          bounds: [
            [10, 10, 300, 40],
            [10, 60, 300, 30],
            [10, 100, 300, 30],
            [10, 140, 300, 30],
            [10, 900, 120, 30],
          ],
        },
      },
    ],
  };
  return { nodes, snapshot };
}

const viewport: Viewport = {
  width: 800,
  height: 600,
  scrollX: 0,
  scrollY: 0,
  pageWidth: 800,
  pageHeight: 1200,
};

function refs() {
  let n = 0;
  const map = new Map<string, string>();
  return {
    refOf: (key: string) => {
      let ref = map.get(key);
      if (ref === undefined) {
        ref = `e${++n}`;
        map.set(key, ref);
      }
      return ref;
    },
    existingRef: (key: string) => map.get(key) ?? null,
  };
}

describe('page outline', () => {
  it('masks secret fields and keeps the outline to what is in view', () => {
    const { nodes, snapshot } = loginPage();
    const facts = snapshotFacts(snapshot, 'm');
    const root = buildTree({ prefix: 'm', nodes }, facts, () => null);
    expect(root).not.toBeNull();
    const r = refs();
    const outline = renderOutline(root as NonNullable<typeof root>, viewport, {
      filter: 'all',
      scope: 'viewport',
      within: null,
      ...r,
    });
    const text = outline.lines.join('\n');
    expect(text).toContain('- heading "Welcome back" level 1');
    expect(text).toContain('textbox "Email" [e1] value="someone@example.test"');
    expect(text).toContain('textbox "Password" [e2] value=(hidden)');
    expect(text).toContain('textbox "Card number" [e3] value=(hidden)');
    expect(text).not.toContain('4111');
    expect(text).not.toContain('•');
    // The button sits below the fold: counted, not listed.
    expect(text).not.toContain('Continue');
    expect(outline.below).toBe(1);
    // The heading's own text is not repeated.
    expect(text.match(/Welcome back/g)?.length).toBe(1);
  });

  it('reads the whole page and the interactive filter', () => {
    const { nodes, snapshot } = loginPage();
    const root = buildTree({ prefix: 'm', nodes }, snapshotFacts(snapshot, 'm'), () => null);
    const r = refs();
    const outline = renderOutline(root as NonNullable<typeof root>, viewport, {
      filter: 'interactive',
      scope: 'page',
      within: null,
      ...r,
    });
    expect(outline.lines).toEqual([
      '- textbox "Email" [e1] value="someone@example.test"',
      '- textbox "Password" [e2] value=(hidden)',
      '- textbox "Card number" [e3] value=(hidden)',
      '- button "Continue" [e4]',
    ]);
    expect(outline.below).toBe(0);
  });

  it('finds elements by description, never by a secret value', () => {
    const { nodes, snapshot } = loginPage();
    const root = buildTree({ prefix: 'm', nodes }, snapshotFacts(snapshot, 'm'), () => null);
    const found = findNodes(root as NonNullable<typeof root>, 'continue button', 3);
    expect(found[0]?.node.name).toBe('Continue');
    expect(findNodes(root as NonNullable<typeof root>, '4111', 3)).toEqual([]);
  });

  it('places frame contents inside the page', () => {
    const outer: CdpAxNode[] = [
      ax('1', 'RootWebArea', 'Outer', ['2']),
      { ...ax('2', 'Iframe', ''), parentId: '1' },
    ];
    const inner: CdpAxNode[] = [
      ax('1', 'RootWebArea', 'Inner', ['7']),
      { ...ax('7', 'button', 'Inside'), parentId: '1' },
    ];
    const facts = { boxes: new Map(), secrets: new Set<string>(), frames: new Map() };
    const root = buildTree({ prefix: 'm', nodes: outer }, facts, (key) =>
      key === 'm:2' ? { prefix: 'S1', nodes: inner } : null,
    );
    const r = refs();
    const outline = renderOutline(root as NonNullable<typeof root>, viewport, {
      filter: 'all',
      scope: 'page',
      within: null,
      ...r,
    });
    expect(outline.lines.join('\n')).toContain('button "Inside" [e1]');
    expect(r.existingRef('S1:7')).toBe('e1');
  });

  it('pages long results within the budget', () => {
    const lines = Array.from({ length: 100 }, (_, i) => `line ${i} ${'x'.repeat(50)}`);
    const pages = paginate(lines, 1000);
    expect(pages.length).toBeGreaterThan(5);
    for (const page of pages) {
      expect(Buffer.byteLength(page.join('\n'), 'utf8')).toBeLessThanOrEqual(1000);
    }
    expect(pages.flat()).toEqual(lines);
  });

  it('tidies page text', () => {
    expect(tidyText('a  \n\n\n\nb\t\tc\r\n\r\n')).toEqual(['a', '', 'b c']);
  });
});

describe('policy gate', () => {
  const base: GateInput = {
    mode: 'guided',
    kind: 'act',
    origin: 'https://shop.example',
    rule: null,
    approved: new Set(),
    consequence: null,
  };

  it('asks per mode: looking never asks at the ordinary level, acting does', () => {
    // Guided: an agent opening any page is looking.
    expect(decide({ ...base, kind: 'navigate' })).toBe('allow');
    expect(decide({ ...base, kind: 'navigate', origin: 'http://localhost:5173' })).toBe('allow');
    // The person's own browser (a Code thread): a new site asks once, local servers aside.
    const personal = { ...base, kind: 'navigate', personal: true } as const;
    expect(decide(personal)).toBe('ask');
    expect(decide({ ...personal, approved: new Set(['https://shop.example']) })).toBe('allow');
    expect(decide({ ...personal, origin: 'http://localhost:5173' })).toBe('allow');
    // Careful: a new site asks, one already allowed does not.
    expect(decide({ ...base, mode: 'ask', kind: 'navigate' })).toBe('ask');
    expect(
      decide({
        ...base,
        mode: 'ask',
        kind: 'navigate',
        approved: new Set(['https://shop.example']),
      }),
    ).toBe('allow');
    expect(
      decide({ ...base, mode: 'ask', kind: 'navigate', origin: 'http://localhost:5173' }),
    ).toBe('ask');
    // Acting for the person asks at the ordinary level.
    for (const consequence of ['send', 'delete', 'account'] as const) {
      expect(decide({ ...base, consequence })).toBe('ask');
    }
    expect(decide(base)).toBe('allow');
    expect(decide({ ...base, consequence: 'submit' })).toBe('allow');
    expect(decide({ ...base, mode: 'ask', consequence: 'submit' })).toBe('ask');
    expect(decide({ ...base, consequence: 'purchase' })).toBe('ask');
    expect(decide({ ...base, consequence: 'submitSensitive' })).toBe('ask');
    expect(decide({ ...base, mode: 'free', consequence: 'purchase' })).toBe('allow');
    expect(decide({ ...base, kind: 'upload' })).toBe('ask');
    expect(decide({ ...base, kind: 'evaluate' })).toBe('ask');
  });

  it('site rules win over modes', () => {
    expect(decide({ ...base, mode: 'free', rule: 'deny' })).toBe('deny');
    expect(decide({ ...base, mode: 'ask', rule: 'allow', consequence: 'purchase' })).toBe('allow');
  });

  it('classifies what a control does, in English and Spanish', () => {
    const facts = (name: string, submits = false, fields: string[] = []) => ({
      name,
      submits,
      fields,
    });
    expect(classify(facts('Buy now'))).toBe('purchase');
    expect(classify(facts('Finalizar compra'))).toBe('purchase');
    expect(classify(facts('Delete repository'))).toBe('delete');
    expect(classify(facts('Eliminar'))).toBe('delete');
    expect(classify(facts('Send'))).toBe('send');
    expect(classify(facts('Change password'))).toBe('account');
    expect(classify(facts('Next page'))).toBeNull();
    expect(classify(facts('Payload viewer'))).toBeNull();
    expect(classify(facts('Search', true, ['text q']))).toBe('submit');
    expect(classify(facts('Continue', true, ['email email', 'current-password password']))).toBe(
      'submitSensitive',
    );
  });
});

describe('the words of the controls in the other languages', () => {
  const says = (name: string) => classify({ name, submits: false, fields: [] });

  it('knows a purchase, a send, a deletion and an account change', () => {
    const words = {
      purchase: [
        ['Comprar', 'Finalizar compra', 'Fazer pedido', 'Assinar'],
        ['Acheter', 'Payer', 'Passer la commande', 'Valider ma commande', 'S’abonner', "S'abonner"],
        ['Jetzt kaufen', 'Zahlungspflichtig bestellen', 'Bezahlen', 'Abonnieren'],
        ['Acquista ora', 'Paga', 'Conferma l’ordine', 'Abbonati'],
      ],
      send: [
        ['Enviar mensagem', 'Publicar', 'Responder', 'Partilhar', 'Compartilhar'],
        ['Envoyer', 'Publier', 'Répondre', 'Partager', 'Commenter'],
        ['Senden', 'Nachricht senden', 'Veröffentlichen', 'Antworten', 'Teilen'],
        ['Invia', 'Pubblica', 'Rispondi', 'Condividi'],
      ],
      delete: [
        ['Excluir', 'Apagar mensagem', 'Remover'],
        ['Supprimer', 'Effacer', 'Mettre à la corbeille'],
        ['Löschen', 'Entfernen', 'In den Papierkorb'],
        ['Elimina', 'Cancella', 'Rimuovi'],
      ],
      account: [['Alterar senha'], ['Mot de passe'], ['Passwort ändern'], ['Cambia la password']],
    };
    for (const [consequence, languages] of Object.entries(words)) {
      for (const name of languages.flat()) expect(says(name), name).toBe(consequence);
    }
  });

  it('reads a word written with separate accents or with breaks that do not show', () => {
    expect(says('Lo\u0308schen')).toBe('delete');
    expect(says('Lö\u00ADschen')).toBe('delete');
  });

  it('leaves alone what only looks, searches or sorts', () => {
    for (const name of [
      'Pesquisar',
      'Próxima página',
      'Rechercher',
      'Page suivante',
      'Suchen',
      'Weiter',
      'Alle Zahlen',
      'Cerca',
      'Ordina per prezzo',
      'Avanti',
      'Commander decks',
    ]) {
      expect(says(name), name).toBeNull();
    }
  });
});

describe('keys and options', () => {
  it('parses chords', () => {
    expect(parseChord('Enter')).toMatchObject({
      modifiers: [],
      key: { key: 'Enter', keyCode: 13 },
    });
    expect(parseChord('ctrl+a')).toMatchObject({ modifiers: ['control'], key: { code: 'KeyA' } });
    expect(parseChord('Shift+Tab')).toMatchObject({ modifiers: ['shift'], key: { key: 'Tab' } });
    expect(parseChord('Control++')).toMatchObject({ key: { key: '+' } });
    expect(typeof parseChord('Hyper+A')).toBe('string');
    expect(typeof parseChord('NotAKey')).toBe('string');
  });

  it('checks grant options', () => {
    expect(parseBrowserOptions({ profile: 'agent:scout' })).toEqual({
      profile: 'agent:scout',
      mode: 'guided',
      uploadRoots: [],
      evaluate: false,
      spending: null,
      asksNothing: false,
      thread: null,
    });
    expect(() => parseBrowserOptions({ profile: 'someone' })).toThrow();
    expect(() => parseBrowserOptions({ profile: 'person', mode: 'reckless' })).toThrow();
    expect(() => parseBrowserOptions({ profile: 'person', uploadRoots: ['relative'] })).toThrow();
    expect(() => parseBrowserOptions(null)).toThrow();
  });
});

describe('outline after scrolling', () => {
  it('finds what is in view even when an ancestor box is not', () => {
    const node = (
      role: string,
      name: string,
      y: number,
      children: PageNode[] = [],
      key: string | null = null,
    ): PageNode => ({
      role,
      name,
      value: null,
      secret: false,
      key,
      box: { x: 0, y, width: 100, height: 20 },
      states: {},
      url: null,
      children,
    });
    // The document's own box is one screen tall at the top of the page: above the view now.
    const root = node('RootWebArea', 'Long', -2377, [
      node('heading', 'Top', -2360),
      node('button', 'Bottom button', 411, [], 'm:9'),
    ]);
    const outline = renderOutline(
      root,
      { ...viewport, scrollY: 2377, pageHeight: 3177 },
      {
        filter: 'all',
        scope: 'viewport',
        within: null,
        ...refs(),
      },
    );
    expect(outline.lines).toEqual(['- button "Bottom button" [e1]']);
    expect(outline.above).toBe(1);
  });
});

describe('a phone page drawn by React Native for the web', () => {
  it('reads each pressable as a button named by its text, with a reference', () => {
    const node = (
      role: string,
      name: string,
      children: PageNode[] = [],
      key: string | null = null,
      focusable = false,
    ): PageNode => ({
      role,
      name,
      value: null,
      secret: false,
      key,
      box: { x: 0, y: 100, width: 100, height: 20 },
      states: focusable ? { focusable: true } : {},
      url: null,
      children,
    });
    const root = node('RootWebArea', 'Expo Min', [
      node('generic', '', [
        node('StaticText', 'Pressed 0 times'),
        // A pressable: a focusable element with no role and no name.
        node('generic', '', [node('generic', '', [node('StaticText', 'Count')])], 'm:7', true),
        // A focusable wrapper that holds a control of its own stays a wrapper.
        node('generic', '', [node('button', 'Save', [], 'm:9')], 'm:8', true),
      ]),
    ]);
    const outline = renderOutline(namePressables(root), viewport, {
      filter: 'all',
      scope: 'viewport',
      within: null,
      ...refs(),
    });
    expect(outline.lines).toEqual([
      '- text: Pressed 0 times',
      '- button "Count" [e1]',
      '- button "Save" [e2]',
    ]);
    // A page with nothing to name is the same page.
    const plain = node('RootWebArea', 'Plain', [node('StaticText', 'Hello')]);
    expect(namePressables(plain)).toBe(plain);
  });
});

describe('addresses', () => {
  it('tells this computer, private networks and public hosts apart', () => {
    expect(addressKind('127.0.0.1')).toBe('loopback');
    expect(addressKind('localhost')).toBe('loopback');
    expect(addressKind('[::1]')).toBe('loopback');
    expect(addressKind('10.1.2.3')).toBe('private');
    // An IPv4 address in an IPv6 one, as it is written and as a URL gives it back; a root's dot.
    expect(addressKind(new URL('http://[::ffff:127.0.0.1]/').hostname)).toBe('loopback');
    expect(addressKind('::ffff:192.168.1.1')).toBe('private');
    expect(addressKind(new URL('http://[::ffff:192.168.1.1]/').hostname)).toBe('private');
    expect(addressKind(new URL('http://[::ffff:8.8.8.8]/').hostname)).toBe('public');
    expect(addressKind('localhost.')).toBe('loopback');
    expect(addressKind('172.20.0.1')).toBe('private');
    expect(addressKind('192.168.1.1')).toBe('private');
    expect(addressKind('169.254.169.254')).toBe('private');
    expect(addressKind('[fd00::1]')).toBe('private');
    expect(addressKind('[::ffff:192.168.0.1]')).toBe('private');
    expect(addressKind('8.8.8.8')).toBe('public');
    expect(addressKind('example.com')).toBe('name');
  });

  it('accepts only web addresses', () => {
    expect(normalizeAddress('localhost:5173')).toBe('http://localhost:5173/');
    expect(normalizeAddress('example.com')).toBe('https://example.com/');
    expect(normalizeAddress('http://127.0.0.1:8080/x?y=1')).toBe('http://127.0.0.1:8080/x?y=1');
    expect(normalizeAddress('file:///C:/secret.txt')).toBeNull();
    expect(normalizeAddress('javascript:alert(1)')).toBeNull();
    expect(normalizeAddress('chrome://settings')).toBeNull();
    expect(normalizeAddress('two words')).toBeNull();
  });
});
