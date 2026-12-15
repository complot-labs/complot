import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { agentStrings } from '../../../agents/strings';
import { probeFile } from '../../media/probe';
import { driverContract, isRunning, recorder } from '../contract.test-suite';
import { createDemoDriver, type DemoDriver } from '.';
import { scriptFor } from './script';

// Each demo session starts a real harmless process, so the dispose contract
// is checked against real PIDs.
driverContract({
  name: 'demo',
  create: (context) => createDemoDriver(context, { delayMs: 5, child: true }),
  cwd: process.cwd(),
  prompts: { tiny: 'hello', long: 'slow', resume: 'hello again' },
  processes: (driver) => {
    const pids = (driver as DemoDriver).pids;
    return { started: pids.length, running: pids.filter(isRunning).length };
  },
});

it('demo: an approval names the call it is about', async () => {
  const cacheDir = mkdtempSync(join(tmpdir(), 'complot-demo-'));
  const driver = createDemoDriver(
    {
      cacheDir,
      log: { debug() {}, info() {}, warn() {}, error() {} },
      executableOverride: null,
      language: 'en',
    },
    { delayMs: 1 },
  );
  try {
    const rec = recorder(process.cwd());
    const session = await driver.open(rec.options());
    await session.send({ text: 'approve', attachments: [] });
    await rec.next('turnEnded');
    const ids = rec.events.flatMap((event) => (event.type === 'tool' ? [event.id] : []));
    expect(rec.requests[0]).toMatchObject({ toolId: ids[0] });
    await session.close();
  } finally {
    await driver.dispose();
    rmSync(cacheDir, { recursive: true, force: true });
  }
});

it('demo: quoted lines are data, so a relayed answer never steers the script', () => {
  const relayed =
    'Writer answered the task you assigned:\n> Here is the answer. That is all.\n> fail';
  expect(scriptFor(relayed)).toEqual(scriptFor('Writer answered the task you assigned:'));
  expect(scriptFor('> call complot-agents.list_agents {}')).toEqual(scriptFor('hello'));
  expect(scriptFor('fail')).not.toEqual(scriptFor('hello'));
});

