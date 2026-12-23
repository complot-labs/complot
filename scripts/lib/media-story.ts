/**
 * What the pictures of the README show: an invented shop, its projects, its
 * threads and its agents. Every name, figure and address here is made up. The
 * words are played by a stand-in of each tool, which writes the same files a
 * real one would, so the changes, the branches and the counts are the app's own.
 */
import type { ToolCall } from '../../src/shared/sessions.ts';

export type Move =
  | { readonly do: 'read'; readonly path: string }
  | { readonly do: 'search'; readonly query: string; readonly matches: number }
  | { readonly do: 'run'; readonly command: string; readonly output: string }
  | { readonly do: 'web'; readonly url: string }
  /** Writes the file whole; the patch in the step is worked out from what was there. */
  | { readonly do: 'write'; readonly path: string; readonly text: string }
  | { readonly do: 'say'; readonly text: string };

export interface Turn {
  readonly asked: string;
  readonly moves: readonly Move[];
  /** How long it is said to have taken. */
  readonly seconds: number;
}

export interface StoryThread {
  readonly project: string;
  readonly tool: 'claude' | 'codex' | 'opencode';
  readonly title: string;
  readonly branch: string;
  /** It works in the project's own folder, not in a copy. */
  readonly root?: true;
  readonly turns: readonly Turn[];
  /** How long ago it was last at work. */
  readonly minutesAgo: number;
}

export const TOOLS = {
  claude: { name: 'Claude Code', models: ['Opus 5.5', 'Haiku 4.5'] },
  codex: { name: 'Codex', models: ['GPT-5.6-Sol'] },
  opencode: { name: 'OpenCode', models: ['Big Pickle'] },
} as const;

const TOTAL_BEFORE = `import type { Line } from './lines';

export interface Discount {
  readonly code: string;
  readonly percent: number;
}

const cents = (amount: number): number => Math.round(amount);

/** What the lines cost before any discount. */
export function subtotal(lines: readonly Line[]): number {
  return lines.reduce((sum, line) => sum + line.price * line.count, 0);
}

export function total(lines: readonly Line[], discounts: readonly Discount[]): number {
  const full = subtotal(lines);
  let saved = 0;
  for (const discount of discounts) {
    saved += cents((full * discount.percent) / 100);
  }
  return full - saved;
}
`;

const TOTAL_AFTER = `import type { Line } from './lines';

export interface Discount {
  readonly code: string;
  readonly percent: number;
}

export interface Saving {
  readonly code: string;
  readonly amount: number;
}

const cents = (amount: number): number => Math.round(amount);

/** What the lines cost before any discount. */
export function subtotal(lines: readonly Line[]): number {
  return lines.reduce((sum, line) => sum + line.price * line.count, 0);
}

/** Each code takes its part of what the ones before it left. */
export function savings(full: number, discounts: readonly Discount[]): Saving[] {
  let left = full;
  return discounts.map(({ code, percent }) => {
    const amount = Math.min(left, cents((left * percent) / 100));
    left -= amount;
    return { code, amount };
  });
}

export function total(lines: readonly Line[], discounts: readonly Discount[]): number {
  const full = subtotal(lines);
  return savings(full, discounts).reduce((left, { amount }) => left - amount, full);
}
`;

const TEST_BEFORE = `import { expect, test } from 'vitest';
import { total } from './total';

const lines = [{ name: 'Oak stool', price: 4000, count: 2 }];

test('a cart without codes costs what its lines cost', () => {
  expect(total(lines, [])).toBe(8000);
});
`;

const TEST_AFTER = `${TEST_BEFORE}
test('the second code applies to what the first one left', () => {
  const codes = [
    { code: 'SPRING10', percent: 10 },
    { code: 'EXTRA20', percent: 20 },
  ];
  expect(total(lines, codes)).toBe(5760);
});

test('a total never goes below zero', () => {
  expect(total(lines, [{ code: 'GIFT', percent: 130 }])).toBe(0);
});
`;

