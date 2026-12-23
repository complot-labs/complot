/**
 * The phone's page on its own, with a computer that is held in the page, for work on how it looks:
 *
 *   node scripts/pocket-page.ts [port]   →  http://127.0.0.1:4192/stand.html
 *
 * `src/pocket/dev/stand-in.ts` says what the address can ask for. With a real host behind it, see
 * `pnpm pocket:dev`.
 */
import { resolve } from 'node:path';
import { createServer } from 'vite';
import { pocketConfig } from './build/pocket.ts';

const root = resolve(import.meta.dirname, '..');
const server = await createServer({
  ...pocketConfig({ root, out: resolve(root, 'out'), dev: true }),
  server: { host: '127.0.0.1', port: Number(process.argv[2] ?? 4192), strictPort: true },
});
await server.listen();
server.printUrls();
