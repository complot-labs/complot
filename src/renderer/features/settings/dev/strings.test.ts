import { describe, expect, it } from 'vitest';
import { agyStrings } from '../../../../host/sessions/drivers/antigravity/strings';
import { cursorStrings } from '../../../../host/sessions/drivers/cursor/strings';
import { openCodeStrings } from '../../../../host/sessions/drivers/opencode/strings';
import { sessionStrings } from '../../../../host/sessions/strings';
import { LANGUAGES } from '../../../../shared/i18n';
import { settingsDevStrings } from './strings';

describe('the Settings fixtures', () => {
  it('say exactly what the drivers say, in each language', () => {
    for (const language of LANGUAGES) {
      const words = settingsDevStrings[language];
      expect(words.signedOut).toBe(openCodeStrings[language].signedOut);
      const agy = agyStrings[language];
      expect(words.noAnswer).toBe(agy.probeFailed(agy.exitCode(2)));
      expect(words.notInstalled).toBe(cursorStrings[language].notInstalled);
      expect(words.usageLater).toBe(sessionStrings[language].limitsNotYet);
    }
  });
});
