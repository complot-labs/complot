/**
 * A goal handed to the chief of staff, from the first word to the last, in the real built app with
 * the demo tool: the plan it makes, the question before any thread starts in a project, tasks that
 * run at once, one that fails and is tried again, one that asks, two that go to Code in worktrees
 * of their own, the one word at the end; then the ways the person changes a plan, what an agent
 * may do in Code, the ready teams, and a thread of Code marked with who started it.
 *
 *   node scripts/chief-plan-shots.ts --out <folder> --scratch <folder> [--no-build]
 *                                    [--theme dark|light] [--language en|es] [--size 1920x1032]
 *
 * The person writes one plain sentence; the demo tool plays it as the chief's call
 * (`COMPLOT_TEST_DEMO_CALLS`), and plays each task as its owner's turn. The projects are two
 * scratch repositories made under --scratch, with a check of their own that takes seconds; no
 * remote exists, nothing is pushed. The look is the owner's: Translucent, a warm accent.
 * Exits with 1 when a step does not come, with a picture of where it stopped.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { Page } from '@playwright/test';
import { buildApp, launchApp, removeDir } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
    scratch: { type: 'string' },
    theme: { type: 'string', default: 'dark' },
    language: { type: 'string', default: 'en' },
    size: { type: 'string', default: '1920x1032' },
    'no-build': { type: 'boolean', default: false },
  },
});
if (values.out === undefined || values.scratch === undefined) {
  process.stderr.write('Missing --out <folder> or --scratch <folder>\n');
  process.exit(2);
}
const theme = values.theme === 'light' ? 'light' : 'dark';
const language = values.language === 'es' ? 'es' : 'en';
const [WIDTH = 1920, HEIGHT = 1032] = values.size.split('x').map(Number);
const out = resolve(values.out);
mkdirSync(out, { recursive: true });
const say = (text: string): void => {
  process.stdout.write(`${text}\n`);
};
if (!values['no-build']) buildApp();

const W = {
  en: {
    name: 'Name',
    role: 'Role',
    newAgent: 'New agent',
    newTeam: 'New team',
    details: 'Details',
    needsYou: /Needs you/,
    goal: 'Get the spring sale ready to launch on Friday',
    planned: 'On it. You will hear from me when it is ready.',
    title: 'Spring sale launch',
    agents: [
      ['Scout', 'Finds and checks sources'],
      ['Rita', 'Drafts and edits'],
      ['Marlow', 'Keeps the numbers straight'],
    ],
    tasks: [
      [
        'Find what went wrong in last year’s sale',
        'Read the notes of last year’s sale and list what went wrong, with where each thing is written.',
        'Three problems at least, each with its source',
      ],
      [
        'Check the prices against the catalogue',
        'Compare the sale prices with the catalogue and list every one that does not match.',
        'Every product of the sale was compared',
      ],
      [
        'Write the offer',
        'Write the offer for the home page in two sentences.',
        'Two sentences a customer understands',
      ],
      [
        'Build the sale banner',
        'Add a banner with the offer to the home page. It shows only while the sale runs.',
        'The banner shows on the home page and the checks pass',
      ],
      [
        'Return the sale price from the API',
        'Return the sale price beside the normal one in the products endpoint.',
        'The endpoint returns both prices and the checks pass',
      ],
      [
        'Write the launch note',
        'Write the note the team reads on Friday morning.',
        'It says what launches, when, and who to call',
      ],
    ],
    broken: 'The price list could not be opened',
    ask: 'Which discount do we lead with?',
    choices: ['20 % on everything', 'Free shipping'],
    results: [
      '1. The banner went live two hours late (retrospective, page 2)\\n2. Three products kept their old price (support log, March 14)\\n3. The code stopped working at noon on the last day (support log, March 21)',
      'All 48 products were compared. Two did not match: **Harbor lamp** (34.00, the catalogue says 32.00) and **Reed basket** (18.50, the catalogue says 19.50).',
      '**Spring is here: 20 % off everything until Sunday.** No code needed, the price you see is the price you pay.',
      'The banner is on the home page, above the featured products. It reads its dates from `sale.ts`, so it goes away by itself on Sunday night.',
      'The products endpoint returns `price` and `salePrice`. Outside the sale `salePrice` is null.',
      'The note is ready: what launches, at nine on Friday, and who to call if the banner is not there.',
    ],
    end: 'The spring sale is ready for Friday.\\n\\n- The banner and the sale prices are built, each in its own thread of Code, with their checks passed\\n- The offer leads with 20 % off everything\\n- Two prices do not match the catalogue: Harbor lamp and Reed basket\\n\\n→ Which price is right for Harbor lamp and Reed basket?',
    add: 'Prepare the mail for customers who bought last year',
    word: 'Keep it under 80 words',
  },
  es: {
    name: 'Nombre',
    role: 'Rol',
    newAgent: 'Nuevo agente',
    newTeam: 'Nuevo equipo',
    details: 'Detalles',
    needsYou: /Requieren? atención/,
    goal: 'Dejar lista la venta de primavera para el viernes',
    planned: 'En marcha. Aviso cuando esté lista.',
    title: 'Venta de primavera',
    agents: [
      ['Scout', 'Busca y verifica fuentes'],
      ['Rita', 'Escribe y edita'],
      ['Marlow', 'Cuida los números'],
    ],
    tasks: [
      [
        'Encontrar qué falló en la venta anterior',
        'Leer las notas de la venta anterior y anotar qué falló, con el lugar donde está escrito.',
        'Tres problemas al menos, cada uno con su fuente',
      ],
      [
        'Comparar los precios con el catálogo',
        'Comparar los precios de la venta con el catálogo y anotar los que no coinciden.',
        'Se compararon todos los productos de la venta',
      ],
      [
        'Escribir la oferta',
        'Escribir la oferta de la página de inicio en dos frases.',
        'Dos frases que un cliente entiende',
      ],
      [
        'Hacer el aviso de la venta',
        'Agregar un aviso con la oferta en la página de inicio. Se ve solo mientras dura la venta.',
        'El aviso se ve en la página de inicio y las verificaciones pasan',
      ],
      [
        'Devolver el precio de venta desde la API',
        'Devolver el precio de venta junto al normal en el listado de productos.',
        'El listado devuelve los dos precios y las verificaciones pasan',
      ],
      [
        'Escribir la nota del lanzamiento',
        'Escribir la nota que el equipo lee el viernes por la mañana.',
        'Dice qué se lanza, cuándo y a quién llamar',
      ],
    ],
    broken: 'No se pudo abrir la lista de precios',
    ask: '¿Con qué descuento empezamos?',
    choices: ['20 % en todo', 'Envío gratis'],
    results: [
      '1. El aviso salió dos horas tarde (retrospectiva, página 2)\\n2. Tres productos quedaron con el precio viejo (soporte, 14 de marzo)\\n3. El código dejó de funcionar al mediodía del último día (soporte, 21 de marzo)',
      'Se compararon los 48 productos. Dos no coinciden: **Lámpara Puerto** (34,00, el catálogo dice 32,00) y **Canasta Junco** (18,50, el catálogo dice 19,50).',
      '**Llegó la primavera: 20 % en todo hasta el domingo.** Sin código, el precio que se ve es el que se paga.',
      'El aviso está en la página de inicio, sobre los productos destacados. Lee las fechas de `sale.ts`, así que se va solo el domingo a la noche.',
      'El listado devuelve `price` y `salePrice`. Fuera de la venta `salePrice` es nulo.',
      'La nota está lista: qué se lanza, el viernes a las nueve, y a quién llamar si el aviso no aparece.',
    ],
    end: 'La venta de primavera está lista para el viernes.\\n\\n- El aviso y los precios de venta están hechos, cada uno en su hilo de Código, con las verificaciones aprobadas\\n- La oferta empieza con 20 % en todo\\n- Dos precios no coinciden con el catálogo: Lámpara Puerto y Canasta Junco\\n\\n→ ¿Qué precio vale para Lámpara Puerto y Canasta Junco?',
    add: 'Preparar el correo para quienes compraron la vez anterior',
    word: 'Menos de 80 palabras',
  },
}[language];

const PROJECTS = ['storefront', 'orders-api'] as const;

// ------------------------------------------------------------ what the demo plays

const call = (tool: string, args: unknown): string => `call ${tool} ${JSON.stringify(args)}`;
const lines = (...all: readonly string[]): string => all.join('\n');
const owners = ['Scout', 'Marlow', 'Rita', 'Code', 'Code', 'Rita'] as const;
const after: Readonly<Record<number, readonly number[]>> = { 2: [1], 5: [1, 3, 4, 5] };
const planCall = call('complot-plan.plan', {
  goal: W.title,
  tasks: W.tasks.map(([title, task, done], index) => ({
    title,
    task,
    done,
    who: owners[index],
    ...(index === 3 ? { project: PROJECTS[0] } : index === 4 ? { project: PROJECTS[1] } : {}),
    ...(after[index] === undefined ? {} : { after: after[index] }),
  })),
});
const answers = (index: number): string => `say ${W.results[index]}`;
/** The first words found in a prompt decide its turn: the app's own wakes first. */
const DEMO_CALLS: Record<string, string> = {
  'If you changed the plan, end your turn without a word': `say ${W.end}`,
  'Then end your turn: the plan goes on by itself': 'wait 1500 ms',
  [W.goal]: lines(planCall, `say ${W.planned}`),
  // The price list's first try fails; the second, told of it, does not.
  [W.broken]: lines('wait 9000 ms', answers(1)),
  [W.tasks[1]?.[1] ?? '']: lines('wait 7000 ms', `fail with ${W.broken}`),
  [W.tasks[0]?.[1] ?? '']: lines('wait 14000 ms', answers(0)),
  // Answered, the offer is written.
  [W.choices[0] ?? '']: lines('wait 3000 ms', answers(2)),
  [W.tasks[2]?.[1] ?? '']: lines(
    'wait 1500 ms',
    call('complot-person.ask', { question: W.ask, options: W.choices }),
    answers(2),
  ),
  [W.tasks[3]?.[1] ?? '']: lines('wait 9000 ms', 'write src/banner.ts 42 lines', answers(3)),
  [W.tasks[4]?.[1] ?? '']: lines('wait 16000 ms', 'write src/price.ts 27 lines', answers(4)),
  [W.tasks[5]?.[1] ?? '']: lines('wait 5000 ms', answers(5)),
  [W.add]: lines('wait 6000 ms', `say ${W.results[2]}`),
};

