import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DeskTerminal } from '../../shared/desk';
import { World } from './test-world';

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

const world = (): World => new World(cleanup);
const idle = (terminal: DeskTerminal): boolean => terminal.state === 'idle';
const comesBack = (terminal: DeskTerminal): boolean => terminal.resumes && idle(terminal);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const saidId = (screen: string): string => /ready \w+ (\S+)/.exec(screen)?.[1] ?? 'none';
/** One of Claude Code in which something was said, and its conversation. */
async function talked(w: World): Promise<{ id: string; said: string }> {
  const { id } = await w.open('claude');
  await w.until(id, idle);
  const said = saidId(await w.screen(id));
  w.type(id, 'first words');
  await w.until(id, comesBack);
  return { id, said };
}

describe('what ran when the app closed', { timeout: 90_000 }, () => {
  it('comes back with its own conversation, a new one, or its folder, twice in a row', async () => {
    let w = world();
    const { id, said } = await talked(w);
    const quiet = (await w.open('codex')).id;
    await w.until(quiet, idle);
    const shell = (await w.open(null, { command: 'echo once-only' })).id;
    await w.until(shell, (now) => now.terminalId !== null);
    for (const time of [1, 2]) {
      w = await w.again();
      for (const one of [id, quiet, shell]) {
        expect(w.now(one)).toMatchObject({ state: 'asleep', returns: 'soon' });
        const { activeAt } = w.now(one);
        const back = w.desk.comeBack(one, { cols: 90, rows: 20 });
        expect(back).toMatchObject({ state: 'starting', activeAt });
        expect(back.returns).toBeUndefined();
        // Asked twice, it is one.
        expect(w.desk.comeBack(one, {}).state).toBe('starting');
        await w.until(one, (now) => idle(now) && now.terminalId !== null);
      }
      expect(await w.screen(id), `time ${time}`).toContain(`ready resumed ${said}`);
      expect(await w.screen(quiet)).toContain('ready new');
      await sleep(1500);
      expect(await w.screen(shell)).not.toContain('once-only');
      expect(w.terminal.list()).toHaveLength(3);
    }
  });

  it('is the same after a crash, and after the app was closed before it had come back', async () => {
    let w = world();
    const { id, said } = await talked(w);
    w = await w.falls();
    expect(w.now(id).returns).toBe('soon');
    // Never shown in this run.
    w = await w.again();
    expect(w.now(id).returns).toBe('soon');
    // Closed halfway.
    w.desk.comeBack(id, {});
    w = await w.again();
    expect(w.now(id).returns).toBe('soon');
    w.desk.comeBack(id, {});
    await w.until(id, idle);
    expect(await w.screen(id)).toContain(`ready resumed ${said}`);
  });

  it('not one that ended by itself, nor one whose last start failed', async () => {
    let w = world();
    const { id } = await talked(w);
    const other = (await w.open('codex')).id;
    await w.until(other, idle);
    w.type(id, '/quit');
    expect((await w.until(id, (now) => now.state === 'asleep')).returns).toBeUndefined();
    await sleep(3300);
    w = await w.again((next) => {
      next.unreadable = true;
    });
    expect(w.now(id).returns).toBeUndefined();
    expect(w.desk.comeBack(id, {}).state).toBe('asleep');
    w.desk.comeBack(other, {});
    expect(await w.until(other, (now) => now.state === 'asleep')).toMatchObject({ failed: true });
    expect(w.now(other).returns).toBeUndefined();
    await sleep(3300);
    w = await w.again();
    expect(w.now(other).returns).toBeUndefined();
    expect(w.terminal.list()).toEqual([]);
  });

  it('nor one a computer that shuts down ended a moment before the app: that one does', async () => {
    let w = world();
    const { id } = await talked(w);
    w.type(id, '/quit');
    await w.until(id, (now) => now.state === 'asleep');
    w = await w.again();
    expect(w.now(id).returns).toBe('soon');
  });

  it('none when the app closed by itself twice in a row as it opened, and again after that', async () => {
    let w = world();
    const { id } = await talked(w);
    w = await w.falls();
    expect(w.now(id).returns).toBe('soon');
    w = await w.falls();
    expect(w.now(id).returns).toBeUndefined();
    expect(w.desk.comeBack(id, {}).state).toBe('asleep');
    // The person's press does it all the same.
    w.desk.wake(id, {});
    await w.until(id, idle);
    w.desk.settled();
    w = await w.falls();
    expect(w.now(id).returns).toBe('soon');
    // One fall after its first minute is none.
    w.desk.settled();
    w = await w.falls();
    w = await w.falls();
    expect(w.now(id).returns).toBe('soon');
  });

  it('waits for room on the computer, and for the person when they chose so', async () => {
    let w = world();
    const { id } = await talked(w);
    w = await w.again((next) => {
      next.free = 0.9 * 1024 ** 3;
    });
    expect(w.now(id).returns).toBe('room');
    expect(w.desk.comeBack(id, {})).toMatchObject({ state: 'asleep', returns: 'room' });
    w.comesBack = false;
    w.desk.settingChanged();
    expect((await w.until(id, (now) => now.returns === undefined)).state).toBe('asleep');
    w.free = 4 * 1024 ** 3;
    expect(w.desk.comeBack(id, {}).state).toBe('asleep');
    w.comesBack = true;
    w.desk.settingChanged();
    expect(w.desk.comeBack(id, {}).state).toBe('starting');
    await w.until(id, idle);
  });

  it('installs nothing and makes no copy again without a press', async () => {
    let w = world();
    const mark = join(w.dir, 'installed.txt');
    const { id } = await talked(w);
    const copy = (await w.open('claude', { worktree: true })).id;
    const { cwd } = await w.until(copy, idle);
    w = await w.again((next) => {
      next.installed.delete('claude');
      next.install = `Set-Content -Path '${mark}' -Value yes`;
    });
    w.desk.comeBack(id, {});
    expect(await w.until(id, (now) => now.state === 'asleep')).toMatchObject({ failed: true });
    expect(existsSync(mark)).toBe(false);
    w.installed.add('claude');
    rmSync(cwd, { recursive: true, force: true, maxRetries: 8 });
    w.desk.comeBack(copy, {});
    expect(await w.until(copy, (now) => now.state === 'asleep')).toMatchObject({ failed: true });
    expect(w.steps).toEqual([]);
  });

  it('a tool that would go on with its work by itself waits for the press', async () => {
    let w = world();
    const { id } = await w.open('codex');
    const other = (await w.open('claude')).id;
    for (const one of [id, other]) {
      await w.until(one, idle);
      w.type(one, 'long job');
      await w.until(one, (now) => now.state === 'working' && now.resumes);
    }
    w = await w.again();
    expect(w.now(id)).toMatchObject({ state: 'asleep', resumes: true });
    expect(w.now(id).returns).toBeUndefined();
    expect(w.now(other).returns).toBe('soon');
  });

  it('is not one whose conversation is on its way to a chat', async () => {
    const w = world();
    const { id } = await talked(w);
    const said: (string | undefined)[] = [];
    const chat = w.desk.toChat(id);
    const look = setInterval(() => said.push(w.desk.list()[0]?.returns), 5);
    await chat;
    clearInterval(look);
    expect(said.filter((one) => one !== undefined)).toEqual([]);
  });
});

