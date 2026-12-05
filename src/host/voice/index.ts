import { RpcError } from '../../shared/rpc/errors';
import {
  CLOUD_PROVIDERS,
  type CloudProvider,
  isLocalModel,
  type LocalModelId,
} from '../../shared/voice';
import { voicePaths } from '../../voice/paths';
import { parentPortBridge } from '../git/os-bridge';
import { oneOf, record } from '../git/validate';
import { defineDomain } from '../kernel/domain';
import { VoiceService } from './service';

/** Settings whose change alters the catalog's view. */
const WATCHED = new Set(['voice.languages', 'voice.model', 'voice.gpu']);

export default defineDomain('voice', {
  setup(ctx) {
    const service = new VoiceService({
      paths: voicePaths(ctx.dataDir),
      log: ctx.log,
      settings: {
        languages: () => ctx.settings.get('voice.languages'),
        model: () => ctx.settings.get('voice.model'),
        gpu: () => ctx.settings.get('voice.gpu'),
        clearModel: () => ctx.settings.set({ key: 'voice.model', value: '' }),
      },
      emit: (event, payload) => ctx.emit(event, payload),
      secrets: parentPortBridge(),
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
      download: (params) => service.download(modelId(params)),
      cancelDownload: (params) => service.cancelDownload(modelId(params)),
      remove: (params) => service.remove(modelId(params)),
      setKey: (params) => {
        const p = record(params);
        const provider: CloudProvider = oneOf(p.provider, 'provider', CLOUD_PROVIDERS);
        if (p.key !== null && typeof p.key !== 'string') {
          throw new RpcError('invalid_params', 'key must be a string or null');
        }
        return service.setKey(provider, p.key);
      },
      retryGpu: () => service.retryGpu(),
    };
  },
});

function modelId(params: unknown): LocalModelId {
  const id = record(params).modelId;
  if (typeof id !== 'string' || !isLocalModel(id)) {
    throw new RpcError('invalid_params', 'modelId must be a local speech model');
  }
  return id;
}