// ------------------------------------------------------------ scratch projects

mkdirSync(resolve(values.scratch), { recursive: true });
const work = mkdtempSync(join(resolve(values.scratch), 'plan-'));
const project = (name: string): string => {
  const folder = join(work, name);
  mkdirSync(join(folder, 'src'), { recursive: true });
  mkdirSync(join(folder, 'scripts'), { recursive: true });
  writeFileSync(
    join(folder, 'package.json'),
    JSON.stringify(
      { name, private: true, type: 'module', scripts: { lint: 'node scripts/lint.mjs' } },
      null,
      2,
    ),
  );
  writeFileSync(
    join(folder, 'package-lock.json'),
    `{"name":"${name}","lockfileVersion":3,"packages":{}}`,
  );
  // Installed, as a project at work is: its checks run in each worktree.
  mkdirSync(join(folder, 'node_modules', '.bin'), { recursive: true });
  writeFileSync(join(folder, 'node_modules', '.package-lock.json'), '{}\n');
  writeFileSync(join(folder, 'node_modules', '.bin', '.keep'), '');
  writeFileSync(join(folder, 'src', 'index.ts'), `export const name = '${name}';\n`);
  writeFileSync(
    join(folder, 'scripts', 'lint.mjs'),
    "setTimeout(() => console.log('no problems'), 5000);\n",
  );
  const git = (...args: string[]): void => {
    execFileSync(
      'git',
      [
        '-C',
        folder,
        '-c',
        'user.name=Scratch',
        '-c',
        'user.email=scratch@example.invalid',
        ...args,
      ],
      { stdio: 'ignore', windowsHide: true },
    );
  };
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-q', '-m', 'chore: start');
  return folder;
};
const folders = PROJECTS.map(project);

