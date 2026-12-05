import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'],
    environment: 'node',
    // No test may start an installed tool by booting a host. A live test opts in itself.
    env: { COMPLOT_PROVIDERS: 'none' },
  },
});
