import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

/**
 * A plain protocol client of the app's tool hub, for tests and scripts. The
 * app writes each test grant's address to `<dir>/<name>.json` when it starts
 * with `COMPLOT_TEST_TOOL_GRANTS` and `COMPLOT_TEST_TOOL_DIR` (see the browser
 * domain); the bearer token in it lives only as long as that app does.
 */

export interface TestGrantSpec {
  readonly name: string;
  readonly profile: string;
  readonly mode: 'ask' | 'guided' | 'free';
  readonly approval: 'allow' | 'allowForSite' | 'deny';
  readonly evaluate?: boolean;
  readonly uploadRoots?: readonly string[];
}

export function grantEnv(dir: string, grants: readonly TestGrantSpec[]): Record<string, string> {
  return { COMPLOT_TEST_TOOL_GRANTS: JSON.stringify(grants), COMPLOT_TEST_TOOL_DIR: dir };
}

export interface ToolText {
  readonly text: string;
  readonly isError: boolean;
  readonly images: number;
}

export interface HubClient {
  call(tool: string, args?: Record<string, unknown>): Promise<ToolText>;
  tools(): Promise<string[]>;
  close(): Promise<void>;
}

export async function waitForGrant(dir: string, name: string, timeoutMs = 30_000): Promise<void> {
  const file = join(dir, `${name}.json`);
  const deadline = Date.now() + timeoutMs;
  while (!existsSync(file)) {
    if (Date.now() > deadline) throw new Error(`No grant ${name} after ${timeoutMs} ms`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

export async function connectHub(dir: string, name: string): Promise<HubClient> {
  await waitForGrant(dir, name);
  const grant = JSON.parse(readFileSync(join(dir, `${name}.json`), 'utf8')) as {
    url: string;
    headers: Record<string, string>;
  };
  const client = new Client({ name: 'complot-test', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(grant.url), {
    requestInit: { headers: grant.headers },
  });
  await client.connect(transport);
  return {
    async call(tool, args = {}) {
      const result = (await client.callTool({ name: tool, arguments: args }, undefined, {
        timeout: 120_000,
      })) as { content: { type: string; text?: string }[]; isError?: boolean };
      return {
        text: result.content
          .filter((part) => part.type === 'text')
          .map((part) => part.text ?? '')
          .join('\n'),
        isError: result.isError === true,
        images: result.content.filter((part) => part.type === 'image').length,
      };
    },
    async tools() {
      return (await client.listTools()).tools.map((tool) => tool.name);
    },
    close: () => client.close(),
  };
}

/** Replaces email addresses in text meant for a log or a report. */
export function maskEmails(text: string): string {
  return text.replace(/([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+)/g, '$1***@$2');
}