// ------------------------------------------------------------------- the app

const { app, page } = await launchApp({
  dataDir: join(work, 'data'),
  settings: {
    'appearance.theme': theme,
    'appearance.material': 'translucent',
    'appearance.accent': 'custom',
    'appearance.accentColor': '#e07a3f',
    'appearance.backdropColor': 'accent',
    'appearance.textSize': 85,
    'general.language': language,
    'workspace.section': 'code',
  },
  env: {
    COMPLOT_TEST_DEMO_CALLS: JSON.stringify(DEMO_CALLS),
    COMPLOT_TEST_ASK_WAIT_MS: '1000',
  },
});
const problems: string[] = [];
page.on('pageerror', (error) => problems.push(`page: ${error.message}`));
page.on('console', (message) => {
  if (message.type() === 'error') problems.push(`console: ${message.text()}`);
});

const room = '.ag-room';
const plan = `${room} .gl-card`;
const row = (index: number): string => `${plan} .gl-task[data-task="${index + 1}"]`;
const settle = async (ms = 400): Promise<void> => {
  await page.waitForTimeout(ms);
};
const away = (): Promise<void> => page.mouse.move(WIDTH - 6, HEIGHT - 6);
let count = 0;
const shot = async (name: string, part?: string): Promise<void> => {
  await settle();
  const file = `${String(++count).padStart(2, '0')}-${name}-${WIDTH}-${theme}-${language}.png`;
  if (part === undefined) await page.screenshot({ path: join(out, file) });
  else
    await page
      .locator(part)
      .first()
      .screenshot({ path: join(out, file) });
  say(`  ${file}`);
};
const resize = async (width: number, height: number): Promise<void> => {
  await app.evaluate(
    ({ BrowserWindow }, size) => {
      const win = BrowserWindow.getAllWindows()[0];
      win?.unmaximize();
      win?.setBounds({ x: 0, y: 0, width: size.width, height: size.height });
    },
    { width, height },
  );
  await settle(700);
};
const idle = (timeout = 60_000): Promise<unknown> =>
  page.waitForSelector(`${room}[data-busy]`, { state: 'detached', timeout });
