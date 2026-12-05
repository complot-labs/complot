/**
 * What `scripts/drive.ts` loads from the app's source, in one module graph so
 * the driver override and the kernel share state.
 */
export { startKernel } from '../../src/host/kernel/kernel';
export { setDriverLoadersForTests } from '../../src/host/sessions';
export { driverLoaders } from '../../src/host/sessions/drivers';
export { ClaudeDriver, defaultDeps as claudeDeps } from '../../src/host/sessions/drivers/claude';
export {
  type FixtureSession,
  recordingFactory,
  sanitize,
} from '../../src/host/sessions/drivers/claude/fixtures';
export { RpcClient } from '../../src/shared/rpc/client';
export { createMemoryTransportPair } from '../../src/shared/rpc/transport';
