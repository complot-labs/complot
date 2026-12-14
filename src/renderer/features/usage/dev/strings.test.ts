import { describe, expect, it } from 'vitest';
import { agyStrings } from '../../../../host/sessions/drivers/antigravity/strings';
import { cursorStrings } from '../../../../host/sessions/drivers/cursor/strings';
import { openCodeStrings } from '../../../../host/sessions/drivers/opencode/strings';
import { sessionStrings } from '../../../../host/sessions/strings';
import { LANGUAGES } from '../../../../shared/i18n';
import { usageDevStrings } from './strings';

describe('the usage fixtures', () => {
  it('say exactly what the drivers and the engine say, in each language', () => {
    for (const language of LANGUAGES) {
      const words = usageDevStrings[language];
      expect(words.timedOut).toBe(sessionStrings[language].limitsTimedOut);
      expect(words.opencode).toBe(openCodeStrings[language].limits);
      expect(words.cursor).toBe(cursorStrings[language].limits);
      expect(words.antigravity).toBe(agyStrings[language].limits);
    }
  });
});