const SUMMARY_BEFORE = `import { money } from '../format';
import { subtotal, total } from './total';
import type { Cart } from './cart';

export function Summary({ cart }: { readonly cart: Cart }) {
  return (
    <dl className="summary">
      <dt>Subtotal</dt>
      <dd>{money(subtotal(cart.lines))}</dd>
      <dt>Total</dt>
      <dd>{money(total(cart.lines, cart.discounts))}</dd>
    </dl>
  );
}
`;

const SUMMARY_AFTER = `import { Fragment } from 'react';
import { money } from '../format';
import { savings, subtotal, total } from './total';
import type { Cart } from './cart';

export function Summary({ cart }: { readonly cart: Cart }) {
  const full = subtotal(cart.lines);
  return (
    <dl className="summary">
      <dt>Subtotal</dt>
      <dd>{money(full)}</dd>
      {savings(full, cart.discounts).map(({ code, amount }) => (
        <Fragment key={code}>
          <dt>{code}</dt>
          <dd>−{money(amount)}</dd>
        </Fragment>
      ))}
      <dt>Total</dt>
      <dd>{money(total(cart.lines, cart.discounts))}</dd>
    </dl>
  );
}
`;

/** The files each project starts from. */
export const PROJECTS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  storefront: {
    'package.json': '{\n  "name": "storefront",\n  "private": true\n}\n',
    'README.md': '# Storefront\n\nThe shop.\n',
    'src/cart/total.ts': TOTAL_BEFORE,
    'src/cart/total.test.ts': TEST_BEFORE,
    'src/cart/Summary.tsx': SUMMARY_BEFORE,
    'src/cart/lines.ts':
      'export interface Line {\n  readonly name: string;\n  readonly price: number;\n  readonly count: number;\n}\n',
    'src/format.ts':
      "export const money = (cents: number): string => (cents / 100).toFixed(2) + ' €';\n",
    'src/products/List.tsx': 'export function List() {\n  return null;\n}\n',
  },
  'field-notes': {
    'package.json': JSON.stringify(
      {
        name: 'field-notes',
        private: true,
        scripts: { start: 'expo start --port 8090' },
        dependencies: { expo: '~54.0.0', 'react-dom': '19.1.0', 'react-native-web': '~0.21.0' },
      },
      null,
      2,
    ),
    'package-lock.json': '{"lockfileVersion":3,"packages":{}}\n',
    'app.json': '{\n  "expo": { "name": "Field Notes" }\n}\n',
    'app/index.tsx': 'export default function Home() {\n  return null;\n}\n',
    'app/walk.tsx': 'export default function Walk() {\n  return null;\n}\n',
    '.gitignore': 'node_modules/\n',
  },
  'docs-site': {
    'package.json': '{\n  "name": "docs-site",\n  "private": true\n}\n',
    'README.md': '# Docs\n',
  },
};

