import { defineDomain } from '../kernel/domain';

export default defineDomain('system', {
  setup(ctx) {
    const startedAt = Date.now();
    const sqliteVersion = String(
      (ctx.db.prepare('SELECT sqlite_version() AS v').get() as { v: unknown }).v,
    );
    const offChange = ctx.busy.onChange((count) => ctx.emit('busyChanged', { count }));
    ctx.onShutdown(offChange);

    // Test hook: a development build can start with N artificial holds so the
    // quit confirmation can be exercised end to end. Main never forwards this
    // variable to a packaged build.
    const testHolds = Number.parseInt(process.env.COMPLOT_TEST_BUSY ?? '', 10);
    for (let i = 0; i < (Number.isFinite(testHolds) ? testHolds : 0); i++) ctx.busy.hold('test');

    return {
      info: () => ({ pid: process.pid, startedAt, sqliteVersion }),
      busy: () => ({ count: ctx.busy.count }),
    };
  },
});
