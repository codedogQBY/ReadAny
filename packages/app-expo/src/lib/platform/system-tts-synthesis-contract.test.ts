import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const moduleRoot = "packages/app-expo/modules/system-tts-synthesis";

function readSource(relativePath: string): string {
  return readFileSync(resolve(repositoryRoot, relativePath), "utf8");
}

const KEEP_RULE = "-keep class expo.modules.systemttssynthesis.** { *; }";

// Android release builds run R8 with minification enabled. Two things must
// hold for the Expo JNI bridge to marshal `synthesizeToFile(text, options)`:
// 1. `SynthesisOptions` must be an Expo `Record` with `@Field` annotations so
//    expo-modules-core has a TypeConverter for it (a plain data class throws
//    `MissingTypeConverter`, and under R8 the error path crashes with
//    `Unresolved class`).
// 2. The module must ship consumer ProGuard rules keeping its classes from
//    being renamed or stripped in the host app's minified build.
describe("System TTS synthesis Android module contract", () => {
  it("maps SynthesisOptions as an Expo Record with annotated fields", () => {
    const kotlin = readSource(
      `${moduleRoot}/android/src/main/java/expo/modules/systemttssynthesis/SystemTtsSynthesisModule.kt`,
    );

    expect(kotlin).toMatch(/import expo\.modules\.kotlin\.records\.Record\b/);
    expect(kotlin).toMatch(/import expo\.modules\.kotlin\.records\.Field\b/);

    const optionsMatch = kotlin.match(
      /private data class SynthesisOptions\(([\s\S]*?)\)\s*(?::\s*([\w.]+))?/,
    );
    expect(optionsMatch, "SynthesisOptions declaration not found").not.toBeNull();
    const [, body, supertype] = optionsMatch ?? [];
    expect(supertype).toBe("Record");

    for (const field of ["rate", "pitch", "language", "voice"]) {
      expect(body, `${field} must be annotated with @Field`).toMatch(
        new RegExp(`@Field\\s+(?:val|var)\\s+${field}\\b`),
      );
    }

    // The exported AsyncFunction still takes SynthesisOptions as a parameter,
    // which is the call path that needs the Record mapping.
    expect(kotlin).toMatch(
      /AsyncFunction\("synthesizeToFile"\)\s*\{[^}]*options:\s*SynthesisOptions/,
    );
  });

  it("publishes consumer ProGuard rules from the Android module", () => {
    const buildGradle = readSource(`${moduleRoot}/android/build.gradle`);

    expect(buildGradle).toMatch(
      /defaultConfig\s*\{[\s\S]*?consumerProguardFiles\s*\(?\s*["']consumer-rules\.pro["']\s*\)?[\s\S]*?\}/,
    );

    const consumerRulesPath = resolve(repositoryRoot, `${moduleRoot}/android/consumer-rules.pro`);
    expect(
      existsSync(consumerRulesPath),
      "modules/system-tts-synthesis/android/consumer-rules.pro must exist",
    ).toBe(true);
    expect(readFileSync(consumerRulesPath, "utf8")).toContain(KEEP_RULE);
  });

  it("keeps the module classes in the host app's minified release build", () => {
    const appConfig = readSource("packages/app-expo/app.config.js");

    expect(appConfig).toMatch(/enableMinifyInReleaseBuilds:\s*true/);
    expect(appConfig).toMatch(/enableProguardInReleaseBuilds:\s*true/);

    const extraRulesMatch = appConfig.match(
      /extraProguardRules:\s*(?:"([^"]*)"|'([^']*)'|`([^`]*)`)/,
    );
    expect(
      extraRulesMatch,
      "expo-build-properties android.extraProguardRules must be configured as host fallback",
    ).not.toBeNull();
    const extraRules = extraRulesMatch?.[1] ?? extraRulesMatch?.[2] ?? extraRulesMatch?.[3] ?? "";
    expect(extraRules).toContain(KEEP_RULE);
  });
});
