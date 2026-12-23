/**
 * Stands in for Tailscale's command line in tests; the real one is never run by them. What it
 * answers is written after its documentation and its published source (version 1.106), and was
 * held against what a real 1.106.6 on Windows answered (every name and number here is made up):
 * https://tailscale.com/docs/reference/tailscale-cli/serve ·
 * https://github.com/tailscale/tailscale/blob/v1.106.6/ipn/ipnstate/ipnstate.go ·
 * https://github.com/tailscale/tailscale/blob/v1.106.6/ipn/serve.go ·
 * https://github.com/tailscale/tailscale/blob/v1.106.6/cmd/tailscale/cli/serve_legacy.go
 *
 *   node tailscale.mjs <state file> <arguments…>
 */
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';

const [file, ...args] = process.argv.slice(2);
const read = () => JSON.parse(readFileSync(file, 'utf8'));
const write = (state) => writeFileSync(file, JSON.stringify(state));
const state = read();
appendFileSync(`${file}.calls`, `${args.join(' ')}\n`);
const name = 'my-pc.tail1234.ts.net';
const LOGIN = 'https://login.tailscale.com/a/0123456789abcdef';
const ALLOW = 'https://login.tailscale.com/f/serve?node=nQ7rT2kW4x11CNTRL';
const wait = () => new Promise((done) => setTimeout(done, 50));

if (state.stopped) {
  process.stderr.write(
    'failed to connect to local tailscaled process; is the Tailscale service running?\n',
  );
  process.exit(1);
}

const [command, sub] = args;
if (command === 'status') {
  const running = state.backend === 'Running';
  const status = {
    Version: '1.106.6-1-t000000000-g000000000',
    TUN: true,
    BackendState: state.backend,
    HaveNodeKey: running,
    AuthURL: state.authUrl ?? '',
    TailscaleIPs: running ? ['100.101.102.103'] : null,
    Self: {
      ID: 'n000000000CNTRL',
      NodeID: 1,
      PublicKey: 'nodekey:0000000000000000',
      HostName: 'my-pc',
      DNSName: running ? `${name}.` : '',
      OS: 'windows',
      Online: running,
      ExitNode: false,
      Active: false,
      ...(running
        ? {
            Capabilities: ['https://tailscale.com/cap/is-owner', ...(state.https ? ['https'] : [])],
            CapMap: {
              'default-auto-update': [true],
              'https://tailscale.com/cap/is-owner': null,
              'tailnet-display-name': ['a@example.com'],
              ...(state.https ? { https: null, funnel: null } : {}),
            },
          }
        : {}),
      InNetworkMap: running,
    },
    Health: [],
    MagicDNSSuffix: running ? 'tail1234.ts.net' : '',
    CurrentTailnet: running
      ? {
          Name: 'a@example.com',
          MagicDNSSuffix: 'tail1234.ts.net',
          MagicDNSEnabled: state.names !== false,
        }
      : null,
    CertDomains: running && state.https ? [name] : null,
    ExtraRecords: null,
    Peer: null,
    User: running ? { 1: { ID: 1, LoginName: 'a@example.com', DisplayName: 'A' } } : null,
    ClientVersion: { RunningLatest: true },
  };
  process.stdout.write(`${JSON.stringify(status, null, 2)}\n`);
} else if (command === 'serve' && sub === 'status') {
  process.stdout.write(`${JSON.stringify(state.serve ?? {}, null, 2)}\n`);
} else if (command === 'serve') {
  const port = args.find((arg) => arg.startsWith('--https='))?.slice(8) ?? '443';
  const key = `${name}:${port}`;
  const serve = state.serve ?? {};
  if (args.at(-1) === 'off') {
    const path = args.find((arg) => arg.startsWith('--set-path='))?.slice(11);
    const handlers = serve.Web?.[key]?.Handlers;
    if (handlers?.[path ?? '/'] === undefined || (state.wholeOnly && path !== undefined)) {
      process.stderr.write('error: failed to remove web serve: handler does not exist\n');
      process.exit(1);
    }
    if (path === undefined) for (const one of Object.keys(handlers)) delete handlers[one];
    else delete handlers[path];
    if (Object.keys(handlers).length === 0) {
      delete serve.Web[key];
      delete serve.TCP[port];
    }
    if (Object.keys(serve.Web ?? {}).length === 0) delete serve.Web;
    if (Object.keys(serve.TCP ?? {}).length === 0) delete serve.TCP;
    write({ ...state, serve });
  } else {
    if (!state.allowed) {
      process.stdout.write(
        `\nServe is not enabled on your tailnet.\nTo enable, visit:\n\n         ${ALLOW}\n\n`,
      );
      // It blocks until its network allows it, for as long as that takes.
      while (state.waits && !read().allowed) await wait();
      if (!read().allowed) process.exit(0);
      process.stdout.write('Success.\n');
    }
    const target = args.at(-1);
    serve.TCP = { ...serve.TCP, [port]: { HTTPS: true } };
    serve.Web = { ...serve.Web, [key]: { Handlers: { ...serve.Web?.[key]?.Handlers } } };
    // As the real one: whatever was at that path is replaced, and its public way is closed.
    serve.Web[key].Handlers['/'] = { Proxy: target };
    if (serve.AllowFunnel !== undefined) delete serve.AllowFunnel[key];
    write({ ...read(), serve });
    process.stdout.write(
      `Available within your tailnet:\n\nhttps://${name}/\n|-- proxy ${target}\n\nServe started and running in the background.\nTo disable the proxy, run: tailscale serve --https=${port} off\n`,
    );
  }
} else if (command === 'up') {
  if (state.upFails) {
    process.stderr.write(
      "Error: changing settings via 'tailscale up' requires mentioning all non-default flags\n",
    );
    process.exit(1);
  }
  if (state.backend === 'NeedsLogin') {
    process.stderr.write(`\nTo authenticate, visit:\n\n\t${LOGIN}\n\n`);
    while (read().backend === 'NeedsLogin') await wait();
    process.stderr.write('Success.\n');
  } else write({ ...state, backend: 'Running' });
} else {
  process.stderr.write(`unknown subcommand: ${command}\n`);
  process.exit(2);
}
