import { getPlatformService } from "@readany/core/services";
import type { WordWiseDictionary } from "@readany/core/wordwise/dictionary";
import { Asset } from "expo-asset";
import { Directory, File } from "expo-file-system";
import pako from "pako";

const name = "wordwise-en-zh.bin";
let copy: Promise<File> | undefined;
let loadedDict: Promise<WordWiseDictionary> | undefined;

export function ensureWordWiseDictionaryFile(): Promise<File> {
  copy ??= (async () => {
    const platform = getPlatformService();
    const folder = new Directory(await platform.getAppDataDir(), "dicts");
    const target = new File(folder, name);
    const versionFile = new File(folder, `${name}.version`);
    const asset = Asset.fromModule(require("../../../assets/dicts/wordwise-en-zh.bin"));
    const hash = asset.hash ?? "";
    if (
      hash &&
      target.exists &&
      target.size > 0 &&
      versionFile.exists &&
      (await versionFile.text()).trim() === hash
    )
      return target;

    await asset.downloadAsync();
    if (!asset.localUri) throw new Error("Missing bundled Word Wise asset");
    const source = new File(asset.localUri);
    if (!hash && target.exists && target.size > 0 && target.size === source.size) return target;

    folder.create({ intermediates: true, idempotent: true });
    const pending = new File(folder, `${name}.tmp`);
    if (pending.exists) pending.delete();
    source.copy(pending);
    if (versionFile.exists) versionFile.delete();
    if (target.exists) target.delete();
    pending.move(target);
    if (hash) versionFile.write(hash);
    return target;
  })().catch((error) => {
    copy = undefined;
    throw error;
  });
  return copy;
}

export async function getWordWiseDictionaryUrl(serverUrl: string): Promise<string> {
  await ensureWordWiseDictionaryFile();
  return `${serverUrl.replace(/\/$/, "")}/dicts/${name}`;
}

export function loadWordWiseDictionaryMobile(): Promise<WordWiseDictionary> {
  loadedDict ??= (async () => {
    const file = await ensureWordWiseDictionaryFile();
    const bytes = await file.bytes();
    const dictionary = JSON.parse(pako.ungzip(bytes, { to: "string" })) as WordWiseDictionary;
    if (dictionary.v !== 1 || !dictionary.w || !dictionary.i) {
      throw new Error("Invalid Word Wise dictionary");
    }
    return dictionary;
  })().catch((error) => {
    loadedDict = undefined;
    throw error;
  });
  return loadedDict;
}
