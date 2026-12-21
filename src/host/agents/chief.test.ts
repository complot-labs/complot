import { afterEach, describe, expect, it } from 'vitest';
import type { Agent, AgentDraft } from '../../shared/agents';
import type { Item } from '../../shared/sessions';
import { shortRole } from './chief';
import { makeCore } from './testing';

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

async function setup(options: Parameters<typeof makeCore>[0] = {}) {
  const test = await makeCore(options);
  cleanup.push(test.dispose);
  return test;
}

const draft = (name: string, extra: Partial<AgentDraft> = {}): AgentDraft => ({
  name,
  role: '',
  color: null,
  faceSeed: null,
  instructions: '',
  providerId: 'demo',
  controls: {},
  browserMode: null,
  tools: null,
  folders: [],
  ...extra,
});

const texts = (items: readonly Item[]) =>
  items.filter((i) => i.kind === 'text').map((i) => (i as { text: string }).text);

describe('the role the chief writes', () => {
  it('keeps four words at most, cut at a word, never in one', () => {
    expect(shortRole('Researches questions and reports what it found')).toBe(
      'Researches questions and reports',
    );
    expect(shortRole('  Finds opening hours  ')).toBe('Finds opening hours');
    // Never ending on a word that leads on, or on a comma.
    expect(shortRole('Busca datos, precios y horarios en la web')).toBe('Busca datos, precios');
    expect(shortRole('Drafts posts for the blog')).toBe('Drafts posts');
    expect(shortRole('Supercalifragilisticexpialidocious')).toBe(
      'Supercalifragilisticexpialidocious',
    );
    expect(shortRole('')).toBe('');
  });
});

