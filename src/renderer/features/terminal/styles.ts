/**
 * xterm writes some of its CSS (scrollbar colors, the DOM renderer's cell
 * sizes and colors) into `<style>` elements it creates. The app's policy
 * (`style-src 'self'`) ignores inline style elements, so each one under a
 * terminal is mirrored into a constructed stylesheet adopted by the document,
 * which the policy allows, and kept in step as xterm rewrites it.
 */

const mirrored = new Map<HTMLStyleElement, CSSStyleSheet>();

function sync(element: HTMLStyleElement): void {
  let sheet = mirrored.get(element);
  if (sheet === undefined) {
    sheet = new CSSStyleSheet();
    mirrored.set(element, sheet);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  }
  try {
    sheet.replaceSync(element.textContent ?? '');
  } catch {
    // xterm's own CSS always parses; ignore anything else
  }
}

function drop(element: HTMLStyleElement): void {
  const sheet = mirrored.get(element);
  if (sheet === undefined) return;
  mirrored.delete(element);
  document.adoptedStyleSheets = document.adoptedStyleSheets.filter((item) => item !== sheet);
}

function styleElements(node: Node): HTMLStyleElement[] {
  if (node instanceof HTMLStyleElement) return [node];
  if (node instanceof Element) return [...node.querySelectorAll('style')];
  return [];
}

/** Mirrors the style elements under `root` until the returned function is called. */
export function mirrorInlineStyles(root: HTMLElement): () => void {
  for (const element of styleElements(root)) sync(element);
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      const target = record.target;
      if (target instanceof HTMLStyleElement) sync(target);
      else if (target.parentNode instanceof HTMLStyleElement) sync(target.parentNode);
      for (const node of record.addedNodes)
        for (const element of styleElements(node)) sync(element);
      for (const node of record.removedNodes)
        for (const element of styleElements(node)) drop(element);
    }
  });
  observer.observe(root, { childList: true, subtree: true, characterData: true });
  return () => {
    observer.disconnect();
    for (const element of [...mirrored.keys()]) {
      if (root.contains(element) || !element.isConnected) drop(element);
    }
  };
}
