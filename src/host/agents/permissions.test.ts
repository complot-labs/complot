import { describe, expect, it } from 'vitest';
import { decide } from '../browser/policy';
import type { ApprovalRequest } from '../tools/types';
import { clampBrowser } from './access';
import { agentApprovals, askKey, TaskAllowances } from './asks';
import type { ApproveResult } from './questions';
import { agentStrings } from './strings';

const signal = new AbortController().signal;

/** The person's answers, in order; every card shown is counted. */
function person(answers: string[]) {
  const shown: string[] = [];
  const questions = {
    approve: async (input: { readonly threadId: string; readonly key: string }) => {
      shown.push(`${input.threadId}: ${input.key}`);
      const choiceId = answers.shift() ?? 'deny';
      return { state: 'decided', id: 'q', choiceId, note: null } as ApproveResult;
    },
  };
  return { questions, shown };
}

const site: ApprovalRequest = {
  title: 'Open shop.example?',
  detail: null,
  origin: 'https://shop.example',
  key: 'navigate shop.example',
  site: 'shop.example',
  kind: 'site',
  repeatable: true,
};
const send: ApprovalRequest = {
  title: 'Click "Send" on shop.example?',
  detail: null,
  origin: 'https://shop.example',
  key: 'act https://shop.example send Send',
  kind: 'act',
  repeatable: false,
};

describe('who asks, and what an answer covers', () => {
  // The chief's conversation hands the task to the worker's: both work on the chief's task.
  const handedBy: Record<string, string> = { worker: 'chief' };
  const setup = (answers: string[]) => {
    const { questions, shown } = person(answers);
    const allowances = new TaskAllowances();
    const deps = {
      questions,
      words: () => agentStrings.en,
      waitMs: () => 1000,
      detail: () => null,
      allowances,
      taskOf: (id: string) => handedBy[id] ?? id,
    };
    return {
      shown,
      chief: agentApprovals(deps, 'chief-agent', 'chief'),
      worker: agentApprovals(deps, 'worker-agent', 'worker'),
      other: agentApprovals(deps, 'other-agent', 'other'),
    };
  };

  it('remembers an answer for the same thing in the same task', async () => {
    const { shown, chief } = setup(['allow']);
    expect(await chief(site, signal)).toBe('allow');
    expect(await chief(site, signal)).toBe('allow');
    expect(shown).toHaveLength(1);
  });

  it('a worker the task was handed to never asks again what the chief was answered', async () => {
    const { shown, chief, worker } = setup(['allow']);
    await chief(site, signal);
    expect(await worker(site, signal)).toBe('allow');
    expect(shown).toEqual(['chief: navigate shop.example']);
  });

  it('an answer covers only its task: another conversation still asks', async () => {
    const { shown, chief, other } = setup(['allow', 'allow']);
    await chief(site, signal);
    await other(site, signal);
    expect(shown).toHaveLength(2);
  });

  it('a refusal is not remembered as an allow', async () => {
    const { shown, chief, worker } = setup(['deny', 'allow']);
    await expect(chief(site, signal)).rejects.toThrow();
    expect(await worker(site, signal)).toBe('allow');
    expect(shown).toHaveLength(2);
  });

  it('acting for the person asks each time, in the task and after a hand-off', async () => {
    const { shown, chief, worker } = setup(['allow', 'allow', 'allow']);
    await chief(send, signal);
    await chief(send, signal);
    await worker(send, signal);
    expect(shown).toHaveLength(3);
  });
});

describe('what joins an answer to an ask made again', () => {
  const mail = (body: string): ApprovalRequest => ({
    title: 'Let Mail send mail?',
    detail: null,
    origin: null,
    input: { to: 'ana@example.com', body },
  });

  it('is all of what it does, to the last letter of a long one', () => {
    const long = 'x'.repeat(5000);
    expect(askKey(mail(`${long} at 9`))).toBe(askKey(mail(`${long} at 9`)));
    expect(askKey(mail(`${long} at 9`))).not.toBe(askKey(mail(`${long} at 5`)));
    expect(askKey(mail(long)).length).toBeLessThan(2200);
    // A short one keeps the key it had: an ask left open by the build before is still joined.
    expect(askKey(mail('Hi'))).toBe('Let Mail send mail?\n\n{"to":"ana@example.com","body":"Hi"}');
  });
});

describe('what each level asks in the browser', () => {
  const base = {
    origin: 'https://news.example',
    rule: null,
    approved: new Set<string>(),
    consequence: null,
  } as const;

  it('looking never asks at the ordinary level; the careful level asks per new site', () => {
    expect(decide({ ...base, mode: 'guided', kind: 'navigate' })).toBe('allow');
    expect(decide({ ...base, mode: 'guided', kind: 'act', consequence: 'submit' })).toBe('allow');
    expect(decide({ ...base, mode: 'ask', kind: 'navigate' })).toBe('ask');
  });

  it('acting for the person asks at the ordinary level, signed in or not', () => {
    for (const consequence of [
      'send',
      'purchase',
      'delete',
      'account',
      'submitSensitive',
    ] as const) {
      expect(decide({ ...base, mode: 'guided', kind: 'act', consequence })).toBe('ask');
      expect(decide({ ...base, mode: 'guided', kind: 'act', consequence, signedIn: true })).toBe(
        'ask',
      );
    }
    expect(decide({ ...base, mode: 'guided', kind: 'upload' })).toBe('ask');
  });

  it('a worker the chief makes never has a looser level than the chief', () => {
    expect(clampBrowser('free', 'guided')).toBe('guided');
    expect(clampBrowser('guided', 'ask')).toBe('ask');
    expect(clampBrowser('ask', 'guided')).toBe('ask');
  });
});