describe('one that is hidden', { timeout: 60_000 }, () => {
  it('goes on as it was, says what it does, and stays hidden over a restart', async () => {
    let w = world();
    const { id } = await w.open('claude');
    const { terminalId } = await w.until(id, idle);
    expect(w.desk.hide(id, true)).toMatchObject({ hidden: true, state: 'idle', terminalId });
    w.type(id, 'ask me');
    const asks = await w.until(id, (now) => now.state === 'needs');
    expect(asks).toMatchObject({ hidden: true, terminalId, unread: true });
    expect(w.told[0]).toMatchObject({ kind: 'needsYou', target: { kind: 'desk', id } });
    w = await w.again();
    // It is there, and nothing starts it while its place is not on a screen.
    expect(w.now(id)).toMatchObject({ hidden: true, state: 'asleep', returns: 'soon' });
    expect(w.terminal.list()).toEqual([]);
    expect(w.desk.hide(id, false).hidden).toBeUndefined();
  });

  it('is on the screen again when it is opened after it was closed', async () => {
    const w = world();
    const { id } = await talked(w);
    w.desk.hide(id, true);
    await w.desk.close(id);
    expect(w.desk.reopen(id, {}).hidden).toBeUndefined();
    await w.until(id, idle);
  });
});

describe('what is typed before the program reads', { timeout: 60_000 }, () => {
  it('reaches it at its prompt, never sent', async () => {
    const w = world();
    const { id } = await w.open('claude');
    w.desk.early(id, 'typed ');
    w.desk.early(id, 'early');
    const { terminalId } = await w.until(id, (now) => now.terminalId !== null);
    // And what was typed on its own screen, Enter and all, before it said it reads.
    w.terminal.write(terminalId ?? '', '!\r');
    await w.until(id, idle);
    await sleep(500);
    expect(w.now(id)).toMatchObject({ state: 'idle', resumes: false });
    expect(() => w.desk.early(id, 'late')).toThrow();
    w.type(id, '');
    expect((await w.until(id, comesBack)).title).toBe('typed early!');
  });

  it('reaches a shell, and nobody when it did not start', async () => {
    const w = world();
    const { id } = await w.open(null);
    w.desk.early(id, 'echo typed-early');
    await w.until(id, (now) => now.terminalId !== null);
    await vi.waitFor(async () => expect(await w.screen(id)).toContain('typed-early'), 20_000);
    w.unreadable = true;
    const { id: none } = await w.open('codex');
    await w.until(none, (now) => now.state === 'asleep');
    expect(() => w.desk.early(none, 'x')).toThrow();
  });
});

