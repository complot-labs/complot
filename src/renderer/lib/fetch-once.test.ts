import { describe, expect, it, vi } from 'vitest';
import { fetchOnce } from './fetch-once';

describe('a part fetched once', () => {
  it('is not on hand until its fetch has ended, and is from then on', async () => {
    let arrive: (module: { default: string }) => void = () => undefined;
    const part = fetchOnce(
      () =>
        new Promise<{ default: string }>((resolve) => {
          arrive = resolve;
        }),
    );
    expect(part.ready()).toBeNull();
    const loading = part.load();
    // Asked for, and still on its way: whoever opens it now has to wait for it.
    expect(part.ready()).toBeNull();
    arrive({ default: 'pages' });
    await loading;
    expect(part.ready()).toBe('pages');
  });

  it('is fetched one time, however many ask', async () => {
    const importer = vi.fn(async () => ({ default: 'pages' }));
    const part = fetchOnce(importer);
    const [first, second] = await Promise.all([part.load(), part.load()]);
    await part.load();
    expect(importer).toHaveBeenCalledTimes(1);
    expect(first).toBe(second);
  });

  it('is asked for again after a fetch that failed', async () => {
    const importer = vi
      .fn<() => Promise<{ default: string }>>()
      .mockRejectedValueOnce(new Error('no file'))
      .mockResolvedValueOnce({ default: 'pages' });
    const part = fetchOnce(importer);
    await expect(part.load()).rejects.toThrow('no file');
    expect(part.ready()).toBeNull();
    await expect(part.load()).resolves.toEqual({ default: 'pages' });
    expect(part.ready()).toBe('pages');
    expect(importer).toHaveBeenCalledTimes(2);
  });
});
