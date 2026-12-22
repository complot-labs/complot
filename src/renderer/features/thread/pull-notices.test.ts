import { describe, expect, it } from 'vitest';
import type { NoticeItem } from './model';
import { isPullNotice, pullSaid } from './pull-notices';

const notice = (code: string, number = 7): NoticeItem =>
  ({
    id: `${code}-${number}`,
    kind: 'notice',
    notice: {
      level: 'warn',
      code: `pullRequest.${code}`,
      text: code,
      resetsAt: null,
      action: null,
      subject: { kind: 'pullRequest', id: `acme/widgets#${number}` },
    },
  }) as unknown as NoticeItem;

describe('what was noted of a pull request', () => {
  it('is said once each, what needs the person first', () => {
    expect(
      pullSaid([
        notice('newComments'),
        notice('checksFailed'),
        notice('changesRequested'),
        notice('checksFailed'),
      ]),
    ).toEqual({
      number: '7',
      facts: ['checksFailed', 'changesRequested', 'newComments'],
      over: null,
    });
  });

  it('is only that it is over once it was merged or closed', () => {
    expect(pullSaid([notice('checksFailed'), notice('merged')])).toEqual({
      number: '7',
      facts: [],
      over: 'merged',
    });
  });

  it('says nothing of a conflict that is gone', () => {
    const items = [notice('conflictsGone'), notice('checksPassNow'), notice('newComments')];
    expect(pullSaid(items)).toMatchObject({ facts: ['newComments'], over: null });
    expect(pullSaid(items.slice(0, 2))).toMatchObject({ facts: [], over: null });
  });

  it('leaves other notices alone', () => {
    const other = notice('x');
    expect(isPullNotice(other)).toBe(true);
    expect(
      isPullNotice({ ...other, notice: { ...other.notice, subject: null } } as NoticeItem),
    ).toBe(false);
  });
});
