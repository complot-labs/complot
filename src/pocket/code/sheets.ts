/**
 * The terminal library writes the sizes and colors of its cells into style elements. The page's
 * policy takes no style element, and says so in the console each time one is written, so here the
 * library is given a plain element in the place of each, and what it writes there becomes a sheet
 * the page adopts, which the policy allows.
 */

const TAG = 'pk-sheet';

/**
 * Runs `make` with plain elements in the place of the style elements it asks the page for. The
 * library makes all of its own as it opens, some from a document it is given and some from the
 * page's, so the page's is the one that answers, for as long as that takes.
 */
export function withoutStyles(make: () => void): void {
  const real = document.createElement.bind(document);
  document.createElement = ((tag: string, options?: ElementCreationOptions) =>
    real(tag.toLowerCase() === 'style' ? TAG : tag, options)) as typeof document.createElement;
  try {
    make();
  } finally {
    // What stood over the document's own goes, and its own answers again.
    Reflect.deleteProperty(document, 'createElement');
  }
}

/** Adopts what is written in those elements under `root`, as it changes, until it is called. */
export function sheetsOf(root: HTMLElement): () => void {
  const sheets = new Map<Element, CSSStyleSheet>();
  const read = (): void => {
    const now = [...root.querySelectorAll(TAG)];
    for (const element of now) {
      let sheet = sheets.get(element);
      if (sheet === undefined) {
        sheet = new CSSStyleSheet();
        sheets.set(element, sheet);
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
      }
      sheet.replaceSync(element.textContent ?? '');
    }
    for (const [element, sheet] of sheets) if (!now.includes(element)) drop(element, sheet);
  };
  const drop = (element: Element, sheet: CSSStyleSheet): void => {
    sheets.delete(element);
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((one) => one !== sheet);
  };
  const watch = new MutationObserver((records) => {
    // The rows it draws change all the time; a sheet hardly ever.
    const written = records.some(({ target, addedNodes, removedNodes }) =>
      [target, target.parentNode, ...addedNodes, ...removedNodes].some(
        (node) => node instanceof Element && node.localName === TAG,
      ),
    );
    if (written) read();
  });
  watch.observe(root, { childList: true, subtree: true, characterData: true });
  read();
  return () => {
    watch.disconnect();
    for (const [element, sheet] of [...sheets]) drop(element, sheet);
  };
}
