import type { NoticesFile, NoticeText } from '../../src/shared/notices.ts';

const LINE = '='.repeat(78);

/** The makers with more than one name or mark here, or whose name is not the service's own. */
const MAKERS: Readonly<Record<string, readonly string[]>> = {
  Anthropic: ['claude'],
  Atlassian: ['atlassian', 'trello'],
  Google: [
    'antigravity',
    'gmail',
    'google-ads',
    'google-analytics',
    'google-calendar',
    'google-drive',
    'google-sheets',
    'search-console',
  ],
  Intuit: ['mailchimp', 'quickbooks'],
  'Mercado Libre': ['mercadolibre', 'mercadopago'],
  Meta: ['meta-ads', 'whatsapp'],
  Microsoft: ['microsoft-learn', 'outlook', 'teams'],
  OpenAI: ['codex'],
  xAI: ['grok'],
};

export interface Mark {
  /** What it stands for in the app: a coding tool or a service. */
  readonly id: string;
  readonly name: string;
  /** Its files, from the project's folder. */
  readonly files: readonly string[];
}

/** The marks by the maker each belongs to, in the order of the alphabet. */
export function marksByMaker(marks: readonly Mark[]): Map<string, Mark[]> {
  const makerOf = (mark: Mark): string =>
    Object.entries(MAKERS).find(([, ids]) => ids.includes(mark.id))?.[0] ?? mark.name;
  const found = new Map<string, Mark[]>();
  for (const mark of marks) {
    const maker = makerOf(mark);
    found.set(maker, [...(found.get(maker) ?? []), mark]);
  }
  return new Map([...found].sort(([a], [b]) => a.localeCompare(b, 'en')));
}

/** The notices as one plain file: each project's name and license, its texts, then the marks. */
export function noticesText({ packages, other }: NoticesFile, marks: readonly Mark[]): string {
  const texts = (all: readonly NoticeText[]): string =>
    all.map(({ text }) => text.replaceAll(/[ \t]+$/gm, '').trim()).join('\n\n');
  const lines = [
    'What Complot ships that others made, and the terms of each. Complot itself is under',
    'the MIT License (LICENSE); this file is about the rest. Electron and Chromium carry',
    'their notices beside the app, in LICENSE.electron.txt and LICENSES.chromium.html.',
    '',
    'Packages:',
    '',
    ...packages.map(({ name, version, license }) => `  ${name} ${version} (${license})`),
    '',
    'Then the text of each license, and at the end the names and marks of others.',
  ];
  for (const { name, version, license, texts: own } of packages) {
    lines.push('', LINE, `${name} ${version}`, `License: ${license}`, '');
    if (own.length > 0) lines.push(texts(own));
  }
  for (const { file, text } of other) lines.push('', LINE, file, '', texts([{ file, text }]));
  lines.push(
    '',
    LINE,
    'Names and marks',
    '',
    'The names and logos below belong to their makers and are not covered by the license',
    'of Complot. They are drawn only to say which tool or service a row is about, beside',
    'its name. No maker listed here made, sponsors or endorses Complot. Where each file',
    'comes from is in docs/assets.md.',
    '',
    'A maker who does not want its mark here can say so in an issue. Without its files and',
    'its line (src/renderer/features/agents/catalog/logos.ts for a service,',
    'src/renderer/assets/marks for a coding tool) the app draws letters or a plain glyph.',
    '',
  );
  for (const [maker, own] of marksByMaker(marks)) {
    const names = own.map((mark) => mark.name).filter((name) => name !== maker);
    lines.push(`  ${maker}${names.length > 0 ? `: ${names.join(', ')}` : ''}`);
    for (const file of own.flatMap((mark) => mark.files)) lines.push(`      ${file}`);
  }
  return `${lines.join('\n')}\n`;
}

/** The names, versions and licenses at the top of that file: what the check compares. */
export function noticesList(text: string): string[] {
  const top = text.split(LINE)[0] ?? '';
  return [...top.matchAll(/^ {2}(\S+ \S+ \(.*\))$/gm)].map((match) => match[1] ?? '');
}
