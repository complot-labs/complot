import { describe, expect, it } from 'vitest';
import {
  CHAT,
  chatFit,
  chatMax,
  chatView,
  chatWidth,
  PAGE_EDGES,
  PAGE_MIN,
  sidebarYields,
  storedChatWidth,
} from './chat-column';

describe('the conversation beside the page, large', () => {
  it('sits beside the page only where both keep their least width', () => {
    // The page's own box sits inset in its side: its edges are not the page's width.
    expect(chatFit(CHAT.min + PAGE_MIN + PAGE_EDGES)).toBe('beside');
    expect(chatFit(CHAT.min + PAGE_MIN + PAGE_EDGES - 1)).toBe('switch');
    // 1280 × 800 with the sidebar: the card is about 990 px wide.
    expect(chatFit(990)).toBe('beside');
    // 720 × 600: about 700 px.
    expect(chatFit(700)).toBe('switch');
  });

  it('the sidebar gives way where the page would be under its least width beside it', () => {
    // 720 wide, the sidebar 264: the page was 422 px, in its narrow layout.
    expect(sidebarYields(720, 264)).toBe(true);
    expect(sidebarYields(1280, 264)).toBe(false);
    expect(sidebarYields(264 + 16 + PAGE_EDGES + PAGE_MIN, 264)).toBe(false);
    expect(sidebarYields(264 + 16 + PAGE_EDGES + PAGE_MIN - 1, 264)).toBe(true);
  });

  it('starts at its initial width and keeps what the person dragged it to', () => {
    expect(chatWidth(0, 1200)).toBe(CHAT.initial);
    expect(chatWidth(520, 1200)).toBe(520);
  });

  it('never takes the page under its least width, and never goes under its own', () => {
    expect(chatWidth(900, 1000)).toBe(1000 - PAGE_MIN - PAGE_EDGES);
    expect(chatMax(1000)).toBe(1000 - PAGE_MIN - PAGE_EDGES);
    // 1280 wide the room is about 1008 px: dragged to its widest, the column leaves the page
    // 560 px, not the 534 its box got when its edges were counted as page.
    expect(1008 - chatMax(1008) - PAGE_EDGES).toBe(PAGE_MIN);
    expect(chatWidth(100, 1200)).toBe(CHAT.min);
    // A stored width wider than the room now is kept for a wider window: only the drawing clamps.
    expect(chatWidth(700, 1600)).toBe(700);
  });

  it('stores the initial width as 0, so it keeps following the default', () => {
    expect(storedChatWidth(CHAT.initial)).toBe(0);
    expect(storedChatWidth(455.4)).toBe(455);
  });

  it('beside: the column or the floating field, never both', () => {
    expect(chatView(1000, true, false)).toEqual({
      fit: 'beside',
      chat: true,
      page: true,
      floating: false,
    });
    expect(chatView(1000, false, false)).toEqual({
      fit: 'beside',
      chat: false,
      page: true,
      floating: true,
    });
    // The switch of the narrow view does not count where both fit.
    expect(chatView(1000, false, true).chat).toBe(false);
  });

  it('narrow: one at a time, the page with its field first', () => {
    expect(chatView(700, true, false)).toEqual({
      fit: 'switch',
      chat: false,
      page: true,
      floating: true,
    });
    expect(chatView(700, false, true)).toEqual({
      fit: 'switch',
      chat: true,
      page: false,
      floating: false,
    });
  });
});
