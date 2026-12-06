import { describe, expect, it } from 'vitest';
import { ENGINE_VERSION } from '../shared/voice';
import { gpuFailureOf, parseGpuFailure } from './paths';

describe('a graphics failure, remembered', () => {
  it('names the device alone, as Settings says it; the exit code stays in the log', () => {
    const failure = gpuFailureOf('Integrated graphics (TM) 8', 7);
    expect(failure).toEqual({
      at: 7,
      engine: ENGINE_VERSION,
      reason: 'Integrated graphics (TM) 8',
    });
    expect(failure.reason).not.toMatch(/exit|code|\d{3,}/);
    expect(parseGpuFailure(JSON.parse(JSON.stringify(failure)))).toEqual(failure);
  });
});
