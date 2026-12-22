/**
 * What kind of work a sentence is about, read from its words in plain code: no model runs before
 * an agent exists, and nothing leaves the computer. The kind gives a new agent its character, its
 * name, one rule to work by and the first things to hand it (make/strings.ts).
 */
import type { AgentColor } from '../../../../shared/agents';
import type { IconName } from '../../../ui/Icon';
import type { BodyId } from '../../motif/face/bodies';

export type Kind =
  | 'mail'
  | 'calendar'
  | 'money'
  | 'support'
  | 'code'
  | 'prices'
  | 'news'
  | 'writing'
  | 'social'
  | 'data'
  | 'travel'
  | 'study'
  | 'files'
  | 'research'
  | 'any'
  /** The one that leads the others: never read from a sentence. */
  | 'chief';

export interface KindLook {
  readonly body: BodyId;
  readonly color: AgentColor;
  /** The name it is offered with, while no agent has it. */
  readonly name: string;
  readonly icon: IconName;
}

/** Short names that read alike in both languages, for when a kind's own is taken. */
export const NAMES = [
  'Nina',
  'Leo',
  'Iris',
  'Otto',
  'Mila',
  'Hugo',
  'Ada',
  'Max',
  'Emma',
  'Nico',
  'Zoe',
  'Bruno',
  'Clara',
  'Theo',
  'Lola',
  'Simon',
] as const;

export const LOOKS: Readonly<Record<Kind, KindLook>> = {
  mail: { body: 'cloud', color: 'amber', name: 'Nina', icon: 'inbox' },
  calendar: { body: 'pill', color: 'teal', name: 'Theo', icon: 'calendar-clock' },
  money: { body: 'tile', color: 'green', name: 'Otto', icon: 'file-text' },
  support: { body: 'clover', color: 'teal', name: 'Mila', icon: 'messages-square' },
  code: { body: 'stone', color: 'violet', name: 'Leo', icon: 'git-pull-request' },
  prices: { body: 'bean', color: 'orange', name: 'Hugo', icon: 'eye' },
  news: { body: 'fin', color: 'red', name: 'Clara', icon: 'globe' },
  writing: { body: 'drop', color: 'pink', name: 'Emma', icon: 'pencil' },
  social: { body: 'clover', color: 'pink', name: 'Zoe', icon: 'message-square' },
  data: { body: 'comb', color: 'indigo', name: 'Max', icon: 'file-text' },
  travel: { body: 'arch', color: 'blue', name: 'Lola', icon: 'globe' },
  study: { body: 'comb', color: 'violet', name: 'Ada', icon: 'bookmark' },
  files: { body: 'tile', color: 'slate', name: 'Bruno', icon: 'folder' },
  research: { body: 'kite', color: 'blue', name: 'Iris', icon: 'search' },
  any: { body: 'stone', color: 'blue', name: 'Nico', icon: 'sparkles' },
  chief: { body: 'star', color: 'amber', name: 'Vera', icon: 'users' },
};

/**
 * The beginnings of the words that speak of each kind, in both languages, without accents. The
 * kinds at the end are the broad ones: a tie goes to what comes first here.
 */
const STEMS: readonly (readonly [Exclude<Kind, 'any' | 'chief'>, readonly string[]])[] = [
  ['mail', ['mail', 'e-mail', 'email', 'inbox', 'correo', 'bandeja de entrada']],
  [
    'calendar',
    ['calendar', 'meeting', 'appointment', 'reunion', 'agenda', 'cita ', 'citas', 'calendario'],
  ],
  [
    'money',
    [
      'invoic',
      'payment',
      'expense',
      'accounting',
      'budget',
      'tax',
      'factur',
      'pagos',
      'gasto',
      'contab',
      'presupuest',
      'impuest',
    ],
  ],
  [
    'support',
    ['customer', 'support', 'ticket', 'complaint', 'client', 'soporte', 'reclam', 'consultas de'],
  ],
  [
    'code',
    [
      'repo',
      'pull request',
      'code',
      'bug',
      'deploy',
      'tests',
      'issue',
      'codigo',
      'despliegue',
      'website',
      'sitio web',
    ],
  ],
  [
    'prices',
    [
      'price',
      'stock',
      'offer',
      'supplier',
      'competitor',
      'cheap',
      'precio',
      'proveedor',
      'oferta',
      'competencia',
      'barat',
    ],
  ],
  ['news', ['news', 'headline', 'noticia', 'titular', 'novedad', 'match', 'partido']],
  ['social', ['social', 'follower', 'campaign', 'ads', 'redes', 'seguidor', 'campan', 'anuncio']],
  [
    'data',
    [
      'data',
      'spreadsheet',
      'metric',
      'chart',
      'sales',
      'report',
      'datos',
      'planilla',
      'hoja de calculo',
      'metrica',
      'grafic',
      'ventas',
      'informe',
    ],
  ],
  ['travel', ['trip', 'flight', 'hotel', 'travel', 'viaj', 'vuelo']],
  ['study', ['study', 'learn', 'course', 'exam', 'teach', 'estudi', 'aprend', 'curso', 'ensen']],
  [
    'writing',
    [
      'writ',
      'draft',
      'edit',
      'blog',
      'article',
      'newsletter',
      'translat',
      'proofread',
      'escrib',
      'redact',
      'corrig',
      'traduc',
      'articulo',
      'boletin',
    ],
  ],
  ['files', ['file', 'folder', 'document', 'archiv', 'carpeta', 'documento']],
  [
    'research',
    [
      'research',
      'investig',
      'source',
      'compar',
      'find',
      'look up',
      'fuente',
      'busc',
      'averigu',
      'fact',
      'dato',
    ],
  ],
];

/** Lower case, without accents, and with a space at each end so a stem can ask for a word's start. */
function plain(text: string): string {
  return ` ${text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}-]+/gu, ' ')} `;
}

/** The kind most of the words speak of; `any` when none does. */
export function kindOf(text: string): Exclude<Kind, 'chief'> {
  const words = plain(text);
  let best: Exclude<Kind, 'chief'> = 'any';
  let most = 0;
  for (const [kind, stems] of STEMS) {
    const found = stems.filter((stem) => words.includes(` ${stem}`)).length;
    if (found > most) {
      best = kind;
      most = found;
    }
  }
  return best;
}
