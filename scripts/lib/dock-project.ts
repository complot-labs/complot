import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * A small throwaway project for the side panel's scripted runs and tests: a
 * git repository with a committed tree, one modified file, one new file, an
 * ignored folder, a heavy folder, a picture, a Markdown file, a file of
 * 50,000 lines, and scripts in its manifest (one serves a page on 127.0.0.1).
 */

// A 2 × 2 PNG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR4nGNkYPj/n4GBgYGJAQoAHxcCAr7CqDAAAAAASUVORK5CYII=',
  'base64',
);

const APP = `import { add } from './util/math';

export interface Greeting {
  readonly name: string;
  readonly excited: boolean;
}

/** Says hello. */
export function greet({ name, excited }: Greeting): string {
  const mark = excited ? '!' : '.';
  return \`Hello, \${name}\${mark}\`;
}

export function total(values: readonly number[]): number {
  return values.reduce((sum, value) => add(sum, value), 0);
}

const answer = total([1, 2, 3]);
console.log(greet({ name: 'world', excited: answer > 5 }));
`;

const SERVER = `const http = require('node:http');
const page = '<!doctype html><title>Demo app</title><body style="font:16px system-ui;margin:32px">' +
  '<h1>Demo app</h1><p id="count">0 clicks</p><button id="more">One more</button>' +
  '<script>let n = 0; document.getElementById("more").onclick = () => { n += 1; ' +
  'document.getElementById("count").textContent = n + " clicks"; };</script></body>';
const server = http.createServer((request, response) => {
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  response.end(page);
});
server.listen(0, '127.0.0.1', () => {
  console.log('Listening on http://127.0.0.1:' + server.address().port + '/');
});
`;

export function git(cwd: string, args: readonly string[], home: string): string {
  return execFileSync('git', [...args], {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    env: {
      ...process.env,
      GIT_CONFIG_GLOBAL: join(home, 'gitconfig'),
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_TERMINAL_PROMPT: '0',
    },
  });
}

/** Creates the project in `dir` (which must not exist yet). `home` holds the throwaway git config. */
export function makeDockProject(dir: string, home: string): string {
  mkdirSync(home, { recursive: true });
  writeFileSync(
    join(home, 'gitconfig'),
    '[user]\n\tname = Dock Test\n\temail = dock@example.test\n',
  );
  for (const folder of ['src/util', 'docs', 'assets', 'dist', 'node_modules/left-pad', 'data']) {
    mkdirSync(join(dir, folder), { recursive: true });
  }
  const write = (path: string, text: string | Buffer): void => writeFileSync(join(dir, path), text);
  write(
    'package.json',
    `${JSON.stringify(
      {
        name: 'dock-demo',
        private: true,
        scripts: {
          dev: 'node server.js',
          test: 'node -e "console.log(\'3 passed\')"',
          lint: 'node -e "console.error(\'1 problem\'); process.exit(1)"',
        },
      },
      null,
      2,
    )}\n`,
  );
  write('.gitignore', 'dist/\nnode_modules/\n*.log\n');
  write(
    'README.md',
    '# Dock demo\n\nA small project for the side panel.\n\n- `src/app.ts` greets\n- `server.js` serves one page\n\n```ts\nconst x: number = 1;\n```\n',
  );
  write('server.js', SERVER);
  write('src/app.ts', APP);
  write(
    'src/util/math.ts',
    'export function add(a: number, b: number): number {\n  return a + b;\n}\n',
  );
  write('src/styles.css', 'body {\n  margin: 0;\n  color: #222;\n}\n');
  write('docs/notes.md', '# Notes\n\nNothing yet.\n');
  write('assets/logo.png', PNG);
  write('dist/out.js', 'console.log("built");\n');
  write('node_modules/left-pad/index.js', 'module.exports = (s) => s;\n');
  write('debug.log', 'ignored by the repository\n');
  const lines: string[] = [];
  for (let n = 1; n <= 50_000; n++) lines.push(`const value${n} = ${n}; // line ${n}`);
  write('data/large.ts', `${lines.join('\n')}\n`);
  git(dir, ['init', '-q', '-b', 'main'], home);
  git(dir, ['add', '-A'], home);
  git(dir, ['commit', '-q', '-m', 'Start'], home);
  // One modified file and one the repository does not know yet.
  write('src/app.ts', APP.replace("'world'", "'there'"));
  write('src/new-file.ts', 'export const fresh = true;\n');
  return dir;
}
