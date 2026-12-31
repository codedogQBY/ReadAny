import { describe, expect, it } from "vitest";
import en from "./locales/en/chat.json";
import es from "./locales/es/chat.json";
import fr from "./locales/fr/chat.json";
import ja from "./locales/ja/chat.json";
import ko from "./locales/ko/chat.json";
import zhTW from "./locales/zh-TW/chat.json";
import zh from "./locales/zh/chat.json";

describe("chat citation locale keys", () => {
  it.each([
    ["en", en],
    ["zh", zh],
    ["zh-TW", zhTW],
    ["ja", ja],
    ["ko", ko],
    ["es", es],
    ["fr", fr],
  ])("%s includes both citation error messages", (_localeName, locale) => {
    expect(locale.chat.citationBookNotFound).toBeTruthy();
    expect(locale.chat.citationOpenFailed).toBeTruthy();
  });
});