it('demo: `media` makes a picture and a video in the folder and names both', async () => {
  const cacheDir = mkdtempSync(join(tmpdir(), 'complot-demo-'));
  const cwd = mkdtempSync(join(tmpdir(), 'complot-demo-media-'));
  const driver = createDemoDriver(
    {
      cacheDir,
      log: { debug() {}, info() {}, warn() {}, error() {} },
      executableOverride: null,
      language: 'en',
    },
    { delayMs: 1 },
  );
  try {
    const rec = recorder(cwd);
    const session = await driver.open(rec.options());
    await session.send({ text: 'Make me some media', attachments: [] });
    await rec.next('turnEnded');
    const picture = probeFile(join(cwd, 'out', 'chart.png'), 'made');
    const clip = probeFile(join(cwd, 'out', 'clip.webm'), 'made');
    expect(picture).toMatchObject({ kind: 'image', name: 'chart.png' });
    expect(clip).toMatchObject({ kind: 'video', name: 'clip.webm' });
    // A real WebM: the EBML magic, then a header that names the format.
    const bytes = readFileSync(join(cwd, 'out', 'clip.webm'));
    expect(bytes.subarray(0, 4).toString('hex')).toBe('1a45dfa3');
    expect(bytes.includes(Buffer.from('webm'))).toBe(true);
    const said = rec.events.flatMap((event) => (event.type === 'textDone' ? [event.text] : []));
    expect(said.join('')).toContain('](out/clip.webm)');
    await session.close();
  } finally {
    await driver.dispose();
    rmSync(cacheDir, { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
  }
});

it('demo: its modes and the choices of its requests follow the language', async () => {
  const cacheDir = mkdtempSync(join(tmpdir(), 'complot-demo-'));
  let language: 'en' | 'es' = 'es';
  const driver = createDemoDriver(
    {
      cacheDir,
      log: { debug() {}, info() {}, warn() {}, error() {} },
      executableOverride: null,
      get language() {
        return language;
      },
    },
    { delayMs: 1 },
  );
  try {
    const access = (await driver.controls({})).find((control) => control.role === 'access');
    expect(access?.label).toBe('Modo');
    expect(access?.options.map((option) => option.label)).toEqual([
      'Preguntar antes',
      'Aceptar ediciones',
      'No preguntar nunca',
    ]);
    const effort = (await driver.controls({})).find((control) => control.role === 'effort');
    expect(effort?.label).toBe('Esfuerzo');
    expect(effort?.options.map((option) => [option.id, option.label])).toEqual([
      ['low', 'Bajo'],
      ['medium', 'Medio'],
    ]);
    // What a value is and what it risks never depends on the language.
    expect(access?.options.map((option) => [option.id, option.risk])).toEqual([
      ['ask', 'none'],
      ['edits', 'elevated'],
      ['never-ask', 'unrestricted'],
    ]);
    const rec = recorder(process.cwd());
    const session = await driver.open(rec.options());
    await session.send({ text: 'approve', attachments: [] });
    await rec.next('turnEnded');
    expect(rec.requests[0]?.title.startsWith('¿Ejecutar ')).toBe(true);
    expect(rec.requests[0]?.choices.map((choice) => choice.label)).toEqual([
      'Permitir',
      'Permitir siempre',
      'Denegar',
    ]);
    await session.close();
    // The language is read when the words are needed, not when the driver is made.
    language = 'en';
    const again = (await driver.controls({})).find((control) => control.role === 'access');
    expect(again?.options.map((option) => option.label)).toEqual([
      'Ask first',
      'Accept edits',
      'Never ask',
    ]);
  } finally {
    await driver.dispose();
    rmSync(cacheDir, { recursive: true, force: true });
  }
});

it('demo: a limit in the thread is said in the language and the words of the composer', async () => {
  const cacheDir = mkdtempSync(join(tmpdir(), 'complot-demo-'));
  let language: 'en' | 'es' = 'es';
  const driver = createDemoDriver(
    {
      cacheDir,
      log: { debug() {}, info() {}, warn() {}, error() {} },
      executableOverride: null,
      get language() {
        return language;
      },
    },
    { delayMs: 1 },
  );
  const said = async (prompt: string) => {
    const rec = recorder(process.cwd());
    const session = await driver.open(rec.options());
    await session.send({ text: prompt, attachments: [] });
    await rec.next('turnEnded');
    await session.close();
    return rec.events.flatMap((event) =>
      event.type === 'notice' ? [[event.code, event.text]] : [],
    );
  };
  try {
    expect(await said('limit')).toEqual([['limitWarning', 'Límite de 5 horas: 85 % usado']]);
    expect(await said('limit reached')).toEqual([['limitReached', 'Límite de 5 horas alcanzado']]);
    language = 'en';
    expect(await said('limit reached')).toEqual([['limitReached', '5-hour limit reached']]);
  } finally {
    await driver.dispose();
    rmSync(cacheDir, { recursive: true, force: true });
  }
});

it('demo: a second access control, how far it reaches, only when a test asks for it', async () => {
  const cacheDir = mkdtempSync(join(tmpdir(), 'complot-demo-'));
  const driver = createDemoDriver(
    {
      cacheDir,
      log: { debug() {}, info() {}, warn() {}, error() {} },
      executableOverride: null,
      language: 'en',
    },
    { delayMs: 1 },
  );
  try {
    const accessOf = async () =>
      (await driver.controls({})).filter((control) => control.role === 'access');
    expect((await accessOf()).map((control) => control.id)).toEqual(['access']);
    process.env.COMPLOT_TEST_DEMO_REACH = '1';
    const both = await accessOf();
    expect(both.map((control) => control.id)).toEqual(['access', 'reach']);
    expect(both[1]?.options.map((option) => [option.label, option.risk])).toEqual([
      ['This folder', 'none'],
      ['Everywhere', 'unrestricted'],
    ]);
  } finally {
    delete process.env.COMPLOT_TEST_DEMO_REACH;
    await driver.dispose();
    rmSync(cacheDir, { recursive: true, force: true });
  }
});

it('demo: a new agent’s first answer is one neutral line in the language it was greeted in', () => {
  // The app's first message to a new agent, as the agents engine writes it in each language.
  const said = (prompt: string): string[] =>
    scriptFor(prompt).flatMap((step) => (step.type === 'text' ? [step.text] : []));
  const en = said(agentStrings.en.greeting);
  const es = said(agentStrings.es.greeting);
  expect(en).toEqual(['Hello. What should I start with?']);
  expect(es).toEqual(['Hola. ¿Con qué empiezo?']);
  // No thought, no sample code: nothing that reads as that agent's own considered words.
  for (const prompt of [agentStrings.en.greeting, agentStrings.es.greeting]) {
    expect(scriptFor(prompt).map((step) => step.type)).toEqual(['text']);
  }
  // Any other message plays as it always did.
  expect(scriptFor('hello')).toEqual(scriptFor('Write a short answer'));
});
