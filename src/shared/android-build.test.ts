import { describe, expect, it } from 'vitest';
import {
  BUILD_COMMAND,
  buildPlan,
  buildWords,
  devClientLink,
  missingNativeLine,
  packageOf,
  readBuildSigns,
} from './android-build';

const manifest = (deps: Record<string, string>, scripts: Record<string, string> = {}) => ({
  name: 'shop',
  dependencies: { expo: '~54.0.0', react: '19.1.0', 'react-native': '0.81.5', ...deps },
  scripts,
});

describe('a project that runs in its own build', () => {
  it('knows it from the development client in its dependencies', () => {
    const signs = readBuildSigns({
      manifest: manifest({ 'expo-dev-client': '~6.0.0' }),
      appJson: { expo: { slug: 'Shop-App', android: { package: 'com.example.shop' } } },
      configText: null,
      serverLines: [],
    });
    expect(signs.reason).toBe('dev-client');
    expect(signs.devClient).toBe(true);
    expect(signs.package).toBe('com.example.shop');
    expect(signs.scheme).toBe('exp+shop-app');
  });

  it('knows it from the server saying a native module is missing, in the library’s own words', () => {
    // As Metro printed them for a real project opened in Expo Go (SDK 54).
    const lines = [
      'Android Bundled 95012ms index.js (2798 modules)',
      " ERROR  Error: The package 'react-native-compressor' doesn't seem to be linked. Make sure:",
      ' ERROR  Failed to install react-native-audio-api: The native module could not be found.',
    ];
    const signs = readBuildSigns({
      manifest: manifest({ 'react-native-compressor': '^1.0.0' }),
      appJson: null,
      configText: null,
      serverLines: lines,
    });
    expect(signs.reason).toBe('native-module');
    expect(signs.line).toContain('native module could not be found');
    expect(
      missingNativeLine([
        "Invariant Violation: TurboModuleRegistry.getEnforcing(...): 'RNFSManager' could not be found.",
      ]),
    ).not.toBeNull();
    expect(
      missingNativeLine(['requireNativeComponent: "RNSVGPath" was not found in the UIManager.']),
    ).not.toBeNull();
  });

  it('says nothing for an app Expo Go runs, nor for a library or an ordinary error', () => {
    const signs = readBuildSigns({
      manifest: manifest({}, { start: 'expo start' }),
      appJson: { expo: { name: 'Min', slug: 'min' } },
      configText: null,
      serverLines: [
        'Android Bundled 29679ms index.js (697 modules)',
        ' ERROR  TypeError: Cannot read property "map" of undefined',
        'Unable to resolve module ./missing from App.js',
        'The development build is not installed',
      ],
    });
    expect(signs.reason).toBeNull();
    expect(signs.line).toBeNull();
    expect(signs.package).toBeNull();
  });

  it('reads the package a script config names plainly, and only when it names one', () => {
    const config = `export default ({ config }) => ({
  ...config,
  name: 'Shop',
  slug: 'shop',
  android: {
    package: 'com.example.shop',
    adaptiveIcon: { foregroundImage: './icon.png' },
  },
  ios: { bundleIdentifier: 'com.example.shop' },
});`;
    expect(packageOf(null, config)).toBe('com.example.shop');
    // Two different packages, or one computed: the config does not say plainly.
    expect(packageOf(null, `android: { package: IS_DEV ? 'com.a.dev' : 'com.a' }`)).toBeNull();
    expect(packageOf(null, 'android: { package: process.env.PACKAGE }')).toBeNull();
    expect(packageOf(null, `android: { package: 'not a package' }`)).toBeNull();
    // app.json first.
    expect(packageOf({ expo: { android: { package: 'com.example.json' } } }, config)).toBe(
      'com.example.json',
    );
  });

  it('builds with the project’s own script when it only builds, else the tool’s command', () => {
    expect(buildPlan([['android', 'expo run:android']])).toEqual({
      kind: 'script',
      name: 'android',
      command: 'expo run:android',
    });
    expect(buildPlan([['android:dev', 'expo run:android --variant debug']])).toEqual({
      kind: 'script',
      name: 'android:dev',
      command: 'expo run:android --variant debug',
    });
    // A script that does more than build is not run on the person's behalf.
    expect(buildPlan([['android', 'node seed.js && expo run:android']])).toEqual({
      kind: 'command',
      command: BUILD_COMMAND,
    });
    expect(buildPlan([['android', 'expo start --android']])).toEqual({
      kind: 'command',
      command: 'npx expo run:android',
    });
    expect(buildPlan([])).toEqual({ kind: 'command', command: 'npx expo run:android' });
  });

  it('opens a development build with the link the tool makes, through the device’s loopback', () => {
    expect(devClientLink('exp+shop', 8081)).toBe(
      'exp+shop://expo-development-client/?url=http%3A%2F%2F127.0.0.1%3A8081',
    );
  });

  it('keeps the build tool’s failure and its reasons, not its progress', () => {
    const lines = [
      '> Task :app:preBuild UP-TO-DATE',
      '> Task :app:compileDebugKotlin',
      'FAILURE: Build failed with an exception.',
      '* What went wrong:',
      "Execution failed for task ':app:compileDebugKotlin'.",
      '> Could not resolve all files for configuration.',
      'BUILD FAILED in 41s',
      'Error: C:\\project\\android\\gradlew.bat app:assembleDebug exited with non-zero code: 1',
    ];
    expect(buildWords(lines)).toEqual([
      'FAILURE: Build failed with an exception.',
      '* What went wrong:',
      "Execution failed for task ':app:compileDebugKotlin'.",
      '> Could not resolve all files for configuration.',
      'BUILD FAILED in 41s',
      'Error: C:\\project\\android\\gradlew.bat app:assembleDebug exited with non-zero code: 1',
    ]);
    expect(buildWords(['ERROR: JAVA_HOME is set to an invalid directory: C:\\nope'])).toHaveLength(
      1,
    );
  });
});
