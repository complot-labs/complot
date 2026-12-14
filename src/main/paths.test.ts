import { afterEach, describe, expect, it, vi } from 'vitest';

const state = { packaged: false };
vi.mock('electron', () => ({
  app: {
    get isPackaged() {
      return state.packaged;
    },
    getPath: (name: string) => `C:/Users/someone/${name}`,
  },
}));

const { resolveDataDir } = await import('./paths');

describe('the data folder, as main resolves it', () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
    state.packaged = false;
    vi.restoreAllMocks();
  });

  /** Runs it with the exit and the error line caught: what it said and how it left. */
  function run(): { dir: string | null; code: number | null; said: string } {
    let said = '';
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      said += String(chunk);
      return true;
    });
    let code: number | null = null;
    vi.spyOn(process, 'exit').mockImplementation(((status?: number) => {
      code = status ?? 0;
      throw new Error('exit');
    }) as never);
    try {
      return { dir: resolveDataDir().replaceAll('\\', '/'), code, said };
    } catch {
      return { dir: null, code, said };
    }
  }

  it('a development start with no folder of its own leaves before anything is opened', () => {
    delete process.env.COMPLOT_DATA_DIR;
    delete process.env.COMPLOT_DEV_DEFAULT_DATA;
    const result = run();
    expect(result.dir).toBeNull();
    expect(result.code).toBe(1);
    expect(result.said).toContain('COMPLOT_DATA_DIR');
  });

  it('a folder given by name is the folder', () => {
    process.env.COMPLOT_DATA_DIR = 'C:/tmp/one';
    expect(run()).toMatchObject({ dir: 'C:/tmp/one', code: null });
  });

  it('the shared development folder only when asked for on purpose', () => {
    delete process.env.COMPLOT_DATA_DIR;
    process.env.COMPLOT_DEV_DEFAULT_DATA = '1';
    expect(run()).toMatchObject({ dir: 'C:/Users/someone/appData/ComplotDesktop-dev', code: null });
  });

  it('the installed app uses its own folder and never the switch', () => {
    delete process.env.COMPLOT_DATA_DIR;
    process.env.COMPLOT_DEV_DEFAULT_DATA = '1';
    state.packaged = true;
    expect(run()).toMatchObject({ dir: 'C:/Users/someone/appData/ComplotDesktop', code: null });
  });
});
