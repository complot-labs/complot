import { describe, expect, it } from 'vitest';
import { chooseDataDir, DEV_DEFAULT_DATA } from './data-dir';

describe('the data folder a start may use', () => {
  it('a folder given by name is used, packaged or not', () => {
    expect(chooseDataDir({ COMPLOT_DATA_DIR: 'C:/tmp/one' }, false)).toEqual({
      kind: 'given',
      dir: 'C:/tmp/one',
    });
    expect(chooseDataDir({ COMPLOT_DATA_DIR: 'C:/tmp/one' }, true)).toEqual({
      kind: 'given',
      dir: 'C:/tmp/one',
    });
  });

  it('the installed app uses its own folder', () => {
    expect(chooseDataDir({}, true)).toEqual({ kind: 'default', name: 'ComplotDesktop' });
    expect(chooseDataDir({ COMPLOT_DATA_DIR: '' }, true)).toEqual({
      kind: 'default',
      name: 'ComplotDesktop',
    });
  });

  it('a development start that names no folder is refused, and says the two ways to go on', () => {
    for (const env of [{}, { COMPLOT_DATA_DIR: '' }, { [DEV_DEFAULT_DATA]: '0' }]) {
      const choice = chooseDataDir(env, false);
      expect(choice.kind).toBe('refused');
      if (choice.kind !== 'refused') continue;
      expect(choice.why).toContain('COMPLOT_DATA_DIR');
      expect(choice.why).toContain(`${DEV_DEFAULT_DATA}=1`);
    }
  });

  it('the shared development folder is used only when asked for on purpose', () => {
    expect(chooseDataDir({ [DEV_DEFAULT_DATA]: '1' }, false)).toEqual({
      kind: 'default',
      name: 'ComplotDesktop-dev',
    });
    // The installed app never reads the switch.
    expect(chooseDataDir({ [DEV_DEFAULT_DATA]: '1' }, true)).toEqual({
      kind: 'default',
      name: 'ComplotDesktop',
    });
  });
});
