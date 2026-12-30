import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Book } from "../../types";
import type { ISyncBackend } from "../sync-backend";
import { Remote, activate, replica } from "./replica-lab";
import { runReadingJournalSync } from "../reading-journal-sync";
import { syncReadingJournal } from "../reading-journal";
import { syncFiles } from "../sync-files";
import {
  deleteBook,
  deleteHighlight,
  deleteNote,
  getBookmarks,
  getBooks,
  getGroups,
  getHighlights,
  getNotes,
  insertBook,
  insertBookmark,
  insertGroup,
  insertHighlight,
  insertNote,
  updateBook,
  updateHighlight,
  updateNote,
} from "../../db/database";

vi.mock("../sync-files", () => ({
  syncFiles: vi.fn(async () => ({
    filesUploaded: 0,
    filesDownloaded: 0,
    filesUploadFailed: 0,
    filesDownloadFailed: 0,
  })),
}));

const SCOPE = "qa-abc12345";
const ROOT = "readany/qa-abc12345";

function makeBook(id: string, title: string, groupId?: string): Book {
  return {
    id,
    filePath: `books/${id}.epub`,
    format: "epub",
    meta: { title, author: "Lab", publisher: "QA Press" },
    groupId,
    addedAt: 1,
    updatedAt: 1,
    progress: 0.28,
    currentCfi: "cfi-0.28",
    isVectorized: false,
    vectorizeProgress: 0,
    tags: ["demo"],
    syncStatus: "local",
  };
}

async function run(r: Remote, db: Parameters<typeof activate>[0], deviceId: string, extra = {}) {
  await activate(db);
  return runReadingJournalSync(r.backend(), SCOPE, undefined, {
    remoteRoot: ROOT,
    syncBookFiles: false,
    deviceId,
    ...extra,
  });
}