describe('an earlier conversation of a tool', { timeout: 60_000 }, () => {
  it('is listed when nobody is in it, and goes on in a terminal', async () => {
    const w = world();
    const { id, said } = await talked(w);
    await w.desk.close(id);
    const listed = [
      { id: said, title: 'first words', updatedAt: 3 },
      { id: 'in-a-chat', title: 'Chat', updatedAt: 2 },
      { id: 'gone', title: null, updatedAt: null },
    ];
    w.listed.set('claude', listed);
    w.threads.set('t1', { state: 'idle', conversation: 'in-a-chat' });
    // The closed one is offered as such, with its place and its name.
    expect((await w.desk.earlier('p', 'claude')).map((one) => one.conversation)).toEqual(['gone']);
    expect(await w.desk.earlier('p', 'pi')).toEqual([]);
    const next = await w.again((other) => {
      other.listed.set('claude', listed);
    });
    next.desk.reopen(id, {});
    await next.until(id, idle);
    await next.desk.close(id);
    next.kept().remove(id);
    const last = await next.again((other) => {
      other.listed.set('claude', listed);
    });
    expect(await last.desk.earlier('p', 'claude')).toContainEqual({
      tool: 'claude',
      conversation: said,
      title: 'first words',
      updatedAt: 3,
    });
    const back = await last.open('claude', { earlier: said });
    expect(back.title).toBe('first words');
    await last.until(back.id, idle);
    expect(await last.screen(back.id)).toContain(`ready resumed ${said}`);
    // Open now: not listed, and not opened twice.
    expect((await last.desk.earlier('p', 'claude')).map((one) => one.conversation)).not.toContain(
      said,
    );
    await expect(last.open('claude', { earlier: said })).rejects.toMatchObject({
      code: 'desk.no_conversation',
    });
  });

  it('is only one the tool itself lists there', async () => {
    const w = world();
    w.listed.set('claude', [{ id: 'one', title: null, updatedAt: 1 }]);
    const refused = { code: 'desk.no_conversation' };
    await expect(w.open('claude', { earlier: '--dangerous' })).rejects.toMatchObject(refused);
    await expect(w.open('codex', { earlier: 'one' })).rejects.toMatchObject(refused);
    const bad = { code: 'invalid_params' };
    await expect(w.open(null, { earlier: 'one' })).rejects.toMatchObject(bad);
    await expect(w.open('claude', { earlier: 'one', worktree: true })).rejects.toMatchObject(bad);
    expect(w.desk.list()).toEqual([]);
  });
});