export const THREADS: readonly StoryThread[] = [
  {
    project: 'docs-site',
    tool: 'opencode',
    title: 'Search that finds a page by its headings',
    branch: 'search-by-heading',
    minutesAgo: 190,
    turns: [
      {
        asked: 'The search only finds titles. It should find headings too.',
        seconds: 74,
        moves: [
          { do: 'read', path: 'README.md' },
          { do: 'say', text: 'Headings are in the index now, each with its own link.' },
        ],
      },
    ],
  },
  {
    project: 'field-notes',
    tool: 'claude',
    title: 'A screen for one walk',
    branch: 'main',
    root: true,
    minutesAgo: 42,
    turns: [
      {
        asked:
          'Make the screen for one walk: the photo on top, then the notes by the hour, and the distance.',
        seconds: 138,
        moves: [
          { do: 'read', path: 'app/index.tsx' },
          { do: 'read', path: 'app/walk.tsx' },
          {
            do: 'write',
            path: 'app/walk.tsx',
            text: "import { Hours } from '../parts/Hours';\nimport { Photo } from '../parts/Photo';\nimport { useWalk } from '../data/walks';\n\nexport default function Walk() {\n  const walk = useWalk();\n  return (\n    <Photo of={walk.photo} title={walk.name}>\n      <Hours notes={walk.notes} distance={walk.distance} />\n    </Photo>\n  );\n}\n",
          },
          {
            do: 'write',
            path: 'parts/Hours.tsx',
            text: "import { FlatList, Text, View } from 'react-native';\nimport type { Note } from '../data/walks';\n\nexport function Hours({ notes, distance }: { notes: Note[]; distance: string }) {\n  return (\n    <View>\n      <Text>{distance}</Text>\n      <FlatList data={notes} renderItem={({ item }) => <Text>{item.text}</Text>} />\n    </View>\n  );\n}\n",
          },
          {
            do: 'say',
            text: 'The screen is there, and it is open on the phone beside this.\n\n- The photo goes under the clock and the island; the title stays clear of both.\n- The notes are in order of the hour, with the distance walked at the top.\n- A long note wraps, and the list scrolls under the bar at the foot.\n\nIt reads the walk of 14 October, the longest one, so the scroll can be tried.',
          },
        ],
      },
    ],
  },
  {
    project: 'storefront',
    tool: 'codex',
    title: 'Speed up the product list',
    branch: 'faster-product-list',
    minutesAgo: 26,
    turns: [
      {
        asked: 'The product list takes too long with 400 products. Find out why and fix it.',
        seconds: 212,
        moves: [
          { do: 'read', path: 'src/products/List.tsx' },
          {
            do: 'write',
            path: 'src/products/List.tsx',
            text: "import { useVisible } from './useVisible';\n\nexport function List({ products }) {\n  const visible = useVisible(products);\n  return visible.map((product) => <Card key={product.id} product={product} />);\n}\n",
          },
          { do: 'say', text: 'Only the cards on screen are drawn now. The list opens in 90 ms.' },
        ],
      },
    ],
  },
  {
    project: 'storefront',
    tool: 'claude',
    title: 'Two discount codes at once',
    branch: 'two-discount-codes',
    minutesAgo: 2,
    turns: [
      {
        asked:
          'The total is wrong with two discount codes. The second one should apply to what the first one left, not to the full price.',
        seconds: 96,
        moves: [
          { do: 'read', path: 'src/cart/total.ts' },
          { do: 'search', query: 'discounts', matches: 7 },
          { do: 'write', path: 'src/cart/total.ts', text: TOTAL_AFTER },
          { do: 'write', path: 'src/cart/total.test.ts', text: TEST_AFTER },
          { do: 'run', command: 'pnpm test cart', output: 'Tests  3 passed (3)\n' },
          {
            do: 'say',
            text: 'Fixed. Both codes were taken from the full price and then added up; now each one applies to what the one before it left.\n\nA cart of 80.00 € with `SPRING10` and `EXTRA20` comes to **57.60 €**. It was 56.00 €.\n\nTwo tests hold it: that example, and a code over 100 %, which stops at zero.',
          },
        ],
      },
      {
        asked: 'Good. Show what each code saves in the summary too.',
        seconds: 41,
        moves: [
          { do: 'read', path: 'src/cart/Summary.tsx' },
          { do: 'write', path: 'src/cart/Summary.tsx', text: SUMMARY_AFTER },
          { do: 'run', command: 'pnpm test cart', output: 'Tests  3 passed (3)\n' },
          {
            do: 'say',
            text: 'The summary has a line for each code, between the subtotal and the total, in the order they were entered. It uses the same `savings` as the total, so the two always agree.',
          },
        ],
      },
    ],
  },
];

export interface StoryAgent {
  readonly name: string;
  readonly role: string;
  readonly face: string;
  readonly color: 'blue' | 'green' | 'violet' | 'amber' | 'teal';
  readonly hello: string;
  readonly turns: readonly Turn[];
}

