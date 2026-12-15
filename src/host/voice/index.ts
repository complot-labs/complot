import { voicePaths } from '../../voice/paths';
import { defineDomain } from '../kernel/domain';
import { VoiceService } from './service';

/** Settings whose change alters what {@link VoiceService.state} says. */
const WATCHED = new Set(['voice.gpu']);

export default defineDomain('voice', {
  setup(ctx) {
    const service = new VoiceService({
      paths: voicePaths(ctx.dataDir),
      log: ctx.log,
      settings: {
        gpu: () => ctx.settings.get('voice.gpu'),
      },
      emit: (event, payload) => ctx.emit(event, payload),
    });
    const off = ctx.settings.subscribe((change) => {
      if (WATCHED.has(change.key)) ctx.emit('changed', { reason: change.key });
    });
    ctx.onShutdown(() => {
      off();
      service.shutdown();
    });

    return {
      state: () => service.state(),
      prepare: () => service.prepare(),
      retryGpu: () => service.retryGpu(),
    };
  },
});
