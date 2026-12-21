import { describe, expect, it } from 'vitest';
import { readsAsList, tasksIn } from './parse';

const texts = (text: string): string[] => tasksIn(text).map((task) => task.text);

describe('a message read as a list of tasks', () => {
  it('takes one task a line, blank lines aside', () => {
    expect(texts('Fix the login\n\n  Add dark mode \r\nWrite the docs')).toEqual([
      'Fix the login',
      'Add dark mode',
      'Write the docs',
    ]);
  });

  it('keeps what is under a marked line with it, and drops marks and boxes', () => {
    expect(texts('- [ ] Fix the login\n  It redirects twice\n* Add dark mode\n3) Docs')).toEqual([
      'Fix the login\n  It redirects twice',
      'Add dark mode',
      'Docs',
    ]);
  });

  it('says what stands before the list to every task, and names each by its own line', () => {
    const tasks = tasksIn('In the settings page:\n\n- Add a search\n- Fix the title');
    expect(tasks).toEqual([
      { text: 'In the settings page:\n\nAdd a search', title: 'Add a search' },
      { text: 'In the settings page:\n\nFix the title', title: 'Fix the title' },
    ]);
  });

  it('is one task when nothing makes it a list', () => {
    expect(texts('- Only one')).toEqual(['- Only one']);
    expect(tasksIn(' \n ')).toEqual([]);
  });

  it('cuts a long name, never the task', () => {
    const long = 'word '.repeat(60).trim();
    const [task] = tasksIn(`${long}\nother`);
    expect(task?.text).toBe(long);
    expect(task?.title.length).toBeLessThanOrEqual(120);
  });
});

describe('offering a list', () => {
  it('is for marks and for a few plain lines', () => {
    expect(readsAsList('- a thing\n- another')).toBe(true);
    expect(readsAsList('Fix the login\nAdd dark mode\n#12 is broken')).toBe(true);
  });
  it('is not for one line, long prose or code', () => {
    expect(readsAsList('Fix the login')).toBe(false);
    expect(readsAsList(`${'a long sentence '.repeat(20)}\nand more`)).toBe(false);
    expect(readsAsList('const a = 1;\nconst b = 2;')).toBe(false);
    expect(readsAsList('Why does this fail?\n}\n)')).toBe(false);
  });
});
