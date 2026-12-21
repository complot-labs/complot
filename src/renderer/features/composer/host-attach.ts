import { bridge } from '../../lib/bridge';
import { host } from '../../lib/host';
import type { AttachSource } from './types';

/**
 * Where a screen's composer takes its attachments from, the same in Code and in Agents: a
 * dropped or picked file by its place on disk; a pasted picture, which is on no disk, kept by
 * the host first. The composer itself never talks to the host: a screen hands it this, imported
 * from this file (not the feature's index, which stays free of the host for its tests).
 */

async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const step = 0x8000;
  for (let at = 0; at < bytes.length; at += step) {
    binary += String.fromCharCode(...bytes.subarray(at, at + step));
  }
  return btoa(binary);
}

export const hostAttachSource: AttachSource = {
  pathOf: (file) => bridge.files.pathOf(file),
  storeImage: async (image, name) =>
    host.call('code.storeImage', { name, data: await toBase64(image) }),
};
