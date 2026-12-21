import { describe, expect, it } from 'vitest';
import {
  expoLink,
  hostUriOf,
  isLoopback,
  isRunningStatus,
  linkInLines,
  manifestOf,
  portsInUrls,
  portsOf,
  projectRootOf,
  readExpoProject,
  START_COMMAND,
  sameFolder,
  serverWords,
  startPlan,
} from './expo';

const app = (extra: Record<string, unknown> = {}) => ({
  name: 'shop-app',
  dependencies: { expo: '~54.0.0', react: '19.1.0', 'react-native': '0.81.0' },
  scripts: { start: 'expo start' },
  ...extra,
});

describe('readExpoProject: the signs of an Expo app', () => {
  it('the expo package and an app.json with an expo key', () => {
    const project = readExpoProject({
      root: 'C:/work/shop',
      manifest: app(),
      appJson: { expo: { name: 'Shop' } },
      names: ['package.json', 'app.json'],
    });
    expect(project).toEqual({
      root: 'C:/work/shop',
      name: 'Shop',
      web: false,
      ports: [8081, 8082, 8083, 8084],
      start: { kind: 'script', name: 'start', command: 'expo start' },
    });
  });

  it('an app.config.ts counts as the app config; the name then comes from the package', () => {
    const project = readExpoProject({
      root: 'C:/work/shop',
      manifest: app(),
      appJson: null,
      names: ['App.config.ts', 'package.json'],
    });
    expect(project?.name).toBe('shop-app');
  });

  it('a library that depends on expo but has no app config is not an app', () => {
    expect(
      readExpoProject({ root: 'C:/lib', manifest: app(), appJson: null, names: ['package.json'] }),
    ).toBeNull();
    // An app.json without the expo key belongs to something else.
    expect(
      readExpoProject({
        root: 'C:/lib',
        manifest: app(),
        appJson: { name: 'x', displayName: 'X' },
        names: ['package.json', 'app.json'],
      }),
    ).toBeNull();
  });

  it('without the expo package nothing is an Expo app', () => {
    expect(
      readExpoProject({
        root: 'C:/web',
        manifest: { dependencies: { react: '19' } },
        appJson: { expo: {} },
        names: ['app.json'],
      }),
    ).toBeNull();
    expect(readExpoProject({ root: 'C:/x', manifest: null, appJson: null, names: [] })).toBeNull();
  });

  it('web support is react-dom and react-native-web, in either list', () => {
    const project = readExpoProject({
      root: 'C:/work/shop',
      manifest: app({
        dependencies: { expo: '~54', 'react-native-web': '~0.21.0' },
        devDependencies: { 'react-dom': '19.1.0' },
      }),
      appJson: null,
      names: ['app.config.js'],
    });
    expect(project?.web).toBe(true);
  });
});

describe('startPlan: what the one press runs', () => {
  it("the project's own script that only starts the server", () => {
    expect(startPlan([['start', 'expo start']])).toEqual({
      kind: 'script',
      name: 'start',
      command: 'expo start',
    });
    expect(startPlan([['dev', 'expo start --port 8090 --clear']])).toMatchObject({ name: 'dev' });
  });

  it('never a script that opens a browser or a simulator, nor one that chains other commands', () => {
    expect(startPlan([['web', 'expo start --web']])).toEqual({
      kind: 'command',
      command: START_COMMAND,
    });
    expect(startPlan([['start', 'expo start -w']])).toEqual({
      kind: 'command',
      command: START_COMMAND,
    });
    expect(startPlan([['ios', 'expo start --ios']])).toEqual({
      kind: 'command',
      command: START_COMMAND,
    });
    expect(startPlan([['start', 'node seed.js && expo start']])).toEqual({
      kind: 'command',
      command: START_COMMAND,
    });
    expect(startPlan([])).toEqual({ kind: 'command', command: START_COMMAND });
  });

  it('prefers the script named start among several', () => {
    expect(
      startPlan([
        ['dev', 'expo start --dev-client'],
        ['start', 'expo start'],
      ]),
    ).toMatchObject({ name: 'start' });
  });
});

describe('the ports a server may answer on', () => {
  it("a script's own port first, then Metro's", () => {
    expect(portsOf([['start', 'expo start --port 8090']])).toEqual([8090, 8081, 8082, 8083, 8084]);
    expect(portsOf([['start', 'expo start -p=19006']])[0]).toBe(19006);
    expect(portsOf([['other', 'vite --port 5173']])).toEqual([8081, 8082, 8083, 8084]);
  });

  it('the local addresses a terminal printed', () => {
    expect(
      portsInUrls(['http://localhost:8082', 'http://127.0.0.1:8083/x', 'https://example.test:9']),
    ).toEqual([8082, 8083]);
  });
});

