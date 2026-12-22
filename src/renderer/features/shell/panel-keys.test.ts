import { describe, expect, it } from 'vitest';
import { panelKeys } from './panel-keys';

describe('each section keeps its own side panel', () => {
  it('Agents and Code read and write different keys', () => {
    const agents = panelKeys('agents');
    const code = panelKeys('code');
    expect(agents.open).not.toBe(code.open);
    expect(agents.width).not.toBe(code.width);
  });

  it('and so do the two views of Code', () => {
    const keys = [panelKeys('code'), panelKeys('terminals'), panelKeys('agents')];
    expect(new Set(keys.map((one) => one.open)).size).toBe(3);
    expect(new Set(keys.map((one) => one.width)).size).toBe(3);
  });

  it('Code keeps the keys every panel used before, as does a panel outside the shell', () => {
    expect(panelKeys('code')).toEqual({
      open: 'workspace.panelOpen',
      width: 'workspace.panelWidth',
    });
    expect(panelKeys(null)).toEqual(panelKeys('code'));
  });
});
