import { describe, expect, it } from "vitest";
import { Remote, replica, type Replica } from "./replica-lab";
import { syncReadingJournal } from "../reading-journal";
import type { ISyncBackend } from "../sync-backend";

const SCOPE = "qa-abc12345";
const DIR = "/readany/sync/reading-journal-v1";
const ID = "11111111-1111-4111-8111-111111111111";
type Backend = ReturnType<Remote["backend"]>;
const sync = (r: Remote, db: Replica, receiveOnly = false, deviceId = "lab-device") =>
  syncReadingJournal(db, r.backend(), SCOPE, receiveOnly, deviceId);

function note(db: Replica, id: string, content: string, stamp: number) {
  db.raw
    .prepare(
      "INSERT INTO notes(id,book_id,title,content,created_at,updated_at) VALUES(?,'book',?,?,1,?)",
    )
    .run(id, "t-" + id, content, stamp);
}
function batches(r: Remote) {
  return [...r.files.keys()].filter((p) => p.startsWith(DIR + "/") && p.endsWith(".json")).sort();
}
function storedState(db: Replica) {
  return db.rows("SELECT value FROM sync_metadata WHERE key='reading-journal-v1'")[0] as
    | { value: string }
    | undefined;
}

describe("reading-journal format, compatibility and failure recovery", () => {
  it("publishes versioned changesets with device id and unique filename", async () => {
    const a = await replica("A"), r = new Remote();
    a.seed("book", 0.5, 1);
    const res = await sync(r, a, false, "device-A");
    expect(res.published).toBeGreaterThan(0);
    const files = batches(r);
    expect(files).toHaveLength(1);
    const id = files[0].slice(DIR.length + 1, -5);
    const batch = r.files.get(files[0]) as Record<string, unknown>;
    expect(batch).toMatchObject({
      schemaVersion: 1,
      id,
      deviceId: "device-A",
    });
    expect(typeof batch.createdAt).toBe("number");
    expect(Number.isFinite(batch.createdAt)).toBe(true);
    expect(Array.isArray(batch.changes)).toBe(true);
    const state = JSON.parse(storedState(a)!.value) as Record<string, unknown>;
    expect(state).toMatchObject({
      format: "reading-journal-v1",
      schemaVersion: 1,
      scope: SCOPE,
    });
  });

  it("rejects unsupported or malformed remote changesets without applying or advancing state", async () => {
    const a = await replica("A"), r = new Remote();
    a.seed("book", 0.5, 1);
    const base = await sync(r, a);
    expect(base.published).toBeGreaterThan(0);
    const before = a.rows("SELECT progress FROM books");

    const path = `${DIR}/${ID}.json`;
    const cases: Array<[unknown, string]> = [
      [{ schemaVersion: 2, id: ID, deviceId: "A", createdAt: 1, changes: [] }, "schemaVersion"],
      [{ version: 1, id: ID, changes: [] }, "schemaVersion"],
      [{ schemaVersion: 1, id: ID, createdAt: 1, changes: [] }, "device ID"],
      [{ schemaVersion: 1, id: ID, deviceId: "bad device!", createdAt: 1, changes: [] }, "device ID"],
      [{ schemaVersion: 1, id: ID, deviceId: "A", createdAt: 1, changes: [], extra: true }, "Unexpected field"],
      [{ schemaVersion: 1, id: ID, deviceId: "A", createdAt: 1, changes: [{ part: "position", id: "x", row: null, deletedAt: 1, parents: [] }] }, "Invalid change"],
      [{ schemaVersion: 1, id: ID, deviceId: "A", createdAt: 1, changes: [{ part: "notes", id: "x", row: { id: "y" }, parents: [] }] }, "Invalid change"],
    ];
    for (const [payload, message] of cases) {
      r.files.set(path, payload);
      await expect(sync(r, a)).rejects.toThrow(message);
      expect(r.files.get(path)).toEqual(payload);
      expect(a.rows("SELECT progress FROM books")).toEqual(before);
      const state = JSON.parse(storedState(a)!.value) as { state: { seen: string[] } };
      expect(state.state.seen).not.toContain(ID);
    }

    r.files.delete(path);
    r.files.set(`${DIR}/not-a-uuid.json`, {});
    await expect(sync(r, a)).rejects.toThrow("Unknown journal filename");
  });

  it("refuses incompatible, corrupt or foreign local journal state", async () => {
    const a = await replica("A"), r = new Remote();
    a.seed();
    await sync(r, a);
    const setState = (value: string) =>
      a.raw
        .prepare("INSERT OR REPLACE INTO sync_metadata(key,value) VALUES('reading-journal-v1',?)")
        .run(value);
    const count = batches(r).length;

    setState(JSON.stringify({ scope: SCOPE, state: { cells: {}, seen: [] } }));
    await expect(sync(r, a)).rejects.toThrow("Unsupported reading-journal state version");

    setState(
      JSON.stringify({ format: "reading-journal-v1", schemaVersion: 2, scope: SCOPE, state: { cells: {}, seen: [] } }),
    );
    await expect(sync(r, a)).rejects.toThrow("Unsupported reading-journal state version");

    setState("{broken");
    await expect(sync(r, a)).rejects.toThrow("Corrupt reading-journal state");

    setState(
      JSON.stringify({ format: "reading-journal-v1", schemaVersion: 1, scope: "qa-deadbeef", state: { cells: {}, seen: [] } }),
    );
    await expect(sync(r, a)).rejects.toThrow("Different library");

    setState(
      JSON.stringify({ format: "reading-journal-v1", schemaVersion: 1, scope: SCOPE, state: { cells: {}, seen: "bad" } }),
    );
    await expect(sync(r, a)).rejects.toThrow("Corrupt reading-journal state");
    expect(batches(r)).toHaveLength(count);
  });

  it("rebuilding local sync state on an identical library adopts remote revisions without duplicate roots", async () => {
    const a = await replica("A"), b = await replica("B"), r = new Remote();
    for (const d of [a, b]) {
      d.seed("book", 0.5, 1);
      note(d, "n1", "same", 7);
    }
    await sync(r, a);
    expect(batches(r)).toHaveLength(1);
    const remoteBefore = JSON.stringify([...r.files.entries()].sort());

    const res = await sync(r, b);
    expect(res.published).toBe(0);
    expect(batches(r)).toHaveLength(1);
    expect(JSON.stringify([...r.files.entries()].sort())).toBe(remoteBefore);
    expect(b.rows("SELECT progress FROM books")).toEqual([{ progress: 0.5 }]);

    const again = await sync(r, b);
    expect(again.published).toBe(0);
    expect(batches(r)).toHaveLength(1);
    expect(b.rows("SELECT content FROM notes")).toEqual([{ content: "same" }]);
  });

  it("rolls back local data and cursor on apply failure, then succeeds on retry", async () => {
    const a = await replica("A"), b = await replica("B"), r = new Remote();
    a.seed("book", 0.28, 1);
    await sync(r, a);
    await sync(r, b);
    const baseBatches = batches(r);
    a.location(0.75, 2);
    note(a, "new-note", "moved", 2);
    await sync(r, a);
    const newBatches = batches(r);
    const newBatchId = newBatches.find((p) => !baseBatches.includes(p))!.slice(DIR.length + 1, -5);

    const original = b.execute.bind(b);
    let failed = false;
    b.execute = async (sql: string, values: unknown[] = []) => {
      if (!failed && sql.startsWith("UPDATE books SET progress=?")) {
        failed = true;
        throw new Error("simulated apply failure");
      }
      return original(sql, values);
    };
    await expect(sync(r, b)).rejects.toThrow("simulated apply failure");
    b.execute = original;
    expect(b.rows("SELECT progress FROM books")).toEqual([{ progress: 0.28 }]);
    expect(b.rows("SELECT id FROM notes")).toEqual([]);
    expect(storedState(b)!.value).not.toContain(newBatchId);

    const retry = await sync(r, b);
    expect(retry.published).toBe(0);
    expect(b.rows("SELECT progress FROM books")).toEqual([{ progress: 0.75 }]);
    expect(b.rows("SELECT id FROM notes")).toEqual([{ id: "new-note" }]);
    expect(storedState(b)!.value).toContain(newBatchId);
    expect(batches(r)).toEqual(newBatches);
  });

  it("persists pending across an interrupted publication and resumes with the same batch id", async () => {
    const a = await replica("A"), r = new Remote();
    a.seed("book", 0.28, 1);
    a.location(0.6, 2);
    const base = r.backend();
    const lossy: Backend = {
      ...base,
      move: async (src: string, dst: string) => {
        await base.move(src, dst);
        throw new Error("connection dropped after MOVE");
      },
    };
    await expect(syncReadingJournal(a, lossy, SCOPE, false, "A")).rejects.toThrow("connection dropped after MOVE");
    const files = batches(r);
    expect(files).toHaveLength(1);
    const pendingState = JSON.parse(storedState(a)!.value) as {
      state: { pending?: { id: string } };
    };
    expect(pendingState.state.pending?.id).toBe(files[0].slice(DIR.length + 1, -5));

    // fresh invocation simulates the app restarting with the saved pending state
    const resumed = await sync(r, a);
    expect(resumed.published).toBe(0);
    expect(batches(r)).toEqual(files);
    expect(JSON.parse(storedState(a)!.value).state.pending).toBeUndefined();
    expect(a.rows("SELECT progress FROM books")).toEqual([{ progress: 0.6 }]);
  });

  it("leaves existing v2 remote files untouched when the journal flag is used", async () => {
    const a = await replica("A"), b = await replica("B"), r = new Remote();
    const v2Index = { schemaVersion: 2, updatedAt: 1, books: { book: { b: 1 } }, threads: {} };
    const v2Book = { schemaVersion: 1, book: { id: "book", title: "v2" } };
    r.files.set("/readany/sync/index.json", structuredClone(v2Index));
    r.files.set("/readany/sync/books/book.json", structuredClone(v2Book));
    a.seed("book", 0.4, 1);
    b.seed("book", 0.6, 1);
    await sync(r, a);
    await sync(r, b);
    await sync(r, a);
    await sync(r, b);
    expect(r.files.get("/readany/sync/index.json")).toEqual(v2Index);
    expect(r.files.get("/readany/sync/books/book.json")).toEqual(v2Book);
    expect(batches(r).length).toBeGreaterThan(0);
    expect(a.rows("SELECT progress FROM books")).toEqual([{ progress: 0.6 }]);
    expect(b.rows("SELECT progress FROM books")).toEqual([{ progress: 0.6 }]);
  });

  it("rejects backend types other than WebDAV and invalid local device ids", async () => {
    const a = await replica("A"), r = new Remote();
    a.seed();
    const s3 = { ...r.backend(), type: "s3" } as unknown as ISyncBackend;
    await expect(syncReadingJournal(a, s3, SCOPE, false, "A")).rejects.toThrow("QA WebDAV scope required");
    await expect(sync(r, a, false, "bad device!")).rejects.toThrow("Invalid device ID");
    await expect(sync(r, a, false, "")).rejects.toThrow("Invalid device ID");
  });
});