describe('one agent leads', () => {
  it('keeps at most one chief, lists it first, and leaves the others alone when it goes', async () => {
    const { core, events } = await setup();
    const writer = await core.create(draft('Writer'));
    const scout = await core.create(draft('Scout'));
    expect(core.primary()).toBeNull();
    expect(core.list().every((agent) => !agent.primary)).toBe(true);

    expect(core.setPrimary(scout.id)?.primary).toBe(true);
    expect(core.list().map((agent) => agent.name)).toEqual(['Scout', 'Writer']);
    const changed = events
      .filter((e) => e.event === 'changed')
      .map((e) => e.payload as Agent)
      .filter((agent) => agent.id === scout.id);
    expect(changed.at(-1)?.primary).toBe(true);

    // Moving the role: the old chief is an ordinary agent again, never two at once.
    core.setPrimary(writer.id);
    expect(
      core
        .list()
        .filter((agent) => agent.primary)
        .map((agent) => agent.name),
    ).toEqual(['Writer']);
    expect(core.get(scout.id)?.primary).toBe(false);

    // An edit made from an older copy never takes the role back.
    await core.update(scout.id, {
      name: 'Scout 2',
      role: null,
      color: null,
      faceSeed: null,
      instructions: null,
      providerId: null,
      controls: null,
      browserMode: null,
      tools: null,
      folders: null,
      pinned: true,
    });
    expect(core.primary()?.id).toBe(writer.id);
    expect(core.list()[0]?.id).toBe(writer.id);

    expect(core.setPrimary(null)).toBeNull();
    expect(core.primary()).toBeNull();
    expect(core.list()).toHaveLength(2);

    core.setPrimary(writer.id);
    await core.remove(writer.id, 'keep', false);
    expect(core.primary()).toBeNull();
    expect(core.list().map((agent) => agent.name)).toEqual(['Scout 2']);
    expect(() => core.setPrimary('nobody')).toThrow('No agent nobody');
  });

  it('creates the chief from the template: the person’s language, careful access, the team tools', async () => {
    const { core, settings } = await setup();
    const scout = await core.create(draft('Scout'));
    core.setPrimary(scout.id);
    const chief = await core.createPrimary({
      providerId: 'demo',
      controls: { access: 'never-ask', model: 'demo-small' },
      name: null,
    });
    expect(chief).toMatchObject({
      name: 'Chief of staff',
      role: 'Leads the team',
      primary: true,
      browserMode: 'guided',
    });
    expect(chief.instructions).toContain('one point of contact');
    // Careful access whatever was asked; the person widens it later if they want.
    expect(chief.controls.access).toBe('ask');
    // The agents it makes take its tools: the browser and the apps are on, at its careful level.
    expect(chief.tools).toEqual({
      browser: true,
      memory: true,
      routines: true,
      agents: true,
      apps: true,
    });
    expect(core.get(scout.id)?.primary).toBe(false);
    expect(core.list()[0]?.id).toBe(chief.id);

    settings.language = 'es';
    const other = await core.createPrimary({ providerId: 'demo', controls: {}, name: 'Ana' });
    expect(other).toMatchObject({
      name: 'Ana',
      role: 'Dirige al equipo',
      primary: true,
    });
    expect(other.instructions).toContain('único punto de contacto');
    expect(core.get(chief.id)?.primary).toBe(false);
  });

  it('tells the chief the live team and the rules of the job, and nobody else', async () => {
    const { core, say, items, settings } = await setup();
    const writer = await core.create(
      draft('Writer', {
        role: 'drafts posts',
        instructions: 'Write in a plain voice.\nNever use jargon.',
      }),
    );
    await core.pause(writer.id);
    const chief = await core.createPrimary({ providerId: 'demo', controls: {}, name: 'Lead' });

    const told = core.instructionsOf(core.require(chief.id), null);
    expect(told).toContain('# Your team');
    expect(told).toContain('- Writer (drafts posts) — Write in a plain voice.');
    // What an agent does now moves: it goes with the message, never in here.
    expect(told).not.toContain('paused');
    expect(told).toContain('Route each task to the agent that owns that kind of work');
    expect(told).toContain('never hand the same task to two agents at once');
    // It creates its agents itself (the default): never a second for a role one already has.
    expect(told).toContain('create a specialist for it; never a second one');
    expect(told).toContain('create_agent makes a new agent at once');
    expect(told).toContain('call assign again with follow_up: true');
    expect(told).toContain('Approvals are never yours to give');
    expect(told).not.toContain('propose_agent');
    expect(told).toContain('Bring the person in only for decisions that need their judgment');
    expect(told).toContain('Never do in secret what another agent was asked to do');
    // A chief told only what assign does sent a task with send_message (real model, recorded).
    expect(told).toContain('however small');
    expect(told).toContain('is a task: hand it over with assign');
    expect(told).toContain('send_message only to pass on news');
    // Recorded again with the cheapest model: asked to "ask Research to remember", it took the
    // person's verb for the tool's and sent a message.
    expect(told).toContain('“Ask <agent> to …” or “have <agent> …” from the person is a task');
    expect(told).toContain('Anything you want one of them to do goes through assign');
    expect(told).not.toContain('send_message (to, text) asks one of them for something');
    expect(core.instructionsOf(core.require(writer.id), null)).not.toContain('# Your team');
    expect(core.instructionsOf(core.require(writer.id), null)).not.toContain('with assign');
    // Asking first, it proposes and the person decides.
    settings.chiefCreates = 'ask';
    const asking = core.instructionsOf(core.require(chief.id), null);
    expect(asking).toContain('propose a specialist for it; the person decides');
    expect(asking).toContain('propose_agent proposes one new agent');
    expect(asking).not.toContain('create_agent');
    settings.chiefCreates = 'itself';

    // The chief's session is running; a new agent joins and another resumes: its next
    // session knows them without being told (the whole instructions, streamed back).
    await say(chief.id, 'hello');
    await core.create(draft('Scout', { role: 'finds sources' }));
    await core.resume(writer.id);
    await say(chief.id, 'whoami');
    const thread = core.require(chief.id).mainThreadId as string;
    const session = texts(items(thread)).at(-1) ?? '';
    expect(session).toContain('- Scout (finds sources).');
    expect(session).toContain('- Writer (drafts posts) — Write in a plain voice.');
    expect(session).toContain('Your team now: everyone is free.');
    // The demo tool streams long instructions slowly on Windows timers.
  }, 30_000);
});