const mark = (index: number, state: string, timeout = 60_000): Promise<unknown> =>
  page.waitForSelector(`${row(index)}[data-mark="${state}"]`, { timeout });
const openChief = async (): Promise<void> => {
  await page.locator('.ch-tile-hit').click();
  await page.waitForSelector('.ag-head-name .ch-mark');
  await settle(300);
};

async function create(name: string, role: string): Promise<void> {
  await page.locator('.ag-roster-top').getByRole('button', { name: W.newAgent }).first().click();
  const form = page.locator('[data-form="create-agent"]');
  await form.waitFor();
  await form.locator('textarea').first().fill(`${name}: ${role}.`);
  await form.getByLabel(W.name, { exact: true }).fill(name);
  await form.getByLabel(W.role, { exact: true }).fill(role);
  await form.locator('[data-action="create"]').click();
  await page.waitForSelector(`.ag-head-name:has-text("${name}")`);
  await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 }).catch(() => undefined);
  await idle();
}

let failed = false;
try {
  await resize(WIDTH, HEIGHT);
  for (const folder of folders) {
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [path] })) as never;
    }, folder);
    await page
      .getByRole('button', { name: language === 'es' ? 'Agregar proyecto' : 'Add project' })
      .first()
      .click();
    await settle(1500);
  }

  // ── First run: the chief, the teams that apply here, a specialist ───────
  await page.keyboard.press('Control+2');
  await page.waitForSelector('.gl-team[data-team="ship"]', { timeout: 30_000 });
  await away();
  await shot('first-run');
  await page.locator('[data-action="create-chief"]').click();
  await page.locator('[data-form="create-agent"] [data-action="create"]').click();
  await page.waitForSelector('.ag-head-name .ch-mark');
  await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 }).catch(() => undefined);
  await idle();
  for (const [name = '', role = ''] of W.agents) await create(name, role);

  // ── A goal becomes a plan ───────────────────────────────────────────────
  await openChief();
  await page.locator(`${room} .composer-editor`).click();
  await page.keyboard.insertText(W.goal);
  await page.keyboard.press('Enter');
  await page.waitForSelector(`${plan} .gl-ask`, { timeout: 30_000 });
  await idle();
  await away();
  await shot('plan-asks');
  await shot('plan-asks-close', plan);
  for (let left = PROJECTS.length; left > 0; left--) {
    await page.locator(`${plan} [data-action="allow"]`).first().click();
    await page.waitForFunction(
      ([selector, now]) => document.querySelectorAll(selector as string).length < (now as number),
      [`${plan} .gl-ask`, left] as const,
    );
  }
  await mark(3, 'working');
  await mark(4, 'working');
  await away();
  await shot('several-at-once');
  await shot('several-at-once-close', plan);

  // ── One failed and is tried again ───────────────────────────────────────
  await page.waitForFunction(
    () => document.querySelector('.gl-task[data-task="2"][data-mark="working"]') !== null,
  );
  await page.locator(`${row(1)} .gl-row-hit`).click();
  await page.waitForSelector(`${row(1)} .gl-note:nth-of-type(2)`, { timeout: 40_000 });
  await away();
  await shot('tried-again', plan);
  await page.locator(`${row(1)} .gl-row-hit`).click();

  // ── One asks: the row says it, and leads to it ──────────────────────────
  await mark(2, 'needsYou', 60_000);
  await away();
  await shot('needs-you');
  await shot('needs-you-close', plan);
  await page.locator(`${row(2)} [data-action="answer-task"]`).click();
  await page.waitForSelector('.ag-head-name:has-text("Rita")');
  await settle(800);
  await shot('ask-in-agent');
  await page
    .getByRole('radio', { name: W.choices[0] })
    .or(page.getByText(W.choices[0] ?? '', { exact: true }))
    .first()
    .click();
  await settle(300);
  const answer = page.locator(`${room} .th-request-actions button, ${room} [data-action="answer"]`);
  if ((await answer.count()) > 0)
    await answer
      .last()
      .click()
      .catch(() => undefined);
  await openChief();

  // ── Out of sight, a chip leads back ─────────────────────────────────────
  await page.locator(`${room} .composer-editor`).click();
  await page.keyboard.insertText('slow');
  await page.keyboard.press('Enter');
  await page.waitForSelector(`${room} .gl-chip`, { timeout: 40_000 });
  await away();
  await shot('chip');
  await page.locator(`${room} .gl-chip`).click();
  await settle(900);

  // ── A thread of Code, marked with who started it ────────────────────────
  // A check runs below normal priority: on a busy machine it takes as long as it takes.
  await page.waitForSelector(`${row(3)}:is([data-mark="toCheck"], [data-mark="done"])`, {
    timeout: 330_000,
  });
  await page.locator(`${row(3)} .gl-row-hit`).click();
  await away();
  await shot('code-facts', plan);
  await page.locator(`${row(3)} [data-action="open-task"]`).click();
  await page.waitForSelector('[data-started-by]', { timeout: 30_000 });
  await settle(900);
  await shot('thread-in-code');
  await page.locator('[data-started-by]').click();
  await page.waitForSelector(plan);
  await settle(900);
  await shot('back-at-the-plan');

  // ── What the person changes ─────────────────────────────────────────────
  if ((await page.locator(`${row(5)}[data-open]`).count()) === 0) {
    await page.locator(`${row(5)} .gl-row-hit`).click();
  }
  await page.locator(`${row(5)} [data-action="say"]`).click();
  await page.keyboard.insertText(W.word);
  await shot('add-a-word', plan);
  await page.keyboard.press('Enter');
  await settle(500);
  await page.locator(`${row(5)} [data-action="give"]`).click();
  await settle(300);
  await shot('give-to');
  await page.keyboard.press('Escape');
  await page.locator(`${row(5)} .gl-row-hit`).click();
  await page.locator(`${plan} [data-control="goal-menu"]`).click();
  await settle(300);
  await shot('plan-menu');
  await page.getByRole('menuitem').first().click();
  await page.waitForSelector(`${plan} .gl-field`);
  await page.keyboard.insertText(W.add);
  await shot('add-a-task', plan);
  await page.locator(`${plan} [data-action="send-word"]`).click();

  // ── The end: one word ───────────────────────────────────────────────────
  await page.waitForSelector(`${plan}[data-state="done"]`, { timeout: 330_000 });
  await idle();
  await page.evaluate(() => {
    const view = document.querySelector('.ag-room .th-scroll');
    if (view !== null) view.scrollTop = view.scrollHeight;
  });
  await away();
  await shot('the-end');
  await shot('the-end-close', plan);
  const texts = await page.locator(`${room} .ab-bubble`).allInnerTexts();
  say(`  bubbles in the chief's room: ${texts.length}`);

  // His own turn is counted in both sections: the question, and the two threads to take home.
  const waits = page.locator('.ag-roster-top').getByRole('button', { name: W.needsYou });
  await waits.click();
  await page.waitForSelector('.nd-row[data-kind="ready"]', { timeout: 30_000 });
  await away();
  await shot('needs-you-agents');
  const rows = await page.locator('.nd-row').count();
  say(`  things that need the person: ${rows}`);
  await page.locator('.nd-row[data-kind="ready"] [data-action="act"]').first().click();
  await page.waitForSelector('[data-started-by]', { timeout: 30_000 });
  await page.locator('.code-side-top').getByRole('button', { name: W.needsYou }).click();
  await page.waitForSelector('.board-item[data-stage="ready"]', { timeout: 30_000 });
  await away();
  await shot('needs-you-code');
  await page.keyboard.press('Control+2');
  await openChief();

  await page.locator('[data-action="open-day"]').click();
  await settle(400);
  await shot('today');
  await page.keyboard.press('Escape');
  await settle(300);

  // ── What an agent may do in Code; the ready teams; narrower windows ─────
  await page.locator('.ag-head').getByRole('button').last().click();
  await page.getByRole('tab', { name: W.details }).click();
  await page.locator('.gl-projects').scrollIntoViewIfNeeded();
  await shot('code-access');
  await page.locator('.ag-head').getByRole('button').last().click();
  await page.locator('.ag-roster-top').getByRole('button', { name: W.newTeam }).click();
  await page.waitForSelector('.gl-teams[data-ready]');
  await settle(500);
  await shot('ready-teams');
  await page.keyboard.press('Escape');
  await settle(400);
  for (const [width, height] of [
    [1280, 800],
    [900, 800],
    [560, 800],
  ] as const) {
    await resize(width, height);
    await page.locator(plan).scrollIntoViewIfNeeded();
    await shot(`narrow-${width}`);
  }
} catch (error) {
  failed = true;
  say(`FAILED: ${(error as Error).message}`);
  await page
    .screenshot({ path: join(out, `zz-failed-${theme}-${language}.png`) })
    .catch(() => undefined);
} finally {
  for (const problem of [...new Set(problems)].slice(0, 12)) say(`  ${problem}`);
  await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
  await app.close().catch(() => undefined);
  try {
    removeDir(work);
  } catch (error) {
    say(`  scratch folder left: ${(error as Error).message}`);
  }
}
process.exit(failed || problems.some((entry) => entry.startsWith('page:')) ? 1 : 0);

export type { Page };
