import { describe, expect, it } from 'vitest';
import { appsStrings } from '../catalog/strings';
import { readingStrings } from '../reading/strings';

describe('the words of a watch', () => {
  it('Start again reads the same in the Watches section and on the ended line', () => {
    for (const language of ['en', 'es'] as const) {
      expect(appsStrings[language].watchStartAgain).toBe(readingStrings[language].startAgain);
    }
  });
});