describe("reading-journal real database and sync-store integration", () => {
  beforeEach(() => {
    vi.mocked(syncFiles).mockClear();
    vi.mocked(syncFiles).mockResolvedValue({
      filesUploaded: 0,
      filesDownloaded: 0,
      filesUploadFailed: 0,
      filesDownloadFailed: 0,
    });
  });

  it("round-trips books, progress, groups, tags, highlights, notes and bookmarks through real db helpers", async () => {
    const a = await replica("A");
    const b = await replica("B");
    const r = new Remote();
    await activate(a);
    await insertGroup({ id: "g1", name: "Fiction" });
    await insertBook(makeBook("book", "Original", "g1"));
    await insertHighlight({
      id: "h1",
      bookId: "book",
      cfi: "cfi-h1",
      text: "Underlined words",
      color: "yellow",
      note: "h-note",
      chapterTitle: "Chapter 1",
      createdAt: 10,
      updatedAt: 10,
    });
    await insertNote({
      id: "n1",
      bookId: "book",
      highlightId: "h1",
      cfi: "cfi-n1",
      title: "Note 1",
      content: "hello",
      chapterTitle: "Chapter 1",
      tags: ["tag-a"],
      createdAt: 10,
      updatedAt: 10,
    });
    await insertBookmark({
      id: "bm1",
      bookId: "book",
      cfi: "cfi-bm1",
      label: "mark",
      chapterTitle: "Chapter 1",
      createdAt: 10,
    });

    const pushA = await run(r, a, "device-A");
    expect(pushA).toMatchObject({ success: true, filesUploaded: 0 });
    expect(pushA.changes).toBeGreaterThan(0);

    const pullB = await run(r, b, "device-B", { receiveOnly: true });
    expect(pullB.success).toBe(true);
    expect([...r.files.keys()].some((path) => path === "/readany/sync/index.json")).toBe(false);
    expect([...r.files.keys()].every((path) => path.startsWith("/readany/sync/reading-journal-v1/"))).toBe(
      true,
    );

    await activate(b);
    const [bookB] = await getBooks();
    expect(bookB).toMatchObject({
      id: "book",
      progress: 0.28,
      currentCfi: "cfi-0.28",
      groupId: "g1",
      tags: ["demo"],
      meta: expect.objectContaining({ title: "Original", author: "Lab" }),
      syncStatus: "remote",
    });
    expect(await getGroups()).toMatchObject([{ id: "g1", name: "Fiction" }]);
    expect(await getHighlights("book")).toMatchObject([
      { id: "h1", text: "Underlined words", color: "yellow", note: "h-note", chapterTitle: "Chapter 1" },
    ]);
    expect(await getNotes("book")).toMatchObject([
      {
        id: "n1",
        highlightId: "h1",
        cfi: "cfi-n1",
        title: "Note 1",
        content: "hello",
        chapterTitle: "Chapter 1",
        tags: ["tag-a"],
      },
    ]);
    expect(await getBookmarks("book")).toMatchObject([
      { id: "bm1", cfi: "cfi-bm1", label: "mark", chapterTitle: "Chapter 1" },
    ]);

    await updateBook("book", {
      progress: 0.64,
      currentCfi: "cfi-0.64",
      tags: ["demo", "sci"],
      meta: { title: "Renamed", author: "Lab" },
    });
    await updateNote("n1", { content: "updated note", tags: ["tag-a", "tag-b"] });
    await updateHighlight("h1", { color: "blue", note: "updated h-note" });
    await insertBookmark({
      id: "bm2",
      bookId: "book",
      cfi: "cfi-bm2",
      label: "second",
      chapterTitle: "Chapter 2",
      createdAt: 20,
    });
    const pushB = await run(r, b, "device-B");
    expect(pushB.success).toBe(true);
    const pullA = await run(r, a, "device-A");
    expect(pullA.success).toBe(true);

    await activate(a);
    const [bookA] = await getBooks();
    expect(bookA).toMatchObject({
      progress: 0.64,
      currentCfi: "cfi-0.64",
      groupId: "g1",
      tags: ["demo", "sci"],
      meta: expect.objectContaining({ title: "Renamed" }),
    });
    expect(await getNotes("book")).toMatchObject([
      { id: "n1", content: "updated note", tags: ["tag-a", "tag-b"], highlightId: "h1" },
    ]);
    expect(await getHighlights("book")).toMatchObject([
      { id: "h1", color: "blue", note: "updated h-note", text: "Underlined words" },
    ]);
    expect(await getBookmarks("book")).toMatchObject([
      { id: "bm1", label: "mark" },
      { id: "bm2", label: "second", chapterTitle: "Chapter 2" },
    ]);
  });

  it("preserves concurrent note, highlight and bookmark edits as deterministic conflict copies", async () => {
    const a = await replica("A");
    const b = await replica("B");
    const r = new Remote();
    await activate(a);
    await insertBook(makeBook("book", "Base"));
    await insertNote({
      id: "n1",
      bookId: "book",
      title: "N",
      content: "base",
      tags: [],
      createdAt: 1,
      updatedAt: 1,
    });
    await insertHighlight({
      id: "h1",
      bookId: "book",
      cfi: "cfi-h",
      text: "text",
      color: "yellow",
      createdAt: 1,
      updatedAt: 1,
    });
    await insertBookmark({ id: "bm1", bookId: "book", cfi: "cfi-bm", label: "base", createdAt: 1 });
    await run(r, a, "A");
    await run(r, b, "B");

    await activate(a);
    await updateNote("n1", { content: "from-A" });
    await updateHighlight("h1", { color: "green" });
    await activate(b);
    await updateNote("n1", { content: "from-B" });
    await updateHighlight("h1", { color: "red" });
    await run(r, a, "A");
    await run(r, b, "B");
    await run(r, a, "A");
    await run(r, b, "B");

    await activate(a);
    const notesA = await getNotes("book");
    const highlightsA = await getHighlights("book");
    const bookmarksA = await getBookmarks("book");
    expect(notesA.map((n) => n.content).sort()).toEqual(["from-A", "from-B"]);
    expect(notesA.some((n) => n.id !== "n1" && n.title.startsWith("[Conflict]"))).toBe(true);
    expect(highlightsA.map((h) => h.color).sort()).toEqual(["green", "red"]);
    expect(highlightsA.some((h) => h.id !== "h1" && h.text === "text" && (h.note ?? "").includes("[Conflict]"))).toBe(true);
    expect(bookmarksA.map((b) => b.id)).toEqual(["bm1"]);
    await activate(b);
    expect(await getNotes("book")).toEqual(notesA);
    expect(await getHighlights("book")).toEqual(highlightsA);
    expect(await getBookmarks("book")).toEqual(bookmarksA);

    // deletions propagate and do not resurrect
    await deleteNote("n1");
    await deleteHighlight("h1");
    await run(r, b, "B");
    await run(r, a, "A");
    await activate(a);
    expect((await getNotes("book")).map((n) => n.id)).not.toContain("n1");
    expect((await getHighlights("book")).map((h) => h.id)).not.toContain("h1");
    expect((await getNotes("book")).length).toBe(1);
    expect((await getHighlights("book")).length).toBe(1);
    const notesAfter = await getNotes("book");
    const highlightsAfter = await getHighlights("book");
    const bookmarksAfter = await getBookmarks("book");
    await activate(b);
    expect(await getNotes("book")).toEqual(notesAfter);
    expect(await getHighlights("book")).toEqual(highlightsAfter);
    expect((await getBookmarks("book")).map((x) => x.id)).toEqual(["bm1"]);
    expect(bookmarksAfter.map((x) => x.id)).toEqual(["bm1"]);
  });

  it("propagates hard book deletion and removes dependent annotations", async () => {
    const a = await replica("A");
    const b = await replica("B");
    const r = new Remote();
    await activate(a);
    await insertBook(makeBook("book", "Doomed"));
    await insertNote({
      id: "n1",
      bookId: "book",
      title: "N",
      content: "body",
      tags: [],
      createdAt: 1,
      updatedAt: 1,
    });
    await insertHighlight({
      id: "h1",
      bookId: "book",
      cfi: "cfi",
      text: "t",
      color: "yellow",
      createdAt: 1,
      updatedAt: 1,
    });
    await insertBookmark({ id: "bm1", bookId: "book", cfi: "cfi", label: "b", createdAt: 1 });
    await run(r, a, "A");
    await run(r, b, "B");
    await activate(b);
    expect(await getBooks()).toHaveLength(1);

    await deleteBook("book");
    const res = await run(r, b, "B");
    expect(res.success).toBe(true);
    const pull = await run(r, a, "A");
    expect(pull.success).toBe(true);
    await activate(a);
    expect(await getBooks({ includeDeleted: true })).toEqual([]);
    expect(await getNotes("book")).toEqual([]);
    expect(await getHighlights("book")).toEqual([]);
    expect(await getBookmarks("book")).toEqual([]);
    const tombs = a.rows("SELECT table_name FROM sync_tombstones WHERE id='book'");
    expect(tombs).toEqual([{ table_name: "books" }]);
    expect(a.rows("SELECT id FROM sync_tombstones WHERE table_name='notes' AND id='n1'")).toHaveLength(1);
  });

  it("runs syncFiles in journal mode and reports file failures as sync failure", async () => {
    const a = await replica("A");
    const r = new Remote();
    await activate(a);
    await insertBook(makeBook("book", "Files"));
    vi.mocked(syncFiles).mockResolvedValueOnce({
      filesUploaded: 2,
      filesDownloaded: 1,
      filesUploadFailed: 0,
      filesDownloadFailed: 0,
    });
    const ok = await runReadingJournalSync(r.backend(), SCOPE, undefined, {
      remoteRoot: ROOT,
      deviceId: "A",
    });
    expect(ok).toMatchObject({ success: true, filesUploaded: 2, filesDownloaded: 1 });
    expect(syncFiles).toHaveBeenCalledWith(
      expect.objectContaining({ type: "webdav" }),
      undefined,
      expect.objectContaining({}),
    );

    vi.mocked(syncFiles).mockResolvedValueOnce({
      filesUploaded: 0,
      filesDownloaded: 0,
      filesUploadFailed: 1,
      filesDownloadFailed: 0,
    });
    const failed = await runReadingJournalSync(r.backend(), SCOPE, undefined, {
      remoteRoot: ROOT,
      deviceId: "A",
    });
    expect(failed).toMatchObject({
      success: false,
      filesUploadFailed: 1,
    });
    expect(failed.error).toContain("文件同步失败");
  });

  it("rejects unsafe runner configuration before touching the remote", async () => {
    const r = new Remote();
    const lan = { type: "lan" } as ISyncBackend;
    expect(await runReadingJournalSync(lan, SCOPE, undefined, { remoteRoot: ROOT })).toMatchObject({
      success: false,
      error: expect.stringContaining("WebDAV"),
    });
    expect(await runReadingJournalSync(r.backend(), "prod", undefined, { remoteRoot: ROOT })).toMatchObject({
      success: false,
      error: expect.stringContaining("QA WebDAV scope"),
    });
    expect(
      await runReadingJournalSync(r.backend(), SCOPE, undefined, { remoteRoot: "readany" }),
    ).toMatchObject({
      success: false,
      error: expect.stringContaining("QA remote root"),
    });
    expect(r.files.size).toBe(0);
  });

  it("round-trips tags and book_tags relations and their tombstones", async () => {
    const a = await replica("A");
    const b = await replica("B");
    const r = new Remote();
    await activate(a);
    await insertBook(makeBook("book", "Tagged"));
    a.raw.prepare("INSERT INTO tags(id,name,updated_at) VALUES('t1','sci',1)").run();
    a.raw
      .prepare("INSERT INTO book_tags(id,book_id,tag_id,updated_at) VALUES('bt1','book','t1',1)")
      .run();
    expect((await run(r, a, "A")).success).toBe(true);
    expect((await run(r, b, "B")).success).toBe(true);
    await activate(b);
    expect(b.rows("SELECT id,name FROM tags")).toEqual([{ id: "t1", name: "sci" }]);
    expect(b.rows("SELECT id,book_id,tag_id FROM book_tags")).toEqual([
      { id: "bt1", book_id: "book", tag_id: "t1" },
    ]);

    await activate(a);
    a.raw.prepare("INSERT INTO sync_tombstones(id,table_name,deleted_at,device_id,book_id) VALUES('bt1','book_tags',2,'A','book')").run();
    a.raw.prepare("DELETE FROM book_tags WHERE id='bt1'").run();
    a.raw.prepare("INSERT INTO sync_tombstones(id,table_name,deleted_at,device_id,book_id) VALUES('t1','tags',2,'A',NULL)").run();
    a.raw.prepare("DELETE FROM tags WHERE id='t1'").run();
    expect((await run(r, a, "A")).success).toBe(true);
    expect((await run(r, b, "B")).success).toBe(true);
    await activate(b);
    expect(b.rows("SELECT id FROM book_tags")).toEqual([]);
    expect(b.rows("SELECT id FROM tags")).toEqual([]);
    expect(
      b.rows("SELECT id,table_name FROM sync_tombstones WHERE id IN ('bt1','t1') ORDER BY id"),
    ).toEqual([
      { id: "bt1", table_name: "book_tags" },
      { id: "t1", table_name: "tags" },
    ]);
  });

  it("runs the journal engine end-to-end through syncStore.syncSimple", async () => {
    const { useSyncStore } = await import("../../stores/sync-store");
    const a = await replica("A");
    const b = await replica("B");
    const r = new Remote();
    await activate(a);
    await insertBook(makeBook("book", "Via Store"));
    useSyncStore.setState({
      config: {
        type: "webdav",
        url: "https://sync.example",
        username: "u",
        remoteRoot: ROOT,
        allowInsecure: false,
        autoSync: false,
        syncIntervalMins: 30,
        wifiOnly: false,
        notifyOnComplete: false,
        journalEnabled: true,
        journalScope: SCOPE,
      },
      isConfigured: true,
      backendType: "webdav",
      status: "idle",
      lastSyncAt: null,
      lastResult: null,
      error: null,
      progress: null,
      pendingDirection: null,
    });
    const resA = await useSyncStore.getState().syncSimple(r.backend(), undefined);
    expect(resA).toMatchObject({ success: true });
    expect([...r.files.keys()].some((p) => p.startsWith("/readany/sync/reading-journal-v1/"))).toBe(true);
    expect([...r.files.keys()].some((p) => p === "/readany/sync/index.json")).toBe(false);

    await activate(b);
    const resB = await useSyncStore.getState().syncSimple(r.backend(), undefined);
    expect(resB).toMatchObject({ success: true });
    await activate(b);
    expect(await getBooks()).toMatchObject([
      { id: "book", progress: 0.28, meta: expect.objectContaining({ title: "Via Store" }) },
    ]);
    useSyncStore.setState({
      config: null,
      isConfigured: false,
      backendType: null,
      status: "idle",
      lastSyncAt: null,
      lastResult: null,
      error: null,
      progress: null,
      pendingDirection: null,
    });
  });

  it("keeps low-level journal transport functional after runner integration", async () => {
    const a = await replica("A");
    const b = await replica("B");
    const r = new Remote();
    a.seed("book", 0.5, 1);
    await syncReadingJournal(a, r.backend(), SCOPE, false, "A");
    await syncReadingJournal(b, r.backend(), SCOPE, false, "B");
    await syncReadingJournal(a, r.backend(), SCOPE, false, "A");
    expect(b.rows("SELECT progress FROM books")).toEqual([{ progress: 0.5 }]);
  });
});