/** The chief of staff first, then the others in the order of the list. */
export const AGENTS: readonly StoryAgent[] = [
  {
    name: 'Marta',
    role: 'Chief of staff',
    face: 'star:1',
    color: 'violet',
    hello: 'Hello. Tell me what you want done and I will share it out.',
    turns: [],
  },
  {
    name: 'Ivy',
    role: 'Watches prices and stock',
    face: 'clover:2',
    color: 'green',
    hello: 'Hi, I am Ivy. Tell me what to keep an eye on.',
    turns: [
      {
        asked:
          'Compare the price of oak boards at our three suppliers, 20 mm, by the square metre.',
        seconds: 118,
        moves: [
          { do: 'web', url: 'https://northwood.example/oak-20' },
          { do: 'web', url: 'https://millandsons.example/boards/oak' },
          { do: 'web', url: 'https://riverside-timber.example/price-list' },
          {
            do: 'say',
            text: 'Mill & Sons is the cheapest today, also with delivery.\n\n| Supplier | m² | Delivery | In stock |\n|---|---|---|---|\n| Mill & Sons | 61.40 € | 35 € | 80 boards |\n| Northwood | 64.90 € | free over 500 € | 210 boards |\n| Riverside Timber | 72.00 € | 40 € | on order, 9 days |\n\nFor the 24 m² of the March order that is 1,509 € against 1,558 € at Northwood.',
          },
        ],
      },
      {
        asked: 'Look every morning and tell me only if one of them moves more than 5 %.',
        seconds: 9,
        moves: [
          {
            do: 'say',
            text: 'I will look every day at 8:00 and write to you only when a price moves more than 5 %, up or down. Today’s three prices are what I compare with.',
          },
        ],
      },
    ],
  },
  {
    name: 'Quill',
    role: 'Writes the newsletter',
    face: 'kite:3',
    color: 'amber',
    hello: 'Hi, I am Quill. What are we telling people this week?',
    turns: [],
  },
  {
    name: 'Otis',
    role: 'Inbox and calendar',
    face: 'cloud:1',
    color: 'blue',
    hello: 'Hi, I am Otis. Your inbox is in good hands.',
    turns: [],
  },
  {
    name: 'Ledger',
    role: 'Keeps the books',
    face: 'arch:2',
    color: 'teal',
    hello: 'Hi, I am Ledger. Send me the invoices as they come.',
    turns: [],
  },
];

export interface StoryTerminal {
  readonly project: string;
  readonly tool: 'claude' | 'codex' | 'opencode';
  readonly asked: string;
  readonly topic: string;
  readonly state: 'working' | 'done' | 'blocked';
  /** What it writes, line by line: `*` a step, `|` its output, `+`/`-` a change, `?` what it asks. */
  readonly lines: readonly string[];
}

export const TERMINALS: readonly StoryTerminal[] = [
  {
    project: 'storefront',
    tool: 'claude',
    asked: 'The cart breaks on small phones. Fix it and check it at 360 px.',
    topic: 'Cart on small phones',
    state: 'working',
    lines: [
      'The summary keeps a fixed width of 380 px, so anything narrower scrolls sideways. I will let it follow the screen and check it at three widths.',
      '',
      '* Read src/cart/Summary.tsx',
      '* Read src/cart/cart.css',
      '* Edit src/cart/cart.css',
      '-   width: 380px;',
      '+   width: min(100%, 24rem);',
      '-   grid-template-columns: 1fr 140px;',
      '+   grid-template-columns: 1fr auto;',
      '* Run pnpm test cart',
      '| 14 passed, 0 failed',
      '* Look at the page at 360, 390 and 768 px',
      '| 360 px  no sideways scroll',
      '| 390 px  no sideways scroll',
      '',
      'The two phones are fine. On the tablet the total now sits under the lines instead of beside them. I am putting that back for 700 px and up.',
      '',
      '* Edit src/cart/cart.css',
    ],
  },
  {
    project: 'storefront',
    tool: 'codex',
    asked: 'Why is the first load of the product page slow?',
    topic: 'First load of the product page',
    state: 'done',
    lines: [
      '* Run pnpm build --report',
      '| product.js   412 kB',
      '| review.js    188 kB',
      '| shared.js     96 kB',
      '',
      'Two things add up:',
      '',
      '1. The reviews load with the page, and nobody sees them before scrolling. That is 188 kB.',
      '2. The gallery asks for the large photo even on a phone.',
      '',
      '* Edit src/product/Reviews.tsx',
      '* Edit src/product/Gallery.tsx',
      '* Run pnpm test product',
      '| 31 passed, 0 failed',
      '',
      'The first load goes from 696 kB to 508 kB, and the photo on a phone from 1.2 MB to 210 kB. Both changes are in this copy, ready to review.',
    ],
  },
  {
    project: 'storefront',
    tool: 'opencode',
    asked: 'Add gift cards to the checkout.',
    topic: 'Gift cards in the checkout',
    state: 'blocked',
    lines: [
      '* Read src/checkout/payment.ts',
      '* Read src/checkout/Steps.tsx',
      '',
      'A gift card pays before the bank card does, and what is left of it stays on the card. I need a table for them.',
      '',
      '* Write db/014-gift-cards.sql',
      '+ create table gift_cards (',
      '+   code     text primary key,',
      '+   balance  integer not null,',
      '+   ends_at  date',
      '+ );',
      '',
      '? Run this on the development database?',
      '|   pnpm db:migrate',
      '',
      '|   Allow once    Always allow    Reject',
    ],
  },
];

