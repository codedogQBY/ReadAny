import { copyFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const dictionaryPath = fileURLToPath(
  new URL("../assets/dicts/wordwise-en-zh.bin", import.meta.url),
);
const destinations = {
  desktop: "../packages/app/public/dicts/wordwise-en-zh.bin",
  mobile: "../packages/app-expo/assets/dicts/wordwise-en-zh.bin",
};

export function syncWordWiseDictionary(targets = Object.keys(destinations)) {
  for (const target of targets) {
    const destination = fileURLToPath(new URL(destinations[target], import.meta.url));
    mkdirSync(dirname(destination), { recursive: true });
    copyFileSync(dictionaryPath, destination);
    console.log(`Synced ${destinations[target].slice(3)}`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  syncWordWiseDictionary(process.argv.length > 2 ? process.argv.slice(2) : undefined);
}
