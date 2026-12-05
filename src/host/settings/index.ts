import { defineDomain } from '../kernel/domain';
import { settingsMigrations } from './migrations';

export default defineDomain('settings', {
  migrations: settingsMigrations,
  setup(ctx) {
    ctx.provide('settings', ctx.settings);
    const unsubscribe = ctx.settings.subscribe((change) => ctx.emit('changed', change));
    ctx.onShutdown(unsubscribe);
    return {
      getAll: () => ctx.settings.snapshot(),
      set: (change) => ctx.settings.set(change),
      reset: (params) => ctx.settings.reset(params?.key),
    };
  },
});
