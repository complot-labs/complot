/**
 * Test support: a driver wired to a replayed recording, and a collector of
 * the events and requests a session reports.
 */

import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PersonRequest, RequestAnswer } from '../../../../shared/sessions.ts';
import type { DriverEvent } from '../../driver.ts';
import { CodexDriver, type CodexDriverContext } from './index.ts';
import { type Recorded, type Replay, replay } from './replay.ts';
import type { CodexSessionOptions } from './session.ts';

export const silentLog = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

export function testFolder(): string {
  const folder = join(tmpdir(), 'complot-codex-tests');
  mkdirSync(folder, { recursive: true });
  return folder;
}

export function replayDriver(
  recording: readonly Recorded[],
  extra: Partial<CodexDriverContext> = {},
): { driver: CodexDriver; replay: Replay } {
  const played = replay(recording);
  const driver = new CodexDriver({
    cacheDir: testFolder(),
    executableOverride: process.execPath,
    log: silentLog,
    starter: played.starter,
    readVersion: async () => '0.172.0',
    platform: 'win32',
    ...extra,
  });
  return { driver, replay: played };
}

/** Collects what a session reports and lets a test wait for a given event. */
export class Collector {
  readonly events: DriverEvent[] = [];
  readonly requests: PersonRequest[] = [];
  private readonly answers: (RequestAnswer | 'hang')[] = [];
  private readonly waiters: { test: (event: DriverEvent) => boolean; done: () => void }[] = [];

  answer(...answers: (RequestAnswer | 'hang')[]): this {
    this.answers.push(...answers);
    return this;
  }

  options(overrides: Partial<CodexSessionOptions> = {}): CodexSessionOptions {
    return {
      cwd: testFolder(),
      env: {},
      controls: {},
      resume: null,
      instructions: null,
      toolServers: [],
      additionalDirectories: [],
      onEvent: (event) => {
        this.events.push(event);
        for (const waiter of [...this.waiters]) {
          if (waiter.test(event)) {
            this.waiters.splice(this.waiters.indexOf(waiter), 1);
            waiter.done();
          }
        }
      },
      onRequest: (request, signal) => {
        this.requests.push(request);
        const answer = this.answers.shift() ?? 'hang';
        if (answer !== 'hang') return Promise.resolve(answer);
        return new Promise((_, reject) => {
          signal.addEventListener('abort', () =>
            reject(new DOMException('The turn was stopped.', 'AbortError')),
          );
        });
      },
      ...overrides,
    };
  }

  /** Resolves when an event matching `test` arrives (or already arrived). */
  until(test: (event: DriverEvent) => boolean, timeoutMs = 4_000): Promise<void> {
    if (this.events.some(test)) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('Timed out waiting for an event.')),
        timeoutMs,
      );
      this.waiters.push({
        test,
        done: () => {
          clearTimeout(timer);
          resolve();
        },
      });
    });
  }

  of<T extends DriverEvent['type']>(type: T): Extract<DriverEvent, { type: T }>[] {
    return this.events.filter(
      (event): event is Extract<DriverEvent, { type: T }> => event.type === type,
    );
  }
}

export function choose(choiceId: string): RequestAnswer {
  return { choiceId, text: null, picks: {} };
}
