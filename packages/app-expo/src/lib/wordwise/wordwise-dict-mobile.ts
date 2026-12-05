import { getPlatformService } from "@readany/core/services";
import { Asset } from "expo-asset";
import { Directory, File } from "expo-file-system";

const name = "wordwise-en-zh.bin";
let copy: Promise<void> | undefined;

export async function getWordWiseDictionaryUrl(serverUrl: string): Promise<string> {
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
      return;

    await asset.downloadAsync();
    if (!asset.localUri) throw new Error("Missing bundled Word Wise asset");
    const source = new File(asset.localUri);
    if (!hash && target.exists && target.size > 0 && target.size === source.size) return;

    folder.create({ intermediates: true, idempotent: true });
    const pending = new File(folder, `${name}.tmp`);
    if (pending.exists) pending.delete();
    source.copy(pending);
    if (versionFile.exists) versionFile.delete();
    if (target.exists) target.delete();
    pending.move(target);
    if (hash) versionFile.write(hash);
  })().catch((error) => {
    copy = undefined;
    throw error;
  });
  await copy;
  return `${serverUrl.replace(/\/$/, "")}/dicts/${name}`;
}
