import { type IPlatformService, getPlatformService } from "../services/platform";

type Glosses = Record<string, string>;
type Chapter = [book: string, section: number];
type Index = { v: 1; chapters: Chapter[] };
type LegacyIndex = Record<`book-${string}`, number[]>;
const MAX_CACHED_CHAPTERS = 200;
const safeId = (bookId: string) =>
  `book-${encodeURIComponent(bookId).replace(/\./g, "%2E").replace(/\*/g, "%2A")}`;

export class WordWiseCache {
  private queue = Promise.resolve();
  private globalGeneration = 0;
  private bookGenerations = new Map<string, number>();

  constructor(
    private platform: IPlatformService,
    private maxChapters = MAX_CACHED_CHAPTERS,
  ) {}

  generation(bookId: string) {
    return `${this.globalGeneration}:${this.bookGenerations.get(bookId) ?? 0}`;
  }

  read(bookId: string, sectionIndex: number): Promise<Glosses> {
    return this.run(async () => {
      const chapter: Chapter = [safeId(bookId), sectionIndex];
      const saved = await this.readJSON<Glosses>(await this.path(chapter[0], `${chapter[1]}.json`));
      if (!saved) return {};
      await this.touch(chapter);
      return saved;
    });
  }

  merge(
    bookId: string,
    sectionIndex: number,
    entries: Glosses,
    generation = this.generation(bookId),
  ) {
    if (this.maxChapters < 1 || !Object.keys(entries).length) return Promise.resolve();
    return this.run(async () => {
      if (generation !== this.generation(bookId)) return;
      const id = safeId(bookId);
      const path = await this.path(id, `${sectionIndex}.json`);
      const next = { ...(await this.readJSON<Glosses>(path)), ...entries };
      // Index first so the file is discoverable if the write only partially completes.
      await this.touch([id, sectionIndex]);
      await this.platform.mkdir(await this.path(id));
      await this.platform.writeTextFile(path, JSON.stringify(next));
    });
  }

  clear(bookId?: string) {
    if (bookId === undefined) {
      this.globalGeneration++;
      this.bookGenerations.clear();
    } else {
      this.bookGenerations.set(bookId, (this.bookGenerations.get(bookId) ?? 0) + 1);
    }
    return this.run(async () => {
      const indexPath = await this.path("index.json");
      const chapters = await this.readIndex(indexPath);
      const retained: Chapter[] = [];
      const id = bookId === undefined ? undefined : safeId(bookId);
      const legacyId = id?.replace(/%2A/g, "*");
      for (const chapter of chapters) {
        if (id === undefined || chapter[0] === id || chapter[0] === legacyId) {
          await this.deleteChapter(chapter);
        } else {
          retained.push(chapter);
        }
      }
      if (retained.length !== chapters.length) await this.writeIndex(indexPath, retained);
    });
  }

  // Eviction and clear can affect files in any chapter, so serialize them with reads and merges.
  private run<T>(operation: () => Promise<T>) {
    const pending = this.queue.then(operation);
    this.queue = pending.then(
      () => {},
      () => {},
    );
    return pending;
  }

  private async touch(chapter: Chapter) {
    const path = await this.path("index.json");
    const chapters = await this.readIndex(path);
    const position = chapters.findIndex(
      ([id, section]) => id === chapter[0] && section === chapter[1],
    );
    if (position >= 0 && position === chapters.length - 1 && chapters.length <= this.maxChapters)
      return;
    if (position >= 0) chapters.splice(position, 1);
    chapters.push(chapter);
    const evicted = chapters.splice(0, Math.max(0, chapters.length - this.maxChapters));
    for (const entry of evicted) await this.deleteChapter(entry);
    await this.writeIndex(path, chapters);
  }

  private async readIndex(path: string): Promise<Chapter[]> {
    const index = await this.readJSON<Index | LegacyIndex>(path);
    if (!index) return [];
    if ("v" in index) return index.chapters;
    return Object.entries(index).flatMap(([id, sections]) =>
      sections.map((section: number): Chapter => [id, section]),
    );
  }

  private async writeIndex(path: string, chapters: Chapter[]) {
    await this.platform.mkdir(await this.path());
    const index: Index = { v: 1, chapters };
    await this.platform.writeTextFile(path, JSON.stringify(index));
  }

  private async deleteChapter([id, section]: Chapter) {
    const path = await this.path(id, `${section}.json`);
    if (await this.platform.exists(path)) await this.platform.deleteFile(path);
  }

  private async path(...parts: string[]) {
    return this.platform.joinPath(await this.platform.getAppDataDir(), "wordwise-cache", ...parts);
  }

  private async readJSON<T>(path: string): Promise<T | undefined> {
    if (!(await this.platform.exists(path))) return;
    const content = await this.platform.readTextFile(path);
    try {
      return JSON.parse(content) as T;
    } catch {
      return undefined;
    }
  }
}

const caches = new WeakMap<IPlatformService, WordWiseCache>();

export function getWordWiseCache() {
  const platform = getPlatformService();
  let cache = caches.get(platform);
  if (!cache) {
    cache = new WordWiseCache(platform);
    caches.set(platform, cache);
  }
  return cache;
}

export async function clearWordWiseAICache(bookId?: string) {
  return getWordWiseCache().clear(bookId);
}
