import { describe, expect, it } from 'vitest';
import { toolUpdatesStrings } from './strings';
import { putBackWords } from './words';

const s = toolUpdatesStrings.en;
const COMMAND =
  "npm install -g --prefix 'C:\\Users\\someone\\AppData\\Roaming\\npm' --prefer-offline opencode-ai@1.19.6";

describe('a failed move between packages, on its card', () => {
  it('says the version that was installed is back, with nothing to run', () => {
    expect(
      putBackWords({ version: '1.19.6', done: true, command: COMMAND }, 'OpenCode', s),
    ).toEqual({
      line: 'OpenCode 1.19.6 was put back',
      fix: null,
      command: null,
    });
  });

  it('when it could not be put back, says so and gives the one command that puts it back', () => {
    expect(
      putBackWords({ version: '1.19.6', done: false, command: COMMAND }, 'OpenCode', s),
    ).toEqual({
      line: 'OpenCode 1.19.6 could not be put back',
      fix: 'Run this in PowerShell to put OpenCode back',
      command: COMMAND,
    });
  });
});
