import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { frameMessage, MessageReader } from './grpc';
import { bytesAt, numberAt, ProtoWriter, readProto } from './proto';
import {
  avdHome,
  findSdk,
  listEmulatorDevices,
  parseAdbDevices,
  parseIni,
  sdkCandidates,
} from './sdk';

const dirs: string[] = [];
const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'complot-android-'));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('the SDK, found where people keep it', () => {
  it('looks at the variables, the local app data, drive roots, then the picked folder', () => {
    expect(
      sdkCandidates({
        env: {
          ANDROID_HOME: 'E:\\sdk\\',
          ANDROID_SDK_ROOT: 'e:\\SDK',
          LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local',
        },
        drives: ['C', 'D'],
        picked: 'F:\\tools\\android',
      }),
    ).toEqual([
      'E:\\sdk',
      'C:\\Users\\a\\AppData\\Local\\Android\\Sdk',
      'C:\\Android\\Sdk',
      'D:\\Android\\Sdk',
      'F:\\tools\\android',
    ]);
    // A relative or empty value is no place.
    expect(
      sdkCandidates({ env: { ANDROID_HOME: 'sdk', ANDROID_SDK_ROOT: ' ' }, drives: [] }),
    ).toEqual([]);
  });

  it('takes the first folder with a debug bridge; the emulator is optional', async () => {
    const empty = tempDir();
    const bridgeOnly = tempDir();
    mkdirSync(join(bridgeOnly, 'platform-tools'));
    writeFileSync(join(bridgeOnly, 'platform-tools', 'adb.exe'), '');
    const sdk = await findSdk({
      env: { ANDROID_HOME: empty, ANDROID_SDK_ROOT: bridgeOnly },
      drives: [],
    });
    expect(sdk).toEqual({
      root: bridgeOnly,
      adb: join(bridgeOnly, 'platform-tools', 'adb.exe'),
      emulator: null,
    });
    expect(await findSdk({ env: { ANDROID_HOME: empty }, drives: [] })).toBeNull();
  });
});

describe('the emulator devices on this computer', () => {
  it('reads each device, its size and whether a snapshot is there to start from', async () => {
    const home = tempDir();
    const folder = join(home, 'Pixel_9_API_36.avd');
    mkdirSync(join(folder, 'snapshots', 'default_boot'), { recursive: true });
    writeFileSync(join(home, 'Pixel_9_API_36.ini'), `avd.ini.encoding=UTF-8\npath=${folder}\n`);
    writeFileSync(
      join(folder, 'config.ini'),
      'avd.ini.displayname=Pixel 9 API 36\nhw.lcd.width=1080\nhw.lcd.height=2424\n',
    );
    const bare = join(home, 'Small.avd');
    mkdirSync(bare);
    writeFileSync(join(home, 'Small.ini'), `path=${bare}\n`);
    writeFileSync(join(bare, 'config.ini'), 'hw.lcd.width=720\nhw.lcd.height=1280\n');
    // A pointer to nothing is no device.
    writeFileSync(join(home, 'Gone.ini'), `path=${join(home, 'Gone.avd')}\n`);

    expect(await listEmulatorDevices(home)).toEqual([
      {
        name: 'Pixel_9_API_36',
        label: 'Pixel 9 API 36',
        width: 1080,
        height: 2424,
        snapshot: false,
      },
      { name: 'Small', label: 'Small', width: 720, height: 1280, snapshot: false },
    ]);
    writeFileSync(join(folder, 'snapshots', 'default_boot', 'snapshot.pb'), '');
    expect((await listEmulatorDevices(home))[0]?.snapshot).toBe(true);
    expect(await listEmulatorDevices(join(home, 'missing'))).toEqual([]);
  });

  it("finds the emulator's own folder", () => {
    expect(avdHome({ ANDROID_AVD_HOME: 'X:\\avd', USERPROFILE: 'C:\\Users\\a' })).toBe('X:\\avd');
    expect(avdHome({ ANDROID_USER_HOME: 'Y:\\a' })).toBe(join('Y:\\a', 'avd'));
    expect(avdHome({ USERPROFILE: 'C:\\Users\\a' })).toBe(join('C:\\Users\\a', '.android', 'avd'));
    expect(parseIni('# note\na=1\n b = two words \nbad line\n')).toEqual(
      new Map([
        ['a', '1'],
        ['b', 'two words'],
      ]),
    );
  });
});

describe("the debug bridge's list", () => {
  it('reads running emulators and phones with their state', () => {
    const out = [
      'List of devices attached',
      'emulator-5560          device product:sdk_gphone64_x86_64 model:sdk_gphone64_x86_64 device:emu64xa transport_id:3',
      'R58M123ABC             unauthorized usb:1-1 transport_id:4',
      '0123456789ABCDEF       device usb:1-2 product:husky model:Pixel_8_Pro device:husky transport_id:5',
      'emulator-5562          offline transport_id:6',
      '',
    ].join('\r\n');
    expect(parseAdbDevices(out)).toEqual([
      { serial: 'emulator-5560', state: 'device', model: 'sdk gphone64 x86 64', emulator: true },
      { serial: 'R58M123ABC', state: 'unauthorized', model: null, emulator: false },
      { serial: '0123456789ABCDEF', state: 'device', model: 'Pixel 8 Pro', emulator: false },
      { serial: 'emulator-5562', state: 'offline', model: null, emulator: true },
    ]);
    expect(parseAdbDevices('List of devices attached\n\n')).toEqual([]);
  });
});

describe('the wire formats of the emulator’s control interface', () => {
  it('writes and reads protocol buffer fields, negative numbers and doubles included', () => {
    const inner = new ProtoWriter().int(1, 540).int(2, -3);
    const bytes = new ProtoWriter()
      .message(1, inner)
      .int(2, 0)
      .int(3, true)
      .string(4, 'Back')
      .double(5, 1.5)
      .finish();
    const fields = readProto(bytes);
    const nested = readProto(bytesAt(fields, 1) ?? new Uint8Array());
    expect(numberAt(nested, 1)).toBe(540);
    // int32 -3 travels as a 64-bit two's complement varint and comes back as -3.
    expect(numberAt(nested, 2)).toBe(-3);
    expect(fields.has(2)).toBe(false);
    expect(numberAt(fields, 3)).toBe(1);
    expect(new TextDecoder().decode(bytesAt(fields, 4) ?? new Uint8Array())).toBe('Back');
    expect(numberAt(fields, 5)).toBe(1.5);
    // Known bytes: field 1 = 150 is 08 96 01.
    expect([...new ProtoWriter().int(1, 150).finish()]).toEqual([0x08, 0x96, 0x01]);
    expect(() => readProto(Uint8Array.from([0x0b]))).toThrow(/wire type/);
  });

  it('frames gRPC messages and joins them back across chunks', () => {
    const one = Uint8Array.from([1, 2, 3]);
    const two = new Uint8Array(70_000).fill(7);
    const wire = new Uint8Array([...frameMessage(one), ...frameMessage(two)]);
    expect([...frameMessage(one).subarray(0, 5)]).toEqual([0, 0, 0, 0, 3]);
    const reader = new MessageReader();
    const got = [
      ...reader.push(wire.subarray(0, 4)),
      ...reader.push(wire.subarray(4, 9000)),
      ...reader.push(wire.subarray(9000)),
    ];
    expect(got.map((message) => message.length)).toEqual([3, 70_000]);
    expect([...(got[0] ?? [])]).toEqual([1, 2, 3]);
  });
});
