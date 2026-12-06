/**
 * Reads an app archive (`app.asar`) and an Electron executable without any
 * dependency: the archive's header (its file list), the header's SHA-256 (what
 * the archive integrity check compares), and the executable's fuse wire.
 */
import { createHash } from 'node:crypto';
import { closeSync, openSync, readFileSync, readSync } from 'node:fs';

export interface ArchiveEntry {
  /** Path inside the archive, with forward slashes. */
  readonly path: string;
  readonly size: number;
  /** Kept outside the archive, in `app.asar.unpacked`. */
  readonly unpacked: boolean;
}

interface HeaderNode {
  readonly files?: Readonly<Record<string, HeaderNode>>;
  readonly size?: number;
  readonly unpacked?: boolean;
  readonly link?: string;
}

/** The header string exactly as stored: what Electron hashes for its integrity check. */
export function readHeader(archive: string): string {
  const fd = openSync(archive, 'r');
  try {
    const sizes = Buffer.alloc(16);
    readSync(fd, sizes, 0, 16, 0);
    // A pickle holding the header pickle's size, then the header pickle: payload size, string length, string.
    const length = sizes.readUInt32LE(12);
    const header = Buffer.alloc(length);
    readSync(fd, header, 0, length, 16);
    return header.toString('utf8');
  } finally {
    closeSync(fd);
  }
}

export function headerHash(archive: string): string {
  return createHash('sha256').update(readHeader(archive)).digest('hex');
}

export function listArchive(archive: string): ArchiveEntry[] {
  const root = JSON.parse(readHeader(archive)) as HeaderNode;
  const entries: ArchiveEntry[] = [];
  const walk = (node: HeaderNode, prefix: string): void => {
    for (const [name, child] of Object.entries(node.files ?? {})) {
      const path = prefix === '' ? name : `${prefix}/${name}`;
      if (child.files !== undefined) walk(child, path);
      else if (child.link === undefined) {
        entries.push({ path, size: child.size ?? 0, unpacked: child.unpacked === true });
      }
    }
  };
  walk(root, '');
  return entries;
}

/** Reads one file stored inside the archive (not an unpacked one). */
export function readFromArchive(archive: string, path: string): Buffer {
  const header = readHeader(archive);
  const root = JSON.parse(header) as HeaderNode & { files: Record<string, HeaderNode> };
  let node: (HeaderNode & { offset?: string }) | undefined = root;
  for (const part of path.split('/')) node = node?.files?.[part] as typeof node;
  if (node === undefined || node.size === undefined || node.offset === undefined) {
    throw new Error(`${path} is not a file inside the archive`);
  }
  const fd = openSync(archive, 'r');
  try {
    const sizes = Buffer.alloc(8);
    readSync(fd, sizes, 0, 8, 0);
    const base = 8 + sizes.readUInt32LE(4);
    const body = Buffer.alloc(node.size);
    readSync(fd, body, 0, node.size, base + Number(node.offset));
    return body;
  } finally {
    closeSync(fd);
  }
}

/** The fuses Electron 45 knows, in the order of the wire. */
export const FUSE_NAMES = [
  'runAsNode',
  'enableCookieEncryption',
  'enableNodeOptionsEnvironmentVariable',
  'enableNodeCliInspectArguments',
  'enableEmbeddedAsarIntegrityValidation',
  'onlyLoadAppFromAsar',
  'loadBrowserProcessSpecificV8Snapshot',
  'grantFileProtocolExtraPrivileges',
  'wasmTrapHandlers',
] as const;

const SENTINEL = 'dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX';

/** The fuse wire of an executable: name → on, off, or `removed`. */
export function readFuses(
  executable: string,
): Record<string, 'on' | 'off' | 'removed' | 'unknown'> {
  const binary = readFileSync(executable);
  const at = binary.indexOf(SENTINEL, 0, 'latin1');
  if (at === -1) throw new Error(`no fuse wire in ${executable}`);
  const start = at + SENTINEL.length;
  const version = binary[start] ?? 0;
  if (version !== 1) throw new Error(`unknown fuse wire version ${version}`);
  const count = binary[start + 1] ?? 0;
  const fuses: Record<string, 'on' | 'off' | 'removed' | 'unknown'> = {};
  for (let index = 0; index < count; index++) {
    const value = binary[start + 2 + index];
    const name = FUSE_NAMES[index] ?? `fuse${index}`;
    fuses[name] =
      value === 0x31 ? 'on' : value === 0x30 ? 'off' : value === 0x72 ? 'removed' : 'unknown';
  }
  return fuses;
}

/** Whether the executable carries this archive's header hash (the embedded integrity record). */
export function executableHoldsHash(executable: string, hash: string): boolean {
  const binary = readFileSync(executable);
  return (
    binary.indexOf(hash, 0, 'latin1') !== -1 || binary.indexOf(Buffer.from(hash, 'utf16le')) !== -1
  );
}
