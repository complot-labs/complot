import { registerHooks } from 'node:module';

/**
 * Lets a script run the app's TypeScript sources directly with Node's type
 * stripping: the sources import without file extensions (the bundler adds
 * them), so a relative import without one is tried with `.ts`.
 *
 * Import this module first, then load app modules with `await import(...)`.
 */
registerHooks({
  resolve(specifier, context, nextResolve) {
    const relative = specifier.startsWith('./') || specifier.startsWith('../');
    if (relative && !/\.[cm]?[jt]sx?$/.test(specifier)) {
      try {
        return nextResolve(`${specifier}.ts`, context);
      } catch {
        // Not a TypeScript file: resolve as written.
      }
    }
    return nextResolve(specifier, context);
  },
});
