import {
  CLOUD_MODEL_IDS,
  type CloudModelId,
  type CloudProvider,
  isCloudModel,
  isLocalModel,
  LOCAL_MODEL_IDS,
  type LocalModelId,
} from '../shared/voice';
import raw from './catalog.json';

/**
 * The speech model catalog: data in `catalog.json`, checked here once.
 *
 * Every local file is pinned to a revision with its byte size and SHA-256;
 * a download is used only when both match. Accuracy figures are the share of
 * words wrong per language on a named public test set, and speed figures are
 * seconds to transcribe 30 s of speech on a named reference processor. Both
 * were published with the same quantized files this catalog downloads.
 */

export interface PinnedFile {
  /** The file name on disk. */
  readonly file: string;
  readonly url: string;
  readonly bytes: number;
  /** Lowercase hex. */
  readonly sha256: string;
  readonly license: string;
}

export interface LocalModel extends PinnedFile {
  readonly id: LocalModelId;
  readonly name: string;
  /** Finds the spoken language itself; otherwise it must be told. */
  readonly detectsLanguage: boolean;
  /** Words appear while the person speaks. */
  readonly streams: boolean;
  readonly languages: readonly string[];
  readonly wordErrorRate: Readonly<Record<string, number>>;
  /** Seconds to transcribe 30 s of speech on the reference laptop. */
  readonly secondsPer30s: { readonly cpu: number; readonly gpu: number };
}

export interface CloudModel {
  readonly id: CloudModelId;
  readonly provider: CloudProvider;
  readonly name: string;
  /** The provider's own model id, sent with each request. */
  readonly model: string;
  readonly endpoint: string;
  readonly languages: readonly string[] | null;
  readonly wordErrorRate: Readonly<Record<string, number>>;
  /** The local run of the same model the figures come from, if any. */
  readonly figuresFrom: string | null;
}

export interface Catalog {
  readonly version: number;
  readonly benchmark: {
    readonly testSet: string;
    readonly split: string;
    readonly quantization: string;
    readonly referenceCpu: string;
  };
  /** The voice-activity detector every local model uses. */
  readonly vad: PinnedFile & { readonly id: string };
  readonly local: readonly LocalModel[];
  readonly cloud: readonly CloudModel[];
}

const SHA256 = /^[0-9a-f]{64}$/;
const LANGUAGE = /^[a-z]{2,3}$/;
const PINNED_URL =
  /^https:\/\/huggingface\.co\/[\w.-]+\/[\w.-]+\/resolve\/[0-9a-f]{40}\/[\w.-]+\?download=true$/;

function fail(what: string): never {
  throw new Error(`Speech model catalog: ${what}`);
}

function checkFile(entry: PinnedFile, name: string): void {
  if (!PINNED_URL.test(entry.url)) fail(`${name} has a URL that is not pinned to a revision`);
  if (!entry.url.includes(`/${entry.file}?`)) fail(`${name} downloads a file of another name`);
  if (!SHA256.test(entry.sha256)) fail(`${name} has no valid SHA-256`);
  if (!Number.isSafeInteger(entry.bytes) || entry.bytes <= 0) fail(`${name} has no size`);
  if (entry.license.trim() === '') fail(`${name} has no license`);
}

function checkLanguages(
  languages: readonly string[],
  rates: Readonly<Record<string, number>>,
  name: string,
): void {
  if (new Set(languages).size !== languages.length) fail(`${name} lists a language twice`);
  for (const code of languages) if (!LANGUAGE.test(code)) fail(`${name} has language "${code}"`);
  for (const [code, rate] of Object.entries(rates)) {
    if (!languages.includes(code)) fail(`${name} rates "${code}", which it does not hear`);
    if (!Number.isFinite(rate) || rate < 0) fail(`${name} has a bad rate for "${code}"`);
  }
}

/** Checks the catalog's shape and pins; throws on the first problem. */
export function validateCatalog(value: unknown): Catalog {
  const catalog = value as Catalog;
  checkFile(catalog.vad, 'the voice detector');
  const localIds = catalog.local.map((model) => model.id);
  if (localIds.join() !== LOCAL_MODEL_IDS.join()) fail('local models differ from LOCAL_MODEL_IDS');
  for (const model of catalog.local) {
    if (!isLocalModel(model.id)) fail(`unknown local model ${model.id}`);
    checkFile(model, model.id);
    if (model.languages.length === 0) fail(`${model.id} hears no language`);
    checkLanguages(model.languages, model.wordErrorRate, model.id);
    const { cpu, gpu } = model.secondsPer30s;
    if (!(cpu > 0) || !(gpu > 0)) fail(`${model.id} has no speed figures`);
  }
  const cloudIds = catalog.cloud.map((model) => model.id);
  if (cloudIds.join() !== CLOUD_MODEL_IDS.join()) fail('cloud models differ from CLOUD_MODEL_IDS');
  for (const model of catalog.cloud) {
    if (!isCloudModel(model.id)) fail(`unknown cloud model ${model.id}`);
    if (!model.endpoint.startsWith('https://')) fail(`${model.id} has no https endpoint`);
    if (model.languages !== null) checkLanguages(model.languages, model.wordErrorRate, model.id);
  }
  return catalog;
}

export const catalog: Catalog = validateCatalog(raw);

export function localModel(id: LocalModelId): LocalModel {
  const model = catalog.local.find((entry) => entry.id === id);
  if (model === undefined) fail(`no local model ${id}`);
  return model;
}

export function cloudModel(id: CloudModelId): CloudModel {
  const model = catalog.cloud.find((entry) => entry.id === id);
  if (model === undefined) fail(`no cloud model ${id}`);
  return model;
}