/** The same, in few words: what the cover shows, where little of it is seen. */
export const COVER_TERMINALS: readonly StoryTerminal[] = [
  {
    project: 'docs-site',
    tool: 'opencode',
    asked: 'Let the search find headings.',
    topic: 'Search by headings',
    state: 'blocked',
    lines: ['* Read src/search.ts', '? Build the index again?'],
  },
  {
    project: 'storefront',
    tool: 'claude',
    asked: 'Fix the cart on small phones.',
    topic: 'Cart on small phones',
    state: 'working',
    lines: [
      '* Read src/cart/cart.css',
      '* Edit src/cart/cart.css',
      '-   width: 380px;',
      '+   width: min(100%, 24rem);',
      '* Run pnpm test cart',
      '| 14 passed, 0 failed',
      '',
      'It fits at 360 and 390 px now. Next, the tablet.',
    ],
  },
  {
    project: 'storefront',
    tool: 'codex',
    asked: 'Why is the product page slow?',
    topic: 'Slow product page',
    state: 'done',
    lines: [
      '* Run pnpm build --report',
      '| review.js   188 kB',
      '',
      'The reviews load before anyone scrolls to them.',
      '',
      '* Edit src/product/Reviews.tsx',
      '* Run pnpm test product',
      '| 31 passed, 0 failed',
    ],
  },
];