describe("the server's answers", () => {
  it('a running status, and the folder it serves in any spelling of the path', () => {
    expect(isRunningStatus('packager-status:running')).toBe(true);
    expect(isRunningStatus('Cannot GET /status')).toBe(false);
    expect(sameFolder('C:\\work\\Shop\\', 'c:/work/shop')).toBe(true);
    expect(sameFolder('C:/work/shop', 'C:/work/shop2')).toBe(false);
    // As Expo's CLI sends it: percent-encoded.
    expect(sameFolder(projectRootOf('D:%5Cwork%5CMy%20shop'), 'D:\\work\\My shop')).toBe(true);
    expect(projectRootOf('C:\\work\\shop')).toBe('C:\\work\\shop');
    expect(projectRootOf('C:/work/100%')).toBe('C:/work/100%');
  });

  it('the announced address from a manifest, plain or in parts', () => {
    const manifest = { extra: { expoClient: { hostUri: '192.168.1.5:8081' } } };
    expect(hostUriOf(manifest)).toBe('192.168.1.5:8081');
    expect(hostUriOf({ extra: { expoGo: { debuggerHost: '10.0.0.2:8090' } } })).toBe(
      '10.0.0.2:8090',
    );
    expect(hostUriOf({ extra: { expoClient: { hostUri: 'javascript:alert(1)' } } })).toBeNull();
    const body = [
      '--formdata-boundary',
      'content-disposition: form-data; name="manifest"',
      'content-type: application/json',
      '',
      JSON.stringify(manifest),
      '--formdata-boundary--',
    ].join('\r\n');
    expect(hostUriOf(manifestOf(body, 'multipart/mixed; boundary=formdata-boundary'))).toBe(
      '192.168.1.5:8081',
    );
    expect(manifestOf('not json', 'application/json')).toBeNull();
    expect(expoLink('192.168.1.5:8081')).toBe('exp://192.168.1.5:8081');
  });

  it('the last link a terminal printed', () => {
    expect(linkInLines(['› Metro waiting on exp://192.168.1.5:8081', 'Web is waiting'])).toBe(
      'exp://192.168.1.5:8081',
    );
    expect(linkInLines(['› Metro waiting on exp://192.168.1.5:80'])).toBe('exp://192.168.1.5:80');
    expect(linkInLines(['nothing here'])).toBeNull();
    // An address of this computer only is no link for a phone (`expo start --localhost`).
    expect(linkInLines(['› Metro waiting on exp://127.0.0.1:8081'])).toBeNull();
  });

  it('knows an address no phone can open', () => {
    // Expo answers its manifest with the host it was asked on: asked as localhost, 127.0.0.1.
    expect(isLoopback('127.0.0.1:8081')).toBe(true);
    expect(isLoopback('localhost:8081')).toBe(true);
    expect(isLoopback('[::1]:8081')).toBe(true);
    expect(isLoopback('192.168.1.5:8081')).toBe(false);
    expect(isLoopback('127.example.com:8081')).toBe(false);
  });
});

describe("serverWords: the server's own words when it fails or asks", () => {
  it('keeps errors and questions, as written, and leaves the progress out', () => {
    const lines = [
      'Starting project at C:\\work\\shop',
      'Starting Metro Bundler',
      '› Port 8081 is being used by another process',
      '? Use port 8082 instead? › (Y/n)',
    ];
    expect(serverWords(lines)).toEqual([
      '› Port 8081 is being used by another process',
      '? Use port 8082 instead? › (Y/n)',
    ]);
  });

  it("the CLI's errors and a missing command", () => {
    expect(
      serverWords([
        "CommandError: It looks like you are trying to use web support but don't have the required dependencies installed.",
        "'expo' is not recognized as an internal or external command,",
      ]),
    ).toHaveLength(2);
    expect(serverWords(['Logs for your project will appear below.'])).toEqual([]);
  });

  it('keeps the latest four, without repeating a line', () => {
    const lines = ['Error: a', 'Error: a', 'Error: b', 'Error: c', 'Error: d', 'Error: e'];
    expect(serverWords(lines)).toEqual(['Error: b', 'Error: c', 'Error: d', 'Error: e']);
  });
});
