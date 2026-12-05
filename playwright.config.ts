import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/smoke',
  timeout: 240_000,
  workers: 1,
  retries: 0,
  reporter: 'list',
  outputDir: 'test-results',
});