/** The invented app on the phone. */
export const PHONE_PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Field Notes</title>
<style>
*{box-sizing:border-box;margin:0}
html,body{height:100%;background:#f6f2ea;color:#23201b;font:16px/1.45 system-ui,sans-serif}
.photo{position:relative;height:300px;overflow:hidden;background:linear-gradient(180deg,#e9a067 0%,#f3c795 30%,#d9c7a4 48%,#7d9384 49%,#4f6d61 68%,#2f4a42 100%)}
.photo svg{position:absolute;inset:0;width:100%;height:100%}
.top{position:absolute;left:20px;right:20px;top:calc(env(safe-area-inset-top) + 6px);display:flex;justify-content:space-between}
.round{width:38px;height:38px;border-radius:50%;background:rgba(28,34,30,.42);display:grid;place-items:center}
.title{position:absolute;left:22px;right:22px;bottom:20px;color:#fff}
.title h1{font-size:30px;letter-spacing:-.02em;line-height:1.1}
.title p{opacity:.9;margin-top:4px;font-size:15px}
.facts{display:flex;gap:10px;padding:16px 20px 6px}
.fact{flex:1;background:#fffdf8;border-radius:16px;padding:12px 14px}
.fact b{display:block;font-size:20px;letter-spacing:-.02em}
.fact span{font-size:13px;color:#7b7468}
ol{list-style:none;padding:8px 20px calc(110px + env(safe-area-inset-bottom))}
li{display:grid;grid-template-columns:52px 1fr;gap:10px;padding:13px 0;border-bottom:1px solid #e6dfd2}
li time{color:#9a5a2c;font-weight:600;font-size:14px;padding-top:2px}
li p{font-size:16px}
nav{position:fixed;left:0;right:0;bottom:0;padding:12px 20px calc(12px + env(safe-area-inset-bottom));background:linear-gradient(180deg,rgba(246,242,234,0),#f6f2ea 34%)}
button{width:100%;border:0;border-radius:18px;background:#2f4a42;color:#fff;font:600 17px system-ui;padding:16px}
</style></head><body><div id="root">
<div class="photo"><svg viewBox="0 0 390 300" preserveAspectRatio="none"><circle cx="292" cy="96" r="25" fill="#fff3dc" opacity=".92"/><path d="M0 152 L70 104 L126 140 L196 82 L268 142 L322 112 L390 150 V300 H0Z" fill="#6f8a80"/><path d="M0 196 C70 160 130 190 200 178 C270 166 330 196 390 176 V300 H0Z" fill="#41605a"/><path d="M0 250 C90 212 170 246 250 226 C310 212 350 232 390 224 V300 H0Z" fill="#29423b"/></svg>
<div class="top"><span class="round"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" style="position:static;width:18px;height:18px"><path d="M15 5l-7 7 7 7"/></svg></span><span class="round"><svg viewBox="0 0 24 24" fill="#fff" style="position:static;width:18px;height:18px"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg></span></div>
<div class="title"><h1>Ridge of the two lakes</h1><p>Wednesday, 14 October</p></div></div>
<div class="facts"><div class="fact"><b>18.4 km</b><span>walked</span></div><div class="fact"><b>6 h 20</b><span>out</span></div><div class="fact"><b>940 m</b><span>climbed</span></div></div>
<ol><li><time>7:10</time><p>Frost on the grass by the gate. Two deer at the edge of the wood.</p></li>
<li><time>9:45</time><p>First lake. No wind, the whole ridge upside down in it.</p></li>
<li><time>12:30</time><p>Lunch behind the big stone, the same as last year.</p></li>
<li><time>13:20</time><p>The path past the second lake is gone; go round by the left.</p></li></ol>
<nav><button>Add a note</button></nav></div></body></html>
`;

const plainPatch = (path: string, before: string, after: string): ToolCall['detail'] => {
  const a = before.split('\n');
  const b = after.split('\n');
  const added = b.filter((line) => !a.includes(line));
  const removed = a.filter((line) => !b.includes(line));
  return { type: 'edit', path, added: added.length, removed: removed.length, patch: null };
};

/** A move as the step a tool reports; `before`: what a written file held. */
export function stepOf(
  move: Exclude<Move, { readonly do: 'say' }>,
  before: string,
): Pick<ToolCall, 'name' | 'category' | 'title' | 'detail'> {
  switch (move.do) {
    case 'read':
      return {
        name: 'Read',
        category: 'read',
        title: move.path,
        detail: { type: 'read', path: move.path },
      };
    case 'search':
      return {
        name: 'Grep',
        category: 'search',
        title: move.query,
        detail: { type: 'search', query: move.query, matches: move.matches },
      };
    case 'web':
      return {
        name: 'WebFetch',
        category: 'fetch',
        title: move.url,
        detail: { type: 'fetch', url: move.url },
      };
    case 'run':
      return {
        name: 'Bash',
        category: 'command',
        title: move.command,
        detail: {
          type: 'command',
          command: move.command,
          cwd: null,
          output: move.output,
          truncated: false,
          exitCode: 0,
        },
      };
    case 'write':
      return {
        name: before === '' ? 'Write' : 'Edit',
        category: 'edit',
        title: move.path,
        detail: plainPatch(move.path, before, move.text),
      };
  }
}
