// A tiny tool server started by a local command, for tests: newline-delimited
// JSON-RPC on stdin/stdout, as a connected app of the person would speak it.
// It says what it was given (its pid, whether its secret arrived and how long
// it is, whether any of the app's own variables leaked in), never the secret.
import { createInterface } from 'node:readline';

const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
let initialized = 0;
const waiting = new Map();

createInterface({ input: process.stdin }).on('line', (line) => {
  if (line.trim() === '') return;
  const message = JSON.parse(line);
  const { id, method, params } = message;
  if (method === undefined) return; // an answer to our own request
  if (id === undefined) {
    if (method === 'notifications/cancelled') {
      const done = waiting.get(params.requestId);
      waiting.delete(params.requestId);
      done?.();
    }
    return;
  }
  switch (method) {
    case 'initialize':
      initialized++;
      send({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: params.protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: 'stdio-app', version: '1.0.0' },
        },
      });
      // A request of its own, which a plain relay cannot carry back.
      send({ jsonrpc: '2.0', id: 'roots-1', method: 'roots/list', params: {} });
      return;
    case 'tools/list':
      send({
        jsonrpc: '2.0',
        id,
        result: {
          tools: [
            {
              name: 'whoami',
              description: 'Says what it was given.',
              inputSchema: { type: 'object', properties: {} },
            },
            {
              name: 'wait',
              description: 'Waits until cancelled.',
              inputSchema: { type: 'object', properties: {} },
            },
          ],
        },
      });
      return;
    case 'tools/call':
      if (params.name === 'wait') {
        waiting.set(id, () =>
          send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: 'cancelled' }] } }),
        );
        return;
      }
      send({
        jsonrpc: '2.0',
        id,
        result: {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                pid: process.pid,
                secretLength: (process.env.FIXTURE_SECRET ?? '').length,
                leaked: Object.keys(process.env).filter((key) => key.startsWith('COMPLOT_')),
                initialized,
                args: process.argv.slice(2),
              }),
            },
          ],
        },
      });
      return;
    default:
      send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Unknown method ${method}` } });
  }
});
